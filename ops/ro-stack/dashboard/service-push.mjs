// Standalone service pages share the Dashboard's push protocol and recovery rules.
import './skill-family.js';
import './state-delta.js';
import './command-tracking.js';
import './state-delta-commands.js';
import {readResponseJson} from './http-read.mjs';
import {abandonCommand, commandPath} from './command-post.mjs';
export function connectServicePush({characterId, accountId = null, onMail = () => {}, onService = () => {}, onReenter = () => {}, onLock = () => {}, onGone = () => {}, onPosition = () => {}, onTaken = () => {},
  onTimeout = () => globalThis.location.assign('/?disconnected=1'), EventSourceImpl = globalThis.StateDelta.StateEventSource,
  onState = () => {}, onCombat = () => {}, onOpen = () => {}, fetchImpl = globalThis.fetch,
  documentImpl = globalThis.document, windowImpl = globalThis.window, stateDelta = globalThis.StateDelta,
  newToken = () => crypto.randomUUID(), setTimer = setTimeout, clearTimer = clearTimeout, now = () => Date.now(),
  readCommand = async (charId, commandId, {signal} = {}) => {
    const {response, data} = await readResponseJson(globalThis.fetch,
      commandPath(charId, commandId), {signal, setTimer, clearTimer});
    if (!response.ok) throw Object.assign(Error(`HTTP ${response.status}`),
      {status: response.status, retryAfterMs: stateDelta.retryAfterMs(response.headers.get('retry-after'))});
    return data.command ?? null;
  }} = {}) {
  if (!Number.isSafeInteger(characterId) || characterId <= 0) throw Error('SERVICE_CHARACTER_UNAVAILABLE');
  let stream = null, stopped = false, silence = null;
  // P-GACHA-PUSH: when a service page may have missed Native hints it re-enters once (no timer): the first accepted full of a
  // re-opened connection (a reconnect), a full from a new Native epoch, or a full marked gl:1 (an older server's mark: a hint was
  // dropped for this slow reader; since G8L-211 P0 that reader is closed and re-enters as a reconnect). The very first full is not one.
  let opens = 0, firstFull = false, lastEpoch = null;
  const reenterReason = (data) => {
    const first = firstFull, epoch = typeof data?.epoch === 'string' ? data.epoch : null, changed = lastEpoch !== null && epoch !== null && epoch !== lastEpoch;
    firstFull = false;
    if (epoch !== null) lastEpoch = epoch;
    return data?.gl === 1 ? 'hint-lost' : first && opens > 1 ? 'reconnect' : changed ? 'epoch' : null;
  };
  const visible = () => !documentImpl.hidden;
  const session = stateDelta.createStreamSession(newToken);
  // PK-W3: hidden keeps the stream; the server is told on POST /api/web-presence (fewer frames while hidden, one catch-up when shown).
  const viewerId = newToken(), interest = () => visible() ? 'IDLE_PAGE' : 'HIDDEN';
  const presence = () => fetchImpl('/api/web-presence', {method: 'POST', keepalive: true, cache: 'no-store', credentials: 'same-origin',
    headers: {'content-type': 'application/json', 'x-state-token': session.connect().token}, body: JSON.stringify({viewerId, interest: interest()})}).catch(() => {});
  const lock = stateDelta.createConnectionLock({setTimer, clearTimer, now, isVisible: visible, onChange: onLock, onTimeout: () => {close(); retry.reset(); onTimeout();}, admissionPolicy: globalThis.CommandTracking.streamAdmission});
  const retry = stateDelta.createResubscriber({reopen: () => open(), isVisible: visible, now, setTimer, clearTimer});
  // PK-W3 R3 (StateDelta.createShownProbe): shown and silent for shownMs, a stream the phone cut while hidden is dropped (lost) once.
  const shown = stateDelta.createShownProbe({onSilent: () => lost(), setTimer, clearTimer});
  const close = (temporary = false) => {clearTimer(silence); silence = null; shown.clear(); replay?.closed(temporary); stream?.close(); stream = null;};
  // G8L-211 P0 F012: once the lock has given up (30 s rule or too many drops) onTimeout leaves the page; no reconnect is scheduled.
  const drop = (retryMs, capacity = false) => {if (stopped || session.isTaken()) return; close(true); client.suspend(); if (capacity) lock.capacity(); else lock.lost(); if (!lock.isExpired()) retry.start(retryMs);};
  const lost = () => drop(0);
  // The silence window runs only while shown: the server beats a hidden viewer once a minute (PK-W3); shown, it starts again.
  const seen = () => {clearTimer(silence); shown.clear(); silence = visible() ? setTimer(lost, stateDelta.connectionHealth.silenceMs) : null;};
  const taken = () => {if (stopped || session.isTaken()) return; session.markTaken(); close(); retry.reset(); globalThis.CommandTracking?.cancelAll(); lock.lost(); onTaken();};
  // G8L-211: this page's writes carry its stream token (state-write.mjs); a 409 takeover locks like a pushed one,
  // but only once this page's stream was accepted (#216 r3): before its first full it never held the character.
  const writer = globalThis.stateWriter = {token: () => session.connect().token, isCurrent: () => !stopped && !session.isTaken(),
    ...(accountId === null ? {} : {recoveryScope: () => ({accountId, charId: characterId})}),
    takenOver: () => {if (session.connect().resume) taken();}};
  // G8L-211 W2-B C8: one read of each pending command after this page's first full, a new epoch or a cr:1 full (no timer).
  const replay = stateDelta.createCommandReplay?.({bus: stateDelta.commands, read: readCommand, abandon: (cid, id, options) => abandonCommand(cid, id, {...options, setTimer, clearTimer}), charId: () => characterId, setTimer, clearTimer});
  // W2 fix3 (r2 §1): the map of every accepted full / delta goes to the page (the gacha World Tree gate); no reads.
  let state = {character: {charId: characterId}};
  const apply = (partial, meta) => {
    // Delta projections already contain the changed Native fields. Re-authorizing the
    // accumulated state here would map/clone every inventory slot on unrelated ticks.
    // A full alone needs the client's freshness-preserved position, and clears any
    // prior coordinates absent from that new Native baseline (including a new epoch).
    const {removed, ...update} = meta.type === 'full' ? client.authoritative(partial) : partial;
    const character = {...state.character}, derived = {...state.derived};
    if (meta.type === 'full') {
      for (const key of ['map', 'x', 'y']) delete character[key];
      for (const key of ['map', 'playerX', 'playerY']) delete derived[key];
    }
    state = {...state, ...update, character: {...character, ...update.character}, derived: {...derived, ...update.derived}};
    for (const path of removed ?? []) {
      if (path.length === 1) delete state[path[0]];
      else if (path.length === 2 && (path[0] === 'character' || path[0] === 'derived')) delete state[path[0]][path[1]];
    }
    const map = update.derived?.map ?? update.character?.map;
    if (typeof map === 'string' && map) onPosition({map, x: state.derived?.playerX, y: state.derived?.playerY});
    onState(state, meta);
  };
  const client = stateDelta.createDeltaClient({apply, fullState() {}, getState: () => state, reconnect: lost});
  function open() {
    if (stopped || session.isTaken() || !visible() || stream || retry.waiting()) return;
    close(true);
    const connection = session.connect();
    const query = new URLSearchParams({delta: '1', token: connection.token, view: 'lean', full: '1', viewer: viewerId, interest: interest()});
    if (connection.resume) query.set('resume', '1');
    const current = stream = new EventSourceImpl('/api/state-stream?' + query, {fetcher: fetchImpl});
    opens += 1; firstFull = true; onOpen(); seen();
    replay?.opened();
    const listen = (type, consume) => current.addEventListener(type, event => {
      if (stream !== current || stopped) return;
      try {
        const data = stateDelta.connectionHealth.receive(type, event.data, characterId);
        if (!data) return;
        seen();
        consume(data);
      } catch {lost();}
    });
    for (const type of ['full', 'delta', 'heartbeat', 'resync', 'combat']) listen(type, data => {
      if (type === 'combat') {onCombat(data); return;}
      const result = client.handle(type, data);
      if (type === 'heartbeat' && Number.isFinite(data.timestamp) && data.epoch === undefined && data.seq === undefined) {session.degrade(); lock.waiting();}
      if (type === 'full' && result === 'full') {session.accepted(); retry.reset(); lock.restored(); replay?.full(data); const reason = reenterReason(data); if (reason) onReenter({reason});}
    });
    listen('command', data => {stateDelta.commands.deliver(data); if (Number(data.lost) > 0) replay?.lost();});
    listen('mail', onMail);
    listen('service', data => {if (data.command) stateDelta.commands.deliver(data); onService(data);});
    // Native gone (character not resident / logged out) is not a disconnect: the stream stays, Native sends the full itself.
    // The relay's copy of that gone, replayed after a reconnect only while the hub is up ('dup' while gone), lifts the lock too.
    listen('gone', data => {const result = client.handle('gone', data); if (result === 'gone' || (result === 'dup' && client.goneReason())) {session.accepted(); retry.reset(); lock.restored(); onGone(data.r);}});
    // Native refused the SUB (owner table full): the server ends the stream; retryMs (5-10 s) is the floor of the gated reconnect (F167).
    listen('reject', data => {session.rejected(); drop(Math.min(60_000, Math.max(0, Number(data?.retryMs) || 0)), true);});
    listen('taken', taken);
    current.onerror = error => {if (stream === current) drop(error?.retryAfterMs ?? 0, error?.status === 429 || error?.status === 503);};
  }
  const visibility = () => {
    if (stopped || session.isTaken()) return;
    if (stream) {void presence(); seen(); if (visible()) shown.shown(); return;}
    if (!visible()) {retry.hidden(); lock.pause();}
    else if (!lock.isExpired()) {const remaining = retry.retryRemaining(); lock.resume(); retry.reset(); if (remaining > 0) retry.start(remaining); else open();}
  };
  const pagehide = event => {close(event?.persisted === true); retry.hidden(); retry.closed(); if (!lock.isLocked()) lock.lost(); lock.pause();};
  const pageshow = event => {if (event.persisted && !stopped && visible() && !session.isTaken() && !lock.isExpired()) visibility();};
  const stop = () => {stopped = true; close(); retry.reset(); lock.restored();
    if (globalThis.stateWriter === writer) delete globalThis.stateWriter;
    documentImpl.removeEventListener('visibilitychange', visibility);
    windowImpl.removeEventListener('pagehide', pagehide); windowImpl.removeEventListener('pageshow', pageshow);};
  documentImpl.addEventListener('visibilitychange', visibility);
  windowImpl.addEventListener('pagehide', pagehide);
  windowImpl.addEventListener('pageshow', pageshow);
  lock.admission(); retry.closed(); open();
  // G8L-211 J-D3 S4 (Q1): the existing re-entry (a reconnect: its full, then C8's one read of each pending command), on request once.
  return {stop, isLocked: () => lock.isLocked(), resync: () => {if (!stopped && stream) lost();}};
}
