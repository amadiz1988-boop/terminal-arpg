// G8L-285. Pure consumer of the I-17 Native combat contract, independent of state seq.
export const COMBAT_FRAME_LIMITS = Object.freeze({ events: 8, bytes: 4096, replay: 64 });
const eventTypes = ['COMBAT_HIT', 'MONSTER_KILL', 'LOOT_ACQUIRED', 'MONSTER_ZENY'];
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const uint = value => Number.isSafeInteger(value) && value >= 0;
const id = value => uint(value) && value > 0 && value <= 0xffffffff;
// Native always sends aid; 0 means unknown until full/ring supplies the account.
const aid = value => uint(value) && value <= 0xffffffff;
const decimal = value => typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value);
const time = value => uint(value) && value <= 8640000000000000;
const compareCursor = (a, b) => a.cursor.length - b.cursor.length || a.cursor.localeCompare(b.cursor);

export function createCombatFrameState() {
  return { characters: {}, counters: { applied: 0, dropped: 0, missed: 0, dedup: 0 } };
}

// A rejected frame never advances cs. Native must split batches and report a
// single oversize event with gap/OVERSIZE; the receiver never invents that gap.
// Known gap reasons are RING_EVICTED, OVERSIZE and FORGOTTEN; any other reason
// string is treated as a generic explained gap so newer Native builds still
// advance cs and show the missing marker.
export function parseCombatFrame(input) {
  let frame;
  try {
    const wire = typeof input === 'string' ? input : JSON.stringify(input);
    if (typeof wire !== 'string' || /[\r\n]/.test(wire)) throw new Error('invalid-wire');
    frame = JSON.parse(wire);
    // Relay/broker metadata is outside the Native 4096-byte envelope budget.
    let nativeWire = wire;
    if (object(frame) && ('type' in frame || 'characterId' in frame)) {
      const native = { ...frame };
      delete native.type;
      delete native.characterId;
      nativeWire = JSON.stringify(native);
    }
    if (new TextEncoder().encode(nativeWire).length > COMBAT_FRAME_LIMITS.bytes) throw new Error('frame-bytes');
  } catch (error) {
    return { error: error.message === 'frame-bytes' ? 'frame-bytes' : 'invalid-wire' };
  }
  if (!object(frame) || frame.v !== 1 || frame.t !== 'combat' || !id(frame.cid) || !aid(frame.aid) ||
      typeof frame.epoch !== 'string' || frame.epoch.length !== 36 || !time(frame.ts) ||
      ['seq', 'u', 'r', 'f'].some(key => key in frame)) return { error: 'envelope' };
  if (frame.k === 'base') {
    if (frame.cs !== 0 || !uint(frame.replay) || frame.replay > COMBAT_FRAME_LIMITS.replay || !uint(frame.older))
      return { error: 'base' };
  } else if (frame.k === 'gap') {
    if (!uint(frame.from) || frame.from < 1 || !uint(frame.to) || frame.to < frame.from ||
        frame.dropped !== frame.to - frame.from + 1 || typeof frame.why !== 'string' || frame.why.length < 1)
      return { error: 'gap' };
  } else if (frame.k === 'ev') {
    if (!Array.isArray(frame.ev) || frame.ev.length < 1 || frame.ev.length > COMBAT_FRAME_LIMITS.events)
      return { error: 'frame-events' };
    for (const item of frame.ev) {
      if (!object(item) || !uint(item.cs) || item.cs < 1 || !decimal(item.cursor) || item.cursor === '0' ||
          !decimal(item.producerSequence) || item.producerSequence === '0' || !decimal(item.executionEpoch) ||
          item.eventId !== `${frame.epoch}:${item.producerSequence}` || !time(item.atMs) ||
          typeof item.map !== 'string' || item.map.length < 1 || item.map.length > 31 ||
          typeof item.source !== 'string' || item.source.length < 1 || item.source.length > 48 || !eventTypes.includes(item.eventType) ||
          !object(item.facts) || ('replay' in item && item.replay !== true)) return { error: 'event' };
    }
  } else return { error: 'kind' };
  return { frame };
}

// entries are render instructions, not wire fields: event, missing, or older.
// characters[cid].events retains the displayed eventId set of the current epoch in exact cursor order.
// applied counts new rows, dropped counts ignored items/frames, missed counts
// unexplained missing cs, dedup counts an eventId already displayed after new cs.
export function applyCombatFrame(state, input) {
  const counters = { ...state.counters };
  const reject = error => ({ state: { ...state, counters: { ...counters, dropped: counters.dropped + 1 } }, entries: [], error });
  const parsed = parseCombatFrame(input);
  if (parsed.error) return reject(parsed.error);
  const { frame } = parsed;
  const previous = state.characters[frame.cid];
  if (previous?.epoch === frame.epoch && previous.aid && frame.aid && previous.aid !== frame.aid)
    return reject('awaiting-base');
  let character;
  if (frame.k === 'base') {
    character = { epoch: frame.epoch, aid: frame.aid || (previous?.epoch === frame.epoch ? previous.aid : 0), last: 0, replay: frame.replay, older: frame.older,
      // Native cursors restart with each epoch (map process) and never compare across epochs.
      markerGroup: (previous?.markerGroup ?? 0) + 1, firstReplay: true, events: previous?.epoch === frame.epoch ? previous.events : [] };
  } else {
    if (!previous || previous.epoch !== frame.epoch) return reject('awaiting-base');
    character = { ...previous, aid: frame.aid || previous.aid, events: [...previous.events] };
    if (frame.k === 'ev' && frame.ev.some(item => (item.cs <= character.replay) !== (item.replay === true)))
      return reject('replay-range');
  }
  const entries = [];
  const missing = (from, to, unexplained, why = []) => {
    const count = to - from + 1;
    if (unexplained) counters.missed += count;
    if (unexplained) character.markerGroup += 1;
    entries.push({ kind: 'missing', count, unexplained, why, from, to, cid: frame.cid, epoch: frame.epoch,
      mergeKey: `${frame.cid}:${frame.epoch}:${character.markerGroup}`, line: `${unexplained ? '漏推' : '略過'} ${count} 筆` });
  };
  if (frame.k === 'gap') {
    if (frame.to <= character.last) counters.dropped += 1;
    // Partial overlap: only the not-yet-consumed tail (last+1..to) is new loss.
    else {
      if (frame.from > character.last + 1) missing(character.last + 1, frame.from - 1, true);
      missing(Math.max(frame.from, character.last + 1), frame.to, false, [frame.why]);
      character.last = frame.to;
    }
  } else if (frame.k === 'ev') {
    const seen = new Set(character.events.map(event => event.eventId));
    for (const item of frame.ev) {
      if (item.cs <= character.last) { counters.dropped += 1; continue; }
      if (item.cs > character.last + 1) missing(character.last + 1, item.cs - 1, true);
      character.last = item.cs;
      character.markerGroup += 1;
      const duplicate = seen.has(item.eventId);
      if (item.replay && character.firstReplay) {
        character.firstReplay = false;
        if (character.older > 0 && !duplicate) entries.push({ kind: 'older', cursor: item.cursor, line: '更早紀錄未保留' });
      }
      if (duplicate) { counters.dedup += 1; continue; }
      seen.add(item.eventId);
      const event = { ...item, accountId: character.aid, charId: frame.cid, runtimeInstanceId: frame.epoch,
        occurredAt: new Date(item.atMs).toISOString() };
      character.events.push(event);
      entries.push({ kind: 'event', event });
      counters.applied += 1;
    }
    character.events.sort(compareCursor);
  }
  return { state: { characters: { ...state.characters, [frame.cid]: character }, counters }, entries, error: null };
}
