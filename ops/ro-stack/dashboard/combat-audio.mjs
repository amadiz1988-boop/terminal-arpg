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
});

// RBL SoundManager.js:192-193 playPosition. Cells are [x, y]; 25 cells away is the 0.1 floor.
export function distanceVolume(source, listener) {
  const dist = Math.floor(Math.hypot(source[0] - listener[0], source[1] - listener[1]));
  return Math.max(1 - Math.abs(((dist - 1) * (1 - 0.01)) / (25 - 1) + 0.01), 0.1);
}

// context(): the page's AudioContext or null; loadBuffer(file): Promise<AudioBuffer|null>; now(): local ms on the
// clock the cues use; volume(): 0..1 master (0 when muted); listener(): [x, y] of the player.
export function createSoundOutput({ context, loadBuffer, now, volume, listener = () => null, diagnose = () => {} }) {
  const playing = new Map(); // file -> { instances, lastTick }
  const buffers = new Map(); // file -> Promise<AudioBuffer|null>
  function bufferOf(file) {
    if (!buffers.has(file)) {
      const loading = Promise.resolve(loadBuffer(file)).catch(() => null);
      // A failed load is not kept, the next play retries (RBL SoundManager.js:78-83).
      void loading.then(buffer => { if (!buffer && buffers.get(file) === loading) buffers.delete(file); });
      buffers.set(file, loading);
    }
    return buffers.get(file);
  }
  function playAt(file, whenMs, position = null) {
    const ctx = context();
    if (!file || !ctx) return;
    if (now() - whenMs > COMBAT_AUDIO.lateCueMs) { diagnose('combat_audio_cue_late', 1, { file }); return; }
    const where = position && listener();
    const level = where ? distanceVolume(position, where) : 1;
    if (level * volume() <= 0) return;
    bufferOf(file).then(buffer => {
      if (!buffer) return;
      // Autoplay not unlocked / tab in the background: drop the sound rather than replay it late (SoundManager.js:86-89).
      if (ctx.state !== 'running') { diagnose('combat_audio_context_dropped', 1, { file }); return; }
      const gain = Math.min(level * volume(), 1);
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
    });
  }
  return { playAt };
}

// RBL EntitySound.js. state per entity: the last played action / frame / file, so a frame drawn again is not replayed.
export function createEntitySound({ output, attackFileOf }) {
  const last = new Map(); // entity -> { action, animation, fileName, counter }
  const stateOf = entity => {
    if (!last.has(entity)) last.set(entity, { action: -1, animation: -1, fileName: null, counter: -1 });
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
    free(entityId) { last.set(entityId, { action: -1, animation: -1, fileName: null, counter: -1 }); },
    // EntitySound.js:84-95 lets a looping animation sound again once per loop.
    freeOnAnimationEnd(entityId, animation, size) {
      if (animation < size) return;
      const count = Math.floor(animation / size), state = stateOf(entityId);
      if (state.counter !== count) { this.free(entityId); stateOf(entityId).counter = count; }
    },
  };
}

// The ACT sound table is data, not rules: layer ('body' | 'weapon' | 'shield' | 'robe' | 'head' ...) x key x action,
// each a list of { frame, file } exactly as the offline extraction writes `events` (mob-act-sounds.json, body-act-atk.json).
export function createActSoundTable(layers) {
  return {
    soundAt(layer, key, action, frame) {
      return layers?.[layer]?.[key]?.[action]?.find(event => event.frame === frame)?.file ?? null;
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

// lookOf(entityId) -> { weapon, job } | null; positionOf(entityId) -> [x, y] | null; kindOf is the cue's facts (sk / tk).
export function createCombatAudio({ output, lookOf, lookAsset, positionOf = () => null, actSounds = createActSoundTable({}),
  random = Math.random, diagnose = () => {} }) {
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

  return {
    entitySound,
    // The single subscriber function for combat-timeline: 'hit' (a number lands) and 'actSound' (an ACT frame carries a
    // sound) make noise; swing / hurt / die / motion / logRow cues are for the LOG and the picture.
    onCue(cue) {
      if (cue.kind === 'hit') {
        const file = hitFile(cue);
        if (file) output.playAt(file, cue.t, positionOf(cue.entity));
      } else if (cue.kind === 'actSound') {
        // { entity, entityKind, layer, key, action, frame }: the picture's (or the LOG's) walk through an ACT.
        const file = actSounds.soundAt(cue.layer, cue.key, cue.action, cue.frame);
        if (file) entitySound.play({ id: cue.entity, kind: cue.entityKind, position: positionOf(cue.entity) }, file, cue.action, cue.frame, cue.t);
      }
    },
  };
}
