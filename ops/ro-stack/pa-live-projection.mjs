// G8L-211 M4 W4: this web server's own consumer-side copy of the pushed state, accumulated in push order like the browser's
// dashboard/state-delta.js. The relay keeps only sequence facts (epoch, seq, gone, ring); field values live here, for the
// server's own handlers only (admission, W-SETTLE, safety net). It is never a viewer's baseline: a viewer's full always is
// Native's answer to its own SUB or SNAP (rAthena clif_inventorylist / LoadEndAck: the map-server keeps no copy for late comers).
// Only the skill reducer, and no server global: the classic script runs against a private root, so this chain leaves
// globalThis.StateDelta absent as before (no browser command channel, no partial namespace for `StateDelta?.` probes).
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const skillFamilyUrl = new URL('./dashboard/skill-family.js', import.meta.url), skillRoot = {};
vm.runInThisContext(`(function (globalThis) {${readFileSync(skillFamilyUrl, 'utf8')}\n})`, { filename: skillFamilyUrl.href })(skillRoot);
const {createSkillReducer} = skillRoot.StateDelta.skillFamily;
const isObject = (value) => value && typeof value === 'object' && !Array.isArray(value);

// Inventory d contains changed slots, each the whole slot (Native item_json: i/id/n always, other fields absent = 0),
// so a slot replaces the mirrored one; other objects merge one level and scalars/arrays replace.
export function mergeFields(base, patch) {
  const result = { ...(base ?? {}) };
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (key === 'sk') continue; // Only the skill reducer may consume fragment envelopes.
    if (key === 'inv' && Array.isArray(value?.d)) {
      const slots = new Map((result.inv?.d ?? []).map(item => [item.i ?? item.inventoryIndex, item]));
      for (const item of value.d) {
        const slot = item.i ?? item.inventoryIndex;
        if ((item.n ?? item.amount) === 0) slots.delete(slot);
        else slots.set(slot, item);
      }
      result.inv = { ...result.inv, ...value, d: [...slots.values()] };
    } else result[key] = isObject(value) && isObject(result[key]) ? { ...result[key], ...value } : value;
  }
  return result;
}

// G8L-211 W2 fix3 (整合預演 r2 §1): the last pushed position of a character whose last viewer just left. A page that leaves
// for another page (World Tree → gacha) closes its stream before the next page subscribes; for that gap the World Tree
// check keeps the pushed map instead of the trailing live row. Bounded (newest kept, oldest dropped) and short-lived.
export const RELEASED_POSITION_LIMIT = 1024;
export const RELEASED_POSITION_TTL_MS = 10_000;

export function createLiveProjection({ relay, clock = Date.now }) {
  const entries = new Map(); // characterId -> { epoch, seq, f, updatedAt, changedAt, sentAt }
  const releasedPositions = new Map(); // characterId -> { map, rev, at }
  const accept = (event) => {
    const cid = Number(event?.cid);
    const entry = entries.get(cid);
    if (event?.type === 'full') {
      if (entry?.epoch === event.epoch && event.seq <= entry.seq) return;
      const consecutive = entry?.epoch === event.epoch && event.seq === entry.seq + 1;
      // Native puts the slot list only in a fresh-baseline full (SUB, SNAP, epoch, after gone: d:[], then the slot records
      // as deltas). A map-change full (r=MAP) carries inv {gen,n} without d: this consumer already holds the bag, like
      // state-delta.js. inStep (relay sequence fact: same epoch, no full awaited) says the held slots still belong to it.
      const slots = event.inStep && entry?.epoch === event.epoch && Array.isArray(entry.f?.inv?.d) ? entry.f.inv.d : null;
      const f = { ...event.f };
      if (consecutive && f.skp == null && entry.f.skp != null) f.skp = entry.f.skp;
      if (slots && isObject(event.f.inv) && !('d' in event.f.inv)) f.inv = { ...event.f.inv, d: slots };
      const skill = entry?.skill ?? createSkillReducer();
      if (!consecutive) skill.reset(entry?.epoch !== event.epoch);
      if (Object.hasOwn(f, 'sk')) skill.accept(f.sk);
      if (Object.hasOwn(f, 'sk') && (skill.repair() || (entry?.epoch === event.epoch && !consecutive && f.sk?.reset !== true))) relay?.requestSnapshot?.(cid);
      delete f.sk; // Keep only normalized committed rows and the consumer-private stage.
      entries.set(cid, { epoch: event.epoch, seq: event.seq, f, skill, updatedAt: event.updatedAt, changedAt: { ...event.changedAt }, sentAt: { ...event.sentAt } });
      releasedPositions.delete(cid);
    } else if (event?.type === 'delta') {
      // The closing RELEASED delta after gone has no entry to apply to (the relay only advanced its seq).
      if (!entry || entry.epoch !== event.epoch || event.seq !== entry.seq + 1) {
        if (entry && (entry.epoch !== event.epoch || event.seq > entry.seq + 1)) entry.skill.reset();
        return;
      }
      const now = clock();
      // Native send time (ms epoch) kept apart from the receive time: a late-arriving old sample must not look new.
      const sent = Number.isFinite(event.ts) && event.ts > 1e12 && event.ts <= now ? event.ts : now;
      for (const key of Object.keys(event.f)) if (JSON.stringify(entry.f?.[key]) !== JSON.stringify(event.f[key])) { (entry.changedAt ??= {})[key] = now; (entry.sentAt ??= {})[key] = sent; }
      if (Object.hasOwn(event.f, 'sk')) entry.skill.accept(event.f.sk);
      if (entry.skill.repair()) relay?.requestSnapshot?.(cid);
      entry.f = mergeFields(entry.f, event.f);
      entry.seq = event.seq;
      entry.updatedAt = now;
    } else if (event?.type === 'gone' || event?.type === 'resync') {
      entries.delete(cid);
      if (event.type === 'gone') releasedPositions.delete(cid);
    } else if (event?.type === 'released') {
      entries.delete(cid);
      // TAKEN / REJECT carry no trusted fact and leave a kept position as it was; the last viewer's leave replaces it.
      if (typeof event.trusted !== 'boolean') return;
      releasedPositions.delete(cid);
      if (!event.trusted || typeof entry?.f?.map !== 'string') return;
      releasedPositions.set(cid, { map: entry.f.map, rev: entry.f.rev ?? null, at: clock() });
      while (releasedPositions.size > RELEASED_POSITION_LIMIT) releasedPositions.delete(releasedPositions.keys().next().value);
    }
  };
  relay?.onEvent(accept);
  return {
    accept,
    // Current copy, or null while the relay cannot vouch for it (no full yet / gap / hub down / another seq).
    mirror(characterId) {
      const position = relay?.position(characterId);
      const entry = entries.get(characterId);
      if (!position || !entry || entry.epoch !== position.epoch || entry.seq !== position.seq) return null;
      return { epoch: entry.epoch, seq: entry.seq, f: entry.f, ...entry.skill.view(), updatedAt: entry.updatedAt, changedAt: entry.changedAt, sentAt: entry.sentAt };
    },
    // The position kept when the last viewer left, while still recent and no newer full / gone replaced it.
    released(characterId) {
      const entry = releasedPositions.get(characterId);
      if (!entry) return null;
      if (clock() - entry.at >= RELEASED_POSITION_TTL_MS) { releasedPositions.delete(characterId); return null; }
      return { map: entry.map, rev: entry.rev };
    },
  };
}
