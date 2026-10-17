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

export function createCombatLog({ renderEvent, renderMarker, renderBatch, requestBase, diagnose = () => {}, lineForEvent = combatEventLine }) {
  let state = createCombatFrameState(), generation, requested = false;
  return {
    handle(frame, context) {
      if (context.taken || Number(frame.cid) !== Number(context.characterId)) return 'ignored';
      if (generation !== context.generation) {
        generation = context.generation;
        state = createCombatFrameState();
        requested = false;
      }
      const missed = state.counters.missed, before = state.characters[frame.cid]?.epoch;
      const result = applyCombatFrame(state, frame);
      state = result.state;
      if (frame.k === 'base' && !result.error) requested = false;
      // A new epoch restarts Native cursors at 1: the LOG starts over (no history backfill).
      // A same-epoch base (resubscribe) and the first base after resetNativeLog keep it.
      const reset = frame.k === 'base' && !result.error && Boolean(before) && before !== frame.epoch;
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
      if (renderBatch) renderBatch(batch, { reset });
      else for (const entry of batch) {
        if (entry.kind === 'event') renderEvent(entry.row, entry.row.replay);
        else renderMarker(entry, entry.replay);
      }
      // Keep every displayed ID, bounded above the LOG's 220 DOM rows.
      const character = state.characters[frame.cid];
      if (character?.events.length > 5000) character.events = character.events.slice(-5000);
      // Explained gaps continue on cs. Missing base/epoch or an unexplained hole
      // requests a new SUB once, from this event, never from a timer.
      if (!requested && (result.error === 'awaiting-base' || state.counters.missed > missed)) {
        requested = true;
        requestBase();
      }
      return result.error ?? frame.k;
    },
  };
}
