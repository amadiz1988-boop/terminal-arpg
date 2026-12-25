import { applyCombatFrame, createCombatFrameState } from './combat-frame.mjs';
import { projectPlayerCombatEvent } from './player-combat-event.mjs';
import { itemNameFallback } from './item-name.mjs';
import { createCombatTimeline, expandAttackAct } from './combat-timeline.mjs';

// The frozen damage grammar damageEvent reads: equal segments as v*n, otherwise a + b, nothing landed as Miss.
function damageExpression(facts) {
  const parts = expandAttackAct(facts)?.hits.map(hit => hit.damage) ?? [];
  if (!parts.some(Boolean)) return 'Miss';
  return parts.length > 1 && parts.every(part => part === parts[0]) ? `${parts[0]}*${parts.length}` : parts.join(' + ');
}

// Preserve the existing terminal line grammar, names still come from the shared resolver.
export function combatEventLine(event, { monsterName = () => '', itemName = itemNameFallback, skillName = () => '' } = {}) {
  const f = event.facts;
  const name = monsterName(f.mobId) || `怪物 #${f.mobId}`;
  if (event.eventType === 'MONSTER_HIT') return `攻擊 ${name} (${f.entityId}) 造成 ${f.damage} 傷害`;
  // Own attack on a monster only; other ATTACK_ACT lines have no existing grammar yet (W4).
  if (event.eventType === 'ATTACK_ACT') return f.sk === 'pc' && f.tk === 'mob'
    ? `${f.skl > 0 ? `技能 ${skillName(f.skl) || '技能'} Lv.${f.lv} ` : ''}攻擊 ${monsterName(f.tc) || `怪物 #${f.tc}`} (${f.t}) 造成 ${damageExpression(f)} 傷害` : null;
  if (event.eventType === 'MONSTER_KILL') return `擊倒 ${name} (${f.entityId})`;
  if (event.eventType === 'MONSTER_ZENY') return `[拾取] ${name}：獲得 ${f.amount.toLocaleString('en-US')} Zeny`;
  if (event.eventType === 'FIELD_STORAGE_DEPOSIT') return `隨身倉庫：存入 ${f.amount} 件`;
  if (event.eventType === 'FIELD_SUPPLY_BUY') return `補給：${itemName(f.itemId)} ×${f.amount}`;
  if (event.eventType === 'LOOT_ACQUIRED') return `拾取 ${itemName(f.itemId)} (${f.itemId}) × ${f.amount}`;
  return null;
}

export const KEPT_EVENTS = 512;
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
  // The LOG is a timeline subscriber like the others; it keeps no clock of its own (DESIGN §3.3). Rows are drawn one
  // batch per pass, like one frame was before the timeline (G8L-285: one layout read and one scroll), and a gap marker
  // waits for the live row that follows it in its frame, so it is never shown ahead of that row.
  let due = [], handling = false;
  const leads = new WeakMap(); // row -> markers drawn just before it
  const drawDue = () => {
    if (handling || !due.length) return;
    const entries = due.flatMap(entry => [...(leads.get(entry.row) ?? []), entry]);
    due = [];
    show(entries);
  };
  timeline?.subscribe(cue => {
    if (cue.kind === 'logRow' && cue.row) due.push({ kind: 'event', row: cue.row, timed: true, at: cue.t,
      historical: cue.historical === true, segments: cue.segments ?? 0 });
  }, drawDue);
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
          if (timeline) batch.push({ kind: 'timed', item: timed.at(-1) });
          else if (row && row.eventType !== 'ATTACK_ACT') batch.push({ kind: 'event', row: { ...row, replay } });
        } else {
          if (entry.unexplained) diagnose('combat_unexplained_gap', entry.count,
            { cid: entry.cid, epoch: entry.epoch, from: entry.from, to: entry.to });
          const character = state.characters[frame.cid];
          const replay = frame.k === 'gap' && frame.from <= character.replay;
          const next = result.entries.slice(index + 1).find(e => e.kind === 'event');
          batch.push({ ...entry, cursor: entry.cursor ?? next?.event.cursor, replay });
        }
      }
      if (!timeline) show(batch);
      else {
        // Rows the timeline emits now (replays) stay in frame order with the markers; one draw for the frame.
        handling = true;
        let waiting;
        try { waiting = result.error ? new Set() : timeline.ingest({ frameTs: frame.ts, events: timed }); }
        finally { handling = false; }
        const now = new Map(due.map(entry => [entry.row, entry]));
        due = [];
        const entries = [];
        let markers = [];
        for (const entry of batch) {
          if (entry.kind !== 'timed') { markers.push(entry); continue; }
          const { item } = entry;
          if (item.row && waiting.has(item.event.eventId)) { leads.set(item.row, [...(leads.get(item.row) ?? []), ...markers]); markers = []; }
          else if (now.has(item.row)) { entries.push(...markers, now.get(item.row)); markers = []; }
        }
        entries.push(...markers);
        if (entries.length) show(entries);
      }
      // Displayed IDs, kept to drop what a replay sends again: at most 64 events (COMBAT_FRAME_LIMITS.replay), so 512 is plenty. Every frame rebuilds
      // the ID set and sorts the whole list (combat-frame.mjs): at 5000 a frame cost 16 times the first ones, so a long hunt kept getting slower (g211-fps-main).
      const character = state.characters[frame.cid];
      if (character?.events.length > KEPT_EVENTS) character.events = character.events.slice(-KEPT_EVENTS);
      // Loss stays visible; the next live fact continues on cs. Only a real transport reconnect obtains a new base.
      return result.error ?? frame.k;
    },
  };
}
