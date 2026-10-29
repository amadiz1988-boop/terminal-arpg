import { applyCombatFrame, createCombatFrameState } from './combat-frame.mjs';
import { projectPlayerCombatEvent } from './player-combat-event.mjs';
import { createCombatTimeline, expandAttackAct } from './combat-timeline.mjs';

// The frozen damage grammar damageEvent reads: equal segments as v*n, otherwise a + b, nothing landed as Miss.
function damageExpression(facts) {
  const parts = expandAttackAct(facts)?.hits.map(hit => hit.damage) ?? [];
  if (!parts.some(Boolean)) return 'Miss';
  return parts.length > 1 && parts.every(part => part === parts[0]) ? `${parts[0]}*${parts.length}` : parts.join(' + ');
}

// Preserve the existing terminal line grammar, names still come from the shared resolver.
export function combatEventLine(event, { monsterName = () => '', itemName = () => '' } = {}) {
  const f = event.facts;
  const name = monsterName(f.mobId) || `怪物 #${f.mobId}`;
  if (event.eventType === 'MONSTER_HIT') return `攻擊 ${name} (${f.entityId}) 造成 ${f.damage} 傷害`;
  // Own attack on a monster only; other ATTACK_ACT lines have no existing grammar yet (W4).
  if (event.eventType === 'ATTACK_ACT') return f.sk === 'pc' && f.tk === 'mob'
    ? `攻擊 ${monsterName(f.tc) || `怪物 #${f.tc}`} (${f.t}) 造成 ${damageExpression(f)} 傷害` : null;
  if (event.eventType === 'MONSTER_KILL') return `擊倒 ${name} (${f.entityId})`;
  if (event.eventType === 'MONSTER_ZENY') return `[拾取] ${name}：獲得 ${f.amount.toLocaleString('en-US')} Zeny`;
  if (event.eventType === 'LOOT_ACQUIRED') return `拾取 ${itemName(f.itemId) || `道具 #${f.itemId}`} (${f.itemId}) × ${f.amount}`;
  return null;
}

// timeline (combat-timeline.mjs) receives every accepted frame, and with one every event row reaches the LOG through its
// logRow cue (W4): ATTACK_ACT when its first number lands, the other rows at their play time, replays at once, COMBAT_HIT
// never (decision q1). timing ({ profile, clock, diagnose }) makes the page's one timeline here; log.timeline is it, for
// the sound exit and Odin's Eye to subscribe. Without a timeline the LOG shows exactly what it showed before ATTACK_ACT.
export function createCombatLog({ renderEvent, renderMarker, renderBatch, diagnose = () => {}, lineForEvent = combatEventLine,
  timeline = null, timing = null }) {
  let state = createCombatFrameState(), generation;
  timeline ??= timing && createCombatTimeline({ diagnose, ...timing });
  const show = entries => {
    if (renderBatch) renderBatch(entries);
    else for (const entry of entries) {
      if (entry.kind === 'event') renderEvent(entry.row, entry.row.replay);
      else renderMarker(entry, entry.replay);
    }
  };
  // The LOG is a timeline subscriber like the others; it keeps no clock of its own (DESIGN §3.3).
  timeline?.subscribe(cue => {
    if (cue.kind === 'logRow' && cue.row) show([{ kind: 'event', row: cue.row, timed: true, at: cue.t, historical: cue.historical === true,
      segments: cue.segments ?? 0 }]);
  });
  return {
    timeline,
    handle(frame, context) {
      if (context.taken || Number(frame.cid) !== Number(context.characterId)) return 'ignored';
      if (generation !== context.generation) {
        generation = context.generation;
        state = createCombatFrameState();
        timeline?.reset();
      }
      const result = applyCombatFrame(state, frame);
      state = result.state;
      const batch = [], timed = [];
      for (const [index, entry] of result.entries.entries()) {
        if (entry.kind === 'event') {
          const row = projectPlayerCombatEvent(entry.event, lineForEvent, { pushed: true });
          const replay = entry.event.replay === true;
          timed.push({ event: entry.event, row: row && { ...row, replay }, replay });
          if (row && !timeline && row.eventType !== 'ATTACK_ACT') batch.push({ kind: 'event', row: { ...row, replay } });
        } else {
          if (entry.unexplained) diagnose('combat_unexplained_gap', entry.count,
            { cid: entry.cid, epoch: entry.epoch, from: entry.from, to: entry.to });
          const character = state.characters[frame.cid];
          const replay = frame.k === 'gap' && frame.from <= character.replay;
          const next = result.entries.slice(index + 1).find(e => e.kind === 'event');
          batch.push({ ...entry, cursor: entry.cursor ?? next?.event.cursor, replay });
        }
      }
      if (timeline && !result.error) timeline.ingest({ frameTs: frame.ts, events: timed });
      show(batch);
      // Keep every displayed ID, bounded above the LOG's 220 DOM rows.
      const character = state.characters[frame.cid];
      if (character?.events.length > 5000) character.events = character.events.slice(-5000);
      // Loss stays visible; the next live fact continues on cs. Only a real transport reconnect obtains a new base.
      return result.error ?? frame.k;
    },
  };
}
