import { applyCombatFrame, createCombatFrameState } from './combat-frame.mjs';
import { projectPlayerCombatEvent } from './player-combat-event.mjs';

// Preserve the existing terminal line grammar, names still come from the shared resolver.
export function combatEventLine(event, { monsterName = () => '', itemName = () => '' } = {}) {
  const f = event.facts;
  const name = monsterName(f.mobId) || `怪物 #${f.mobId}`;
  if (event.eventType === 'MONSTER_HIT') return `攻擊 ${name} (${f.entityId}) 造成 ${f.damage} 傷害`;
  if (event.eventType === 'MONSTER_KILL') return `擊倒 ${name} (${f.entityId})`;
  if (event.eventType === 'MONSTER_ZENY') return `[拾取] ${name}：獲得 ${f.amount.toLocaleString('en-US')} Zeny`;
  if (event.eventType === 'LOOT_ACQUIRED') return `拾取 ${itemName(f.itemId) || `道具 #${f.itemId}`} (${f.itemId}) × ${f.amount}`;
  return null;
}

// P-LOGVIEW: live only, like OpenKore's console. base marks where live starts (its replayed ring is history and is
// skipped); an event of an epoch without base starts the LOG at that event. A hole is at most one marker row, never
// a resubscription: nothing here can reopen the stream.
function startLive(state, frame) {
  const started = applyCombatFrame(state, { v: 1, t: 'combat', k: 'base', cid: frame.cid, aid: frame.aid,
    epoch: frame.epoch, ts: frame.ts, cs: 0, replay: 0, older: 0 });
  if (started.error) return null;
  started.state.characters[frame.cid].last = Math.min(...frame.ev.map(item => item.cs)) - 1;
  return started.state;
}

export function createCombatLog({ renderEvent, renderMarker, renderBatch, diagnose = () => {}, lineForEvent = combatEventLine }) {
  let state = createCombatFrameState(), generation;
  return {
    handle(frame, context) {
      if (context.taken || Number(frame.cid) !== Number(context.characterId)) return 'ignored';
      if (generation !== context.generation) {
        generation = context.generation;
        state = createCombatFrameState();
      }
      let result = applyCombatFrame(state, frame);
      if (result.error === 'awaiting-base' && frame.k === 'ev') {
        const live = startLive(state, frame);
        if (live) result = applyCombatFrame(live, frame);
      }
      state = result.state;
      if (frame.k === 'base' && !result.error) state.characters[frame.cid].last = frame.replay;
      const batch = [];
      for (const [index, entry] of result.entries.entries()) {
        if (entry.kind === 'event') {
          const row = projectPlayerCombatEvent(entry.event, lineForEvent, { pushed: true });
          if (row) batch.push({ kind: 'event', row: { ...row, replay: entry.event.replay === true } });
        } else {
          if (entry.unexplained) diagnose('combat_unexplained_gap', entry.count,
            { cid: entry.cid, epoch: entry.epoch, from: entry.from, to: entry.to });
          const character = state.characters[frame.cid];
          const replay = frame.k === 'gap' && frame.from <= character.replay;
          const next = result.entries.slice(index + 1).find(e => e.kind === 'event');
          batch.push({ ...entry, cursor: entry.cursor ?? next?.event.cursor, replay });
        }
      }
      if (renderBatch) renderBatch(batch);
      else for (const entry of batch) {
        if (entry.kind === 'event') renderEvent(entry.row, entry.row.replay);
        else renderMarker(entry, entry.replay);
      }
      // Keep every displayed ID, bounded above the LOG's 220 DOM rows.
      const character = state.characters[frame.cid];
      if (character?.events.length > 5000) character.events = character.events.slice(-5000);
      return result.error ?? frame.k;
    },
  };
}
