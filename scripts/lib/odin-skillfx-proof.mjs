// Public-entry snapshot for the skill-effect equivalence proofs. The catalog stays in the test file so that file stays under the line budget.
function dump(value) {
  if (Object.is(value, undefined)) return 'undefined';
  if (Object.is(value, null)) return 'null';
  if (typeof value === 'number' && Number.isNaN(value)) return 'NaN';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(dump).join(',')}]`;
  return `{${Object.keys(value).map(key => `${JSON.stringify(key)}:${dump(value[key])}`).join(',')}}`;
}

export async function publicEntryProof(t, { sceneOf, recorder, prime, pc, mountWired, settled, hitCue, combatSkillHitCues, skillCues }) {
  const scene = sceneOf();
  const rec = recorder();
  const standing = pc(10, {
    cast: { e: 'cast', s: 10, sk: 271, ms: 0 },
    use: { e: 'use', s: 10, t: 20, sk: 57, ok: 0 },
    gnd: { e: 'gnd', s: 10, sk: 21, lv: 1, x: 1, y: 2 },
  });
  const views = [
    null, undefined, {},
    { entities: null }, { entities: undefined }, { units: null }, { units: undefined },
    { entities: [], units: [] },
    { entities: [null] }, { entities: [undefined] }, { units: [null] }, { units: [undefined] },
    { entities: [pc(10, { cast: null, use: undefined, gnd: null })] },
    { entities: [pc(10, { cast: { e: null }, use: { e: undefined }, gnd: {} })] },
    { entities: [standing], units: [{ e: 'unit', id: 50, x: 3, y: 4, kind: 127, src: 10, lv: 1 }] },
    { entities: [pc(10, { cast: undefined, use: null, gnd: undefined })] },
  ];
  const ticks = [null, undefined, 0, Number.NaN, -1];
  const eyes = { null: null, undefined, empty: {}, recorder: rec.eye };
  const snap = [];
  for (const view of views) for (const kind of Object.keys(eyes)) for (const tick of ticks) {
    const before = rec.calls.length;
    let value = null, error = null;
    try { value = scene.presentSkillSight(view, eyes[kind], tick); }
    catch (errorObject) { error = errorObject instanceof Error ? errorObject.message : String(errorObject); }
    snap.push({ api: 'presentSkillSight', kind, tick, value, error, calls: rec.calls.slice(before), view });
  }
  const h = mountWired(t);
  await settled();
  const cues = [
    null, undefined, {}, { kind: null }, { kind: undefined }, { kind: 'hit' },
    { kind: 'hit', damage: null }, { kind: 'hit', damage: undefined }, { kind: 'hit', damage: 0 },
    { kind: 'hit', damage: 120 }, { kind: 'miss', damage: undefined, facts: null },
    { kind: 'hit', damage: 120, facts: null }, { kind: 'hit', damage: 120, facts: undefined },
    { kind: 'hit', damage: 120, eventId: null, entity: null, facts: { s: null, t: undefined, skl: null, lv: undefined, tk: null } },
    { kind: 'hit', damage: 120, eventId: undefined, entity: undefined, segment: undefined, facts: { s: 10, t: 20, skl: 5, lv: 1, tk: 'mob', dmg: 120 } },
  ];
  for (const cue of cues) {
    const before = { active: h.stats().active, sounds: h.sounds.length, diagnoses: h.diagnoses.length };
    let error = null;
    try { h.eye.onCombatCue(cue); }
    catch (errorObject) { error = errorObject instanceof Error ? errorObject.message : String(errorObject); }
    snap.push({ api: 'onCombatCue', cue, error, active: h.stats().active - before.active, sounds: h.sounds.length - before.sounds, diagnoses: h.diagnoses.length - before.diagnoses });
  }
  const seq = sceneOf();
  const seqRec = recorder();
  prime(seq, seqRec.eye);
  const seqRow = pc(10, {});
  const seqView = { entities: [seqRow], units: [] };
  const steps = [];
  for (const cast of [null, undefined, {}, { e: null }, { e: '' }, { e: 0 }, { e: 'cast', s: 10, sk: 271, ms: 0 }]) {
    seqRow.cast = cast;
    const before = seqRec.calls.length;
    let value = null, error = null;
    try { value = seq.presentSkillSight(seqView, seqRec.eye, steps.length + 1); }
    catch (errorObject) { error = errorObject instanceof Error ? errorObject.message : String(errorObject); }
    steps.push({ cast, value, error, calls: seqRec.calls.length - before });
  }
  seqRow.cast = { e: 'cast', s: 10, sk: 271, ms: 0 };
  const sameBefore = seqRec.calls.length;
  const sameValue = seq.presentSkillSight(seqView, seqRec.eye, 20);
  steps.push({ cast: 'same', value: sameValue, calls: seqRec.calls.length - sameBefore });
  snap.push({ api: 'sequence', steps, stops: seqRec.stops.slice() });
  const held = [];
  for (const first of [null, undefined, {}, { e: null }, { e: '' }, { e: 0 }]) {
    const heldScene = sceneOf();
    const heldRec = recorder();
    const row = pc(11, {});
    const view = { entities: [row], units: null };
    row.cast = first;
    let opened = null, openError = null;
    try { opened = heldScene.presentSkillSight(view, heldRec.eye, 1); }
    catch (errorObject) { openError = errorObject instanceof Error ? errorObject.message : String(errorObject); }
    row.cast = { e: 'cast', s: 11, sk: 271, ms: 0 };
    let played = null, playError = null;
    try { played = heldScene.presentSkillSight(view, heldRec.eye, 2); }
    catch (errorObject) { playError = errorObject instanceof Error ? errorObject.message : String(errorObject); }
    held.push({ first, opened, openError, played, playError, calls: heldRec.calls.length });
  }
  snap.push({ api: 'holdThen', held });
  const unitBoard = { entities: null, units: [{ e: 'unit', id: 50, x: 1, y: 2, kind: 127, src: 10, lv: 1 }] };
  const unitRec = recorder();
  prime(seq, unitRec.eye);
  let unitError = null, unitValue = null;
  try { unitValue = seq.presentSkillSight(unitBoard, unitRec.eye, 30); }
  catch (errorObject) { unitError = errorObject instanceof Error ? errorObject.message : String(errorObject); }
  unitBoard.units = [];
  let leaveError = null;
  try { seq.presentSkillSight(unitBoard, unitRec.eye, 31); }
  catch (errorObject) { leaveError = errorObject instanceof Error ? errorObject.message : String(errorObject); }
  snap.push({ api: 'unitWithoutEntities', unitValue, unitError, leaveError, calls: unitRec.calls.length, stops: unitRec.stops.slice() });
  const tables = globalThis.roOdinSkillTables;
  let maxCount = 0, rowCount = 0, odd = 0;
  for (const id of Object.keys(tables.effects)) {
    for (let segment = 0; segment < 4; segment++) {
      const got = combatSkillHitCues({ s: 10, t: 20, skl: Number(id), lv: 1, ty: 0, amo: 1, dmo: 1 }, 120, segment);
      if (!Array.isArray(got)) continue;
      for (const row of got) { rowCount++; if (row.count > maxCount) maxCount = row.count; if (row.count !== 1) odd++; }
    }
  }
  const cueCtx = { tables, entity: () => ({ kd: 'pc', action: 'idle', cls: 0 }) };
  let sightRows = 0, sightOdd = 0, maxSight = 0;
  for (const id of Object.keys(tables.effects)) {
    const sk = Number(id);
    const events = [
      { e: 'cast', s: 10, sk, ms: 0 },
      { e: 'use', s: 10, t: 20, sk, ok: 0 },
      { e: 'gnd', s: 10, sk, lv: 1, x: 1, y: 2 },
      { e: 'skl', s: 10, t: 20, sk, lv: 1, ty: 0, dmg: 120, div: 1 },
    ];
    for (const event of events) {
      const list = skillCues(event, cueCtx);
      for (const cue of list) {
        if (!cue.draw || (cue.kind !== 'effect' && cue.kind !== 'groundSample' && cue.kind !== 'groundUnit' && cue.kind !== 'ring' && cue.kind !== 'lockon')) continue;
        sightRows++;
        const count = cue.count > 0 ? cue.count : 1;
        if (count > maxSight) maxSight = count;
        if (count !== 1) sightOdd++;
      }
    }
  }
  const kinds = new Set([...Object.keys(tables.units), ...Object.keys(tables.unitFallback)]);
  let persistentUnits = 0, oneShotUnits = 0;
  const oneShotKinds = [];
  for (const kind of kinds) {
    const list = skillCues({ e: 'unit', id: 1, x: 1, y: 2, kind: Number(kind), src: 10, lv: 1 }, cueCtx);
    for (const cue of list) {
      if (!cue.draw) continue;
      if (cue.persistent) persistentUnits++;
      else { oneShotUnits++; if (oneShotKinds.length < 3) oneShotKinds.push(Number(kind)); }
    }
  }
  const tokenEye = { calls: [], stops: [] };
  let tokenN = 80;
  tokenEye.eye = {
    effect(id, actor, tick, related, last) {
      tokenEye.calls.push({ id, persistent: !!last?.persistent });
      return { count: 1, token: ++tokenN };
    },
    stop(value) { tokenEye.stops.push(value); return 1; },
  };
  const tokenScene = sceneOf();
  prime(tokenScene, tokenEye.eye);
  for (const kind of [127, ...oneShotKinds]) {
    const board = { entities: [], units: [{ e: 'unit', id: 70 + kind, x: 1, y: 2, kind, src: 10, lv: 1 }] };
    tokenScene.presentSkillSight(board, tokenEye.eye, 40 + kind);
    board.units = [];
    tokenScene.presentSkillSight(board, tokenEye.eye, 80 + kind);
  }
  snap.push({
    api: 'counts', sightRows, sightOdd, maxSight, persistentUnits, oneShotUnits, oneShotKinds,
    tokenCalls: tokenEye.calls.length, tokenStops: tokenEye.stops.slice(), persistentCalls: tokenEye.calls.filter(call => call.persistent).length,
  });
  snap.push({ api: 'hitCount', maxCount, rowCount, odd });
  for (const skl of [null, undefined, 'toString', 'constructor', '__proto__', 0, -1]) {
    let error = null, got = null;
    try { got = combatSkillHitCues({ s: 10, t: null, skl, lv: undefined, ty: null }, undefined, 0); }
    catch (errorObject) { error = errorObject instanceof Error ? errorObject.message : String(errorObject); }
    snap.push({ api: 'hitRows', skl, error, got });
  }
  for (const skillHitCues of [null, undefined, 0, {}]) {
    const quiet = sceneOf();
    quiet.skillHitCues = skillHitCues;
    const host = mountWired(t, () => ({ map: 'prt_fild08', selfId: 10, entities: [{ ...pc(10), x: 100, y: 100 }], units: [] }), quiet);
    await settled();
    let error = null;
    try { host.eye.onCombatCue(hitCue(host, { eventId: `nf-${typeof skillHitCues}` }, { skl: 5 })); }
    catch (errorObject) { error = errorObject instanceof Error ? errorObject.message : String(errorObject); }
    snap.push({ api: 'nonFunctionHits', kind: skillHitCues === null ? 'null' : typeof skillHitCues, error, active: host.stats().active, faults: host.diagnoses.filter(row => row[0] === 'frame-error').length });
  }
  let closedView = { map: 'prt_fild08', selfId: 10, entities: [{ ...pc(10), x: 100, y: 100 }], units: [] };
  const closed = mountWired(t, () => closedView);
  await settled();
  closed.eye.projectDamage(20, [0, 0, 0]);
  closed.step(20);
  const heard = closed.sounds.filter(sound => sound.wav === 'effect/ef_beginspell').length;
  closed.eye.close();
  closedView = { map: 'prt_fild08', selfId: 10, entities: [{ ...pc(10), x: 100, y: 100, cast: { e: 'cast', s: 10, sk: 271, ms: 0 } }], units: [] };
  closed.step(20);
  closed.step(20);
  snap.push({ api: 'closed', heard, after: closed.sounds.filter(sound => sound.wav === 'effect/ef_beginspell').length, open: closed.eye.isOpen(), frames: closed.eye.state().frames });
  console.log(`PROOF_JSON ${dump(snap)}`);
}
