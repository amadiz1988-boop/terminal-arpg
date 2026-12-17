// G8L-211 W2: the one combat sound exit (odin-audio DESIGN §3.3). It takes the timed cues of combat-timeline.mjs and
// plays them the way roBrowserLegacy (RBL, b6ee6af5) does; nothing here reads LOG text or knows about Odin's Eye.
//   SoundManager.js : same file 100 ms, same-file instance cap, volume by distance, context not running -> dropped
//   Damage.js       : hit sound chosen when the number is made (player target -> job table, else attacker's weapon table)
//   EntitySound.js  : ACT frame sound, 'atk' -> the weapon's swing file, pets silent, same action+frame+file once
// Project rules that RBL does not have, all listed in REPORT: decision q5 (look not arrived -> no weapon/job sound,
// one diagnostic), decision q2 (a cue older than 5 s is dropped, a hidden tab gets the recent ones back), and a cue
// carries its own time so the exit starts it with source.start(when) instead of a timer.
import { JOB_HIT_SOUNDS, WEAPON_HIT_SOUNDS, WEAPON_SWING_SOUNDS, WEAPON_TYPE_EXPANSION } from './combat-sound-tables.mjs';

export const COMBAT_AUDIO = Object.freeze({
  sameSoundDelayMs: 100, // RBL SoundManager.js:23 C_SAME_SOUND_DELAY
  maxSoundInstances: 10, // RBL SoundManager.js:22 C_MAX_SOUND_INSTANCES
  lateCueMs: 5000, // decision q2: a cue later than this is not replayed
  weaponTypeMax: 103, // RBL WeaponType.MAX; sprite numbers between 31 and this go through WEAPON_TYPE_EXPANSION
  // Decoded PCM kept (length x channels x 4 B). Over it, a file unused for coldMs and not playing is let go, oldest use first:
  // RBL frees its decoded sounds by scene (SoundManager.stop, MapRenderer.js:171/290) and a file unused 30 s (MemoryManager.js:27).
  bufferBytes: 16 * 1024 * 1024,
  coldMs: 30_000,
});

// RBL SoundManager.js:191-192 playPosition. Cells are [x, y]; 25 cells away is the 0.1 floor.
export function distanceVolume(source, listener) {
  const dist = Math.floor(Math.hypot(source[0] - listener[0], source[1] - listener[1]));
  return Math.max(1 - Math.abs(((dist - 1) * (1 - 0.01)) / (25 - 1) + 0.01), 0.1);
}

// Q4 (11/12): RBL's playPosition reads Session.Entity.position whether or not anything is drawn (SoundManager.js:191). A closed eye
// has no sight view, so its cells are the state push's: the player's own cell and the monsters it lists, in the sight view's shape
// ({ selfId, entities: [{ id, x, y }] }). No state is no coordinate (null); a cell that is not two finite numbers is none either.
export function stateSoundView(live, selfId) {
  if (!live) return null;
  const monsters = Array.isArray(live.monsters) ? live.monsters : [];
  return { selfId, entities: [{ id: selfId, x: live.playerX, y: live.playerY }, ...monsters.map(({ id, x, y }) => ({ id: Number(id), x, y }))] };
}

// context(): the page's AudioContext or null; loadBuffer(file): Promise<AudioBuffer|null>; now(): local ms on the
// clock the cues use; volume(): 0..1 master (0 when muted); snapshot(): what the cells are read from (the sight view) or null;
// stateView(): the cells of a closed eye (stateSoundView) or null, asked only when snapshot() gave nothing;
// listener(snapshot): [x, y] of the player; onStart({ file, whenMs, gain, tag }) reports each sound that really started (tag is
// the caller's, passed through playAt). playAt's position is [x, y] or a function of the snapshot returning it.
// RBL reads both cells once, when playPosition is called (SoundManager.js:190-193); after the decode it only multiplies that
// volume by the master, with no second read of a position (:137-146). Here a sound with a position takes one snapshot when it is
// asked for: not inside the caller's frame callback, but in a microtask of that same frame, one view per sound (a sight view is
// not a free read; RBL reads its cells inside the frame too, Damage.render in the render loop, MapRenderer.js:406 at 00018f7).
// The sound reads its source and the listener from that snapshot only.
// A source that leaves sight later keeps the cell it was asked with, as RBL's removed entity keeps its position array.
export function createSoundOutput({ context, loadBuffer, now, volume, snapshot = () => null, listener = () => null, stateView = () => null, diagnose = () => {}, onStart = () => {} }) {
  const playing = new Map(); // file -> { instances, lastTick }
  const buffers = new Map(); // file -> Promise<AudioBuffer|null>
  const kept = new Map(); // file -> { bytes, usedAt } of a decoded buffer, least recently used first
  let keptBytes = 0;
  function keep(file, buffer) {
    const bytes = buffer.length * buffer.numberOfChannels * 4 || 0;
    kept.set(file, { bytes, usedAt: now() }); keptBytes += bytes;
    for (const [cold, entry] of kept) {
      if (keptBytes <= COMBAT_AUDIO.bufferBytes || now() - entry.usedAt < COMBAT_AUDIO.coldMs) break;
      if (playing.get(cold)?.instances.length) continue;
      kept.delete(cold); buffers.delete(cold); playing.delete(cold); keptBytes -= entry.bytes;
    }
  }
  function bufferOf(file) {
    const used = kept.get(file);
    if (used) { kept.delete(file); used.usedAt = now(); kept.set(file, used); }
    if (!buffers.has(file)) {
      let absent = false;
      const loading = Promise.resolve(loadBuffer(file)).catch(error => { absent = error?.status === 404; return null; });
      // A failed load is not kept, the next play retries (RBL SoundManager.js:94-98). A file the server does not have (404) is kept as
      // null: this page does not ask for it again (bgm-loop R2; Legacy's Client.loadFile answers a failed file from its memory, Core/Client.js:116, MemoryManager.js:98-99).
      void loading.then(buffer => {
        if (buffer) keep(file, buffer);
        if (!buffer && !absent && buffers.get(file) === loading) buffers.delete(file);
      });
      buffers.set(file, loading);
    }
    return buffers.get(file);
  }
  const cellIn = (value, shot) => {
    const cell = typeof value === 'function' ? value(shot) : value;
    return Array.isArray(cell) && Number.isFinite(cell[0]) && Number.isFinite(cell[1]) ? cell : null;
  };
  // Anything but two finite cells (no sight session, an entity out of sight, a snapshot or cell that throws) is no coordinate:
  // factor 1. A throw is one diagnostic for its sound.
  function levelOf(position, file) {
    try {
      const shot = snapshot() ?? stateView(), from = cellIn(position, shot), where = from && cellIn(listener, shot);
      return where ? distanceVolume(from, where) : 1;
    } catch {
      diagnose('combat_audio_position_failed', 1, { file });
      return 1;
    }
  }
  function playAt(file, whenMs, position = null, tag = null, valid = () => true) {
    if (!valid()) return;
    const ctx = context();
    if (!file || !ctx) return;
    if (now() - whenMs > COMBAT_AUDIO.lateCueMs) { diagnose('combat_audio_cue_late', 1, { file }); return; }
    if (volume() <= 0) return;
    // Every sound takes the same hops, so sounds of one file still start in the order they were asked for.
    const loading = bufferOf(file), level = Promise.resolve().then(() => position === null ? 1 : levelOf(position, file));
    void Promise.all([loading, level]).then(([buffer, factor]) => {
      if (!buffer) return;
      if (!valid()) return; // Effect owner may have closed/expired while decoding its buffer.
      // Autoplay not unlocked / tab in the background: drop the sound rather than replay it late (SoundManager.js:141-144).
      if (ctx.state !== 'running') { diagnose('combat_audio_context_dropped', 1, { file }); return; }
      const gain = Math.min(factor * volume(), 1);
      if (gain <= 0) return;
      let entry = playing.get(file);
      if (!entry) playing.set(file, entry = { instances: [], lastTick: -Infinity });
      if (entry.lastTick > whenMs - COMBAT_AUDIO.sameSoundDelayMs || entry.instances.length >= COMBAT_AUDIO.maxSoundInstances) return;
      const source = ctx.createBufferSource(), gainNode = ctx.createGain();
      source.buffer = buffer;
      gainNode.gain.value = gain;
      source.connect(gainNode);
      gainNode.connect(ctx.destination);
      const instance = { source, gainNode };
      source.onended = () => {
        gainNode.disconnect();
        const index = entry.instances.indexOf(instance);
        if (index !== -1) entry.instances.splice(index, 1);
      };
      entry.instances.push(instance);
      entry.lastTick = whenMs;
      const wait = whenMs - now();
      source.start(wait > 0 ? ctx.currentTime + wait / 1000 : 0);
      onStart({ file, whenMs, gain, tag });
    });
  }
  return { playAt, diagnostics: () => ({ files: kept.size, bytes: keptBytes }) };
}

// RBL EntityState.js plays its state sounds with Sound.playPosition, except the cloaking sound of Camouflage / Stealth Field (:460)
// and Shadow Form (:476): those are Sound.play, where a position is not a volume (SoundManager.js:123-125), so no distance.
const STATE_SOUNDS_WITHOUT_DISTANCE = Object.freeze(['effect/assasin_cloaking.wav']);

// EffectManager's wav shares the exact same output, preferences and same-file limits.
export function createEffectSound({ output, assets }) {
  // position: the effect's cell, or a function of the snapshot returning it (see playAt).
  const sound = { play(wav, whenMs, valid, position = null) {
    const name = String(wav).replaceAll('\\', '/').toLowerCase();
    const url = assets?.[`data/wav/${name.endsWith('.wav') ? name : name + '.wav'}`];
    if (url) output.playAt(url, whenMs, position, null, valid);
  },
  // An EntityState sound (the eye's sound outlet): the file name is the state table's, as EntityState.js writes it.
  playState(wav, whenMs, valid, position) {
    sound.play(wav, whenMs, valid, STATE_SOUNDS_WITHOUT_DISTANCE.includes(wav) ? null : position);
  } };
  return sound;
}

// RBL EntitySound.js. state per entity: the last played action / frame / file, so a frame drawn again is not replayed.
export function createEntitySound({ output, attackFileOf }) {
  const last = new Map(); // entity -> { action, animation, fileName, counter }
  const stateOf = entity => {
    if (!last.has(entity)) {
      last.set(entity, { action: -1, animation: -1, fileName: null, counter: -1 });
      if (last.size > 5000) last.delete(last.keys().next().value); // bounded, oldest entity first
    }
    return last.get(entity);
  };
  return {
    // entity: { id, kind, position }. fileName is the ACT's sound name for this frame.
    play(entity, fileName, action, animation, whenMs) {
      if (entity.kind === 'pet') return; // EntitySound.js:43 a pet does not produce sound
      const state = stateOf(entity.id);
      if (state.action === action && state.animation === animation && state.fileName === fileName) return;
      state.action = action; state.animation = animation; state.fileName = fileName;
      let file = fileName;
      if (fileName === 'atk') { // EntitySound.js:57-63
        file = attackFileOf(entity);
        if (!file) return; // attackFileOf says why when the cause is worth a diagnostic
      }
      output.playAt(file, whenMs, entity.position ?? null);
    },
    free(entityId) { last.delete(entityId); stateOf(entityId); },
    // EntitySound.js:84-95 lets a looping animation sound again once per loop.
    freeOnAnimationEnd(entityId, animation, size) {
      if (animation < size) return;
      const count = Math.floor(animation / size), state = stateOf(entityId);
      if (state.counter !== count) { this.free(entityId); stateOf(entityId).counter = count; }
    },
  };
}

// look: { weapon, job } raw look values of an entity, or null when its look has not arrived.
// lookAsset: createLookAssets(...).lookAsset of ro-look-assets.mjs (the RBL getWeaponType port).
export function createWeaponTypeOf(lookAsset) {
  return function weaponTypeOf(look) {
    if (!look || !Number.isInteger(look.weapon)) return null;
    const asset = lookAsset('weapon', look.weapon);
    if (!asset.valid) return null;
    if (Number.isInteger(asset.weaponType)) return asset.weaponType;
    // RBL getWeaponType(id, true): a sprite number between the base types and MAX is a specific weapon.
    return asset.spriteId > 30 && asset.spriteId < COMBAT_AUDIO.weaponTypeMax ? WEAPON_TYPE_EXPANSION[asset.spriteId] ?? null : null;
  };
}

// lookOf(entityId) -> { weapon, job } | null; cellOf(entityId, snapshot) -> [x, y] | null, read once per sound (see playAt); kindOf is the cue's facts (sk / tk).
export function createCombatAudio({ output, lookOf, lookAsset, positionOf: cellOf = () => null,
  random = Math.random, diagnose = () => {} }) {
  const positionOf = entity => shot => cellOf(entity, shot);
  const weaponTypeOf = createWeaponTypeOf(lookAsset);
  const swingFileOf = entity => {
    if (entity.kind !== 'pc') return null; // RBL only loads an attack file when a player's weapon layer loads (EntityView.js:738)
    const type = weaponTypeOf(lookOf(entity.id));
    if (type === null) { diagnose('combat_audio_look_missing', 1, { entity: entity.id, for: 'swing' }); return null; }
    return WEAPON_SWING_SOUNDS[type]?.[0] ?? null; // the second file of each row is unused in RBL (Entity.js:621-627)
  };
  const entitySound = createEntitySound({ output, attackFileOf: swingFileOf });

  // RBL Damage.js:481-488. null = no sound.
  function hitFile(cue) {
    const f = cue.facts;
    if (!(cue.damage > 0)) return null; // MISS makes no number sound (Damage.js:424-432)
    if (f.tk === 'pc') {
      const look = lookOf(f.t);
      if (!look || !Number.isInteger(look.job)) { diagnose('combat_audio_look_missing', 1, { entity: f.t, for: 'job-hit' }); return null; }
      return (JOB_HIT_SOUNDS[look.job] ?? JOB_HIT_SOUNDS[0])[0]; // DB.getJobHitSound
    }
    let type = 0; // a non-player attacker has no weapon (Entity.js:584)
    if (f.sk === 'pc') {
      type = weaponTypeOf(lookOf(f.s));
      if (type === null) { diagnose('combat_audio_look_missing', 1, { entity: f.s, for: 'weapon-hit' }); return null; }
    }
    const files = WEAPON_HIT_SOUNDS[type];
    return files?.length ? files[Math.floor(random() * files.length)] : null; // DB.getWeaponHitSound
  }

  // The setAction a sound cue belongs to (cue.motionAt): a new one frees the entity's sound memory (EntityAction.js:145).
  const motionOf = new Map();
  // ATTACK_ACT names the kind of both sides; a cue without facts is a monster's death (MONSTER_KILL).
  const kindOf = cue => !cue.facts ? 'mob' : cue.entity === cue.facts.s ? cue.facts.sk : cue.facts.tk;

  return {
    entitySound,
    // The single subscriber function for combat-timeline: 'hit' (a number lands) and 'sound' (a drawn ACT frame carries
    // a sound, combat-timeline actSoundCues) make noise; hurt / die / motion / logRow cues are for the LOG and the picture.
    onCue(cue) {
      if (cue.kind === 'hit') {
        const file = hitFile(cue);
        if (file) output.playAt(file, cue.t, positionOf(cue.entity));
      } else if (cue.kind === 'sound') {
        if (motionOf.get(cue.entity) !== cue.motionAt) {
          entitySound.free(cue.entity);
          motionOf.delete(cue.entity);
          motionOf.set(cue.entity, cue.motionAt);
          if (motionOf.size > 5000) motionOf.delete(motionOf.keys().next().value);
        }
        entitySound.play({ id: cue.entity, kind: kindOf(cue), position: positionOf(cue.entity) }, cue.file, cue.action, cue.frame, cue.t);
      }
    },
  };
}

// G8L-211 17: the sound of the player's OWN skills while Odin's Eye is closed. The exit above only knows the hit numbers of ATTACK_ACT; a skill's own
// sound is its effect row's wav (EffectManager.js:725-741 plays it with the effect), so a closed eye heard the plain hit and nothing else. Two
// entrances, neither of which keeps a frame loop or a sight subscription:
//   onCue(cue)  a cue of the combat timeline (the lane that already runs for the LOG): the packet's rows at its motion cue, each hit's rows at the hit
//               (the split odin-fx-engine onCue makes for an open eye: playSkillPacket / playSkillHit). Skills that deal damage.
//   frame(f)    a sight-shaped frame carrying ONLY the viewer's own `use` / `cast` rows (DECISIONS 11/04 18:09: Native sends the own use / cast, SELF
//               only, with the eye closed). Skills that deal none. `skl` rows are not taken here: the combat lane owns the damaging ones.
// Which table row sounds is skillCues (odin-skill-cues.mjs), the one the eye draws from; this takes the wav of each effect row
// (odin-fx-data.generated.js) and hands it to play (the effect sound). Project rule, not Legacy's (it has no closed eye): an open eye plays its own
// skills (Legacy's SoundManager or the FX engine), closed() says which. The skill tables (110 KB) load once, when the first own skill needs them.
const OWN_SKILL_REMEMBERED = 128;
const OWN_SKILL_BODY = Object.freeze({ kd: 'pc', action: 'idle' }); // a closed eye has no sight to say who is drawn; a skill's rows are the same whoever stands there
export function createOwnSkillSound({ selfId, closed, play, now = () => 0, random = Math.random, fxData = () => globalThis.roOdinFxData,
  loadCues = () => import('./odin-skill-cues.mjs'), loadTables = () => import('./odin-skill-tables.generated.js'), tables = () => globalThis.roOdinSkillTables,
  diagnose = () => {} }) {
  const seen = new Set();
  let cues = null, loading = null;
  // One event, one sound set, however many entrances name it.
  function fresh(key) {
    if (seen.has(key)) return false;
    seen.add(key);
    if (seen.size > OWN_SKILL_REMEMBERED) seen.delete(seen.keys().next().value);
    return true;
  }
  // EffectManager.js:728-732: a wav with %d takes the row's random value; the row's own delayWav moves it.
  function sound(effectId, at) {
    const rows = fxData()?.effects?.[effectId];
    if (!Array.isArray(rows)) return;
    for (const d of rows) {
      if (!d?.wav) continue;
      const choice = Array.isArray(d.rand) ? Math.round(d.rand[0] + random() * (d.rand[1] - d.rand[0])) : 0;
      play(String(d.wav).replaceAll('%d', String(choice)), at + (Number.isFinite(d.delayWav) ? d.delayWav : 0), closed);
    }
  }
  const loaded = () => cues !== null && Boolean(tables());
  // Run now when the tables are there; otherwise after they are (a failed load is one diagnostic, the next own skill asks again).
  function whenLoaded(run) {
    if (loaded()) { run(); return; }
    loading ??= Promise.all([loadCues(), loadTables()]).then(([module]) => { cues = module; }).catch(() => { loading = null; diagnose('own_skill_tables_failed', 1, {}); });
    void loading.then(() => { if (loaded() && closed()) run(); });
  }
  function onCue(cue) {
    const f = cue?.facts;
    if (!f || !(f.skl > 0) || f.s !== selfId() || !closed()) return;
    if (cue.kind !== 'motion' && !(cue.kind === 'hit' && cue.damage > 0)) return;
    if (cue.eventId == null || !fresh(`${cue.kind}:${cue.eventId}:${cue.segment ?? 0}:${cue.hand ?? 0}`)) return;
    const at = Number.isFinite(cue.t) ? cue.t : now();
    whenLoaded(() => {
      if (cue.kind === 'motion') {
        for (const item of cues.combatSkillPacketCues(f, () => true, random) ?? []) for (let k = 0; k < item.count; k++) sound(item.effectId, at + item.at + item.step * k);
      } else {
        for (const row of cues.combatSkillHitCues(f, cue.damage, cue.segment ?? 0) ?? []) for (let n = 0; n < row.count; n++) sound(row.effectId, at);
      }
    });
  }
  // A frame is the sight lane's envelope ({ k: 'ev', ev: [...] }); anything but the viewer's own use / cast is left alone.
  function frame(f) {
    if (f?.k !== 'ev' || !Array.isArray(f.ev) || !closed()) return;
    const self = selfId();
    for (const event of f.ev) {
      if ((event?.e !== 'use' && event?.e !== 'cast') || event.s !== self || !Number.isSafeInteger(event.sk)) continue;
      if (!fresh(`${event.e}:${event.sk}:${event.t}:${event.at}`)) continue;
      const at = now();
      whenLoaded(() => {
        for (const cue of cues.skillCues(event, { tables: tables(), entity: () => OWN_SKILL_BODY })) {
          if (cue.draw === true && cue.effectId != null) sound(cue.effectId, at);
        }
      });
    }
  }
  return { onCue, frame, diagnostics: () => ({ remembered: seen.size, loaded: loaded() }) };
}
