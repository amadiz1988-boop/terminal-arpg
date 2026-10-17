// G8L-211 W-NEAR (I-35): the one near reducer (classic script, exposes globalThis.NearState). The relay mirror
// (pa-notify-relay.mjs), the server read model (dashboard-push-read-model.mjs) and the browser (state-delta.js project)
// all run this file, so the state they hold is the same: S = {u, lost, m:[[id,mobId,x,y,eng]], p:[[cid,x,y,name,fl]]}
// (nearby DESIGN v4 §3.1a). S is itself a valid op (no r, no k, full tuples), so mergeNear(null, S) is S again and an SSE
// full carrying the mirror S decodes to what applying the Native ops one by one gives. Wire: docs/g211/notify-wire-protocol.md.
// Pure: no DOM, timer, fetch or byte counting on the hot path.
(function (root) {
  const NEAR_CAP = 48; // monsters + players (Native NEARBY_CAP)
  // Only for tests and dev asserts: one Native NEARBY batch value / the whole state S (§3.1c).
  const NEAR_BATCH_MAX_BYTES = 2048;
  const NEAR_STATE_MAX_BYTES = 4096;

  const warned = new Set();
  const warnOnce = code => {
    if (warned.has(code)) return;
    warned.add(code);
    root.console?.warn?.(code);
  };
  const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const isCount = value => Number.isInteger(value) && value >= 0;
  const emptyNear = () => ({u: 0, lost: 0, m: [], p: []});

  // [id,mobId,x,y,eng] (extra cells dropped), or null.
  function monsterTuple(t) {
    if (!Array.isArray(t) || t.length < 5 || !t.slice(0, 4).every(Number.isInteger) || (t[4] !== 0 && t[4] !== 1)) return null;
    return t.slice(0, 5);
  }
  // [cid,x,y,name,fl]; a 3-cell move keeps name/flags from `known` (the row this state already holds), or null.
  function playerTuple(t, known) {
    if (!Array.isArray(t) || t.length < 3 || !t.slice(0, 3).every(Number.isInteger)) return null;
    if (t.length >= 5) return typeof t[3] === 'string' && Number.isInteger(t[4]) ? t.slice(0, 5) : null;
    if (known) return [t[0], t[1], t[2], known[3], known[4]];
    warnOnce('NEAR_NAME_MISSING'); // Native broke "5 cells on the first send since r": square without a label
    return [t[0], t[1], t[2], '', 0];
  }

  // prev: a state (or null/undefined = start empty). op: a Native batch {k?,r?,u?,m?,p?,dm?,dp?,lost?} or a state S.
  // Order: r -> dm/dp -> m/p -> u -> lost. undefined op (a full without near) = empty; null / not an object = empty + warn.
  // Returns a new state; prev is never changed.
  function mergeNear(prev, op) {
    if (op === undefined) return emptyNear();
    if (!isObject(op)) { warnOnce('NEAR_NOT_OBJECT'); return emptyNear(); }
    const base = op.r || !isObject(prev) ? emptyNear() : prev;
    const monsters = new Map((Array.isArray(base.m) ? base.m : []).map(t => [t[0], t]));
    const players = new Map((Array.isArray(base.p) ? base.p : []).map(t => [t[0], t]));
    let u = isCount(base.u) ? base.u : 0, lost = isCount(base.lost) ? base.lost : 0, bad = false;
    for (const id of Array.isArray(op.dm) ? op.dm : []) monsters.delete(id);
    for (const id of Array.isArray(op.dp) ? op.dp : []) players.delete(id);
    const touched = new Set();
    for (const raw of Array.isArray(op.m) ? op.m : []) {
      const t = monsterTuple(raw);
      if (!t) { bad = true; continue; }
      monsters.delete(t[0]); monsters.set(t[0], t); touched.add(`m${t[0]}`);
    }
    for (const raw of Array.isArray(op.p) ? op.p : []) {
      const t = playerTuple(raw, Array.isArray(raw) ? players.get(raw[0]) : undefined);
      if (!t) { bad = true; continue; }
      players.delete(t[0]); players.set(t[0], t); touched.add(`p${t[0]}`);
    }
    if (bad) warnOnce('NEAR_BAD_TUPLE');
    if (op.u !== undefined) { if (isCount(op.u)) u = op.u; else warnOnce('NEAR_BAD_TUPLE'); }
    if (op.lost !== undefined) { if (isCount(op.lost)) lost = op.lost; else warnOnce('NEAR_BAD_TUPLE'); }
    // Over the cap only when Native breaks its own cap: drop the least recently updated (rows this op did not touch
    // first; non-engaged monsters, then players, then engaged monsters, oldest first) and count them as lost.
    let over = monsters.size + players.size - NEAR_CAP;
    if (over > 0) {
      warnOnce('NEAR_OVER_CAP');
      const order = [
        ...[...monsters.values()].filter(t => t[4] === 0).map(t => ['m', t[0]]),
        ...[...players.values()].map(t => ['p', t[0]]),
        ...[...monsters.values()].filter(t => t[4] === 1).map(t => ['m', t[0]]),
      ];
      const drop = [...order.filter(([kind, id]) => !touched.has(kind + id)), ...order.filter(([kind, id]) => touched.has(kind + id))];
      for (const [kind, id] of drop) {
        if (over <= 0) break;
        (kind === 'm' ? monsters : players).delete(id);
        lost += 1; over -= 1;
      }
    }
    return {u, lost, m: [...monsters.values()], p: [...players.values()]};
  }

  // S -> the derived fields the minimap reads (app.js updateMinimapTargets / paintMinimap).
  function nearDerived(S) {
    const s = isObject(S) ? S : emptyNear();
    return {
      monsters: (s.m ?? []).map(([id, mobId, x, y, eng]) => ({id, mobId, x, y, engaged: eng === 1})),
      players: (s.p ?? []).map(([id, x, y, name, flags]) => ({id, x, y, name, flags})),
      mapPlayerCount: isCount(s.u) ? s.u : 0,
    };
  }

  // §3.1a, every rule (tests and dev asserts only; the hot path never calls it).
  function isCanonicalNear(S) {
    if (!isObject(S)) return false;
    const keys = Object.keys(S).sort().join(',');
    if (keys !== 'lost,m,p,u' || !isCount(S.u) || !isCount(S.lost) || !Array.isArray(S.m) || !Array.isArray(S.p)) return false;
    if (S.m.length + S.p.length > NEAR_CAP) return false;
    const unique = list => new Set(list.map(t => t[0])).size === list.length;
    const monsterOk = t => Array.isArray(t) && t.length === 5 && t.slice(0, 4).every(Number.isInteger) && (t[4] === 0 || t[4] === 1);
    const playerOk = t => Array.isArray(t) && t.length === 5 && t.slice(0, 3).every(Number.isInteger) && typeof t[3] === 'string' && Number.isInteger(t[4]);
    return S.m.every(monsterOk) && S.p.every(playerOk) && unique(S.m) && unique(S.p);
  }

  root.NearState = Object.freeze({NEAR_CAP, NEAR_BATCH_MAX_BYTES, NEAR_STATE_MAX_BYTES, emptyNear, mergeNear, nearDerived, isCanonicalNear});
})(globalThis);
