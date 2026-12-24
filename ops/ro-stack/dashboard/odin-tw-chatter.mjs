// G8L-211 TW NPC chatter (user 12/06 R4): the TalesWeaver NPCs (class 19000-19998, scripts/lib/odin-rbl-tw.mjs; Native TW_*) now and then show one of
// Legacy's own head emotions (emotion.spr, the attachment onEntityEmotion adds: Engine/MapEngine/Entity.js:535-546). The emotion is a local 'emo'
// sight event through the eye's feed (odin-rbl-feed ROUTES.emo -> EMOTION), never the server: rAthena's NPC emotion is clif_emotion, an area broadcast
// per NPC (script `emotion`), and 290 NPCs doing that on a timer would load the world tree. Pure picture: random, rare, at most CHATTER.max at a time,
// only near the hero, only on TW NPCs. A neighbour (within CHATTER.near) answers within CHATTER.reply, so a group takes turns.
// It also staggers the idle loop: setAction gives every entity animation.tick = now (Renderer/Entity/EntityAction.js:134) and an idle loop's frame is
// (now - tick) / delay (Renderer/Entity/EntityRender.js:805, :1031-1035), so a group that enters sight at once would loop in step.
// No timer of its own and no import: frame(now) runs in Legacy's Renderer frame (odin-rbl-stage minimapFrame).
// R6 (user 12/08, after phones ran out of memory): each TW NPC stands (ACT action 0) and has at most one feature action (ACT action 1, tw2ro_slim.py;
// Legacy's NPC WALK slot, EntityAction.js:244-250, unused since they never walk). The NPC whose emotion turn it is plays it once and Legacy's own
// animation.next puts it back to standing (EntityRender.js:1047-1048), on the same beat as the emotion, no timer. An NPC with no feature has one ACT
// action, so action 1 wraps to standing (EntityRender.js:796-800 index modulo).
// Memory: Legacy keeps a sprite and its GL textures until MemoryManager.clean finds it unused for 30 s (MemoryManager.js:113-129), so a walk past many
// TW NPCs piled them up. release(job) is called once no entity of that look is left in Legacy's list (after the fade, EntityManager.js:477-494), and the
// stage frees it with freeLook (below), which ends in Legacy's own MemoryManager.remove. createTwGate lets the TW NPCs in one at a time (below).
export const TW_FIRST = 19000, TW_LAST = 19998;
export const CHATTER = Object.freeze({ max: 3, gap: 600, show: 3000, every: [8000, 25000], reply: [3000, 6000], near: 4, view: 10, phase: 30000, check: 250 });
// Emotion types (Legacy DB/Emotions.js): in a group ! ? ♪ aha ... thx heh hmm gg ok; alone ♪ ... hmm aha.
export const TALK = Object.freeze([0, 1, 2, 5, 9, 15, 18, 20, 29, 33]);
export const ALONE = Object.freeze([2, 9, 20, 5]);
export const TW_KEEP = 24; // R41 R2i (中控 12/16): looks no entity wears are kept decoded and packed (hold) up to this many, the least recently worn freed past it: walking back is no new fetch, decode or pack (each one raised the renderer's memory for good)
export const TW_CAP = 24; // the most TW NPCs seen at once anywhere on the world tree is 23 (r5 placement, AREA_SIZE 14): a safety net, not a cut
export const TW_ADMIT_GAP = 300; // ms between two TW NPCs let into Legacy (createTwGate admit)
export const TW_ADMIT_EACH = 2; // decoded TW NPCs let in per Legacy frame (r5, 中控 12/09: under the arrival veil, so all are in before it lifts)
const feature = () => ({ action: 1, frame: 0, repeat: false, play: true, next: { action: 0, frame: 0, repeat: true, play: true } });

// R7: frees a look's files as Legacy's MemoryManager.remove does (Core/MemoryManager.js:205-278: deleteTexture per frame and palette, SpriteAtlas room,
// the entry), but deletes and clears the textures first: remove() asks gl.isTexture() before each delete (:228, :233), a synchronous round trip to the GPU
// process that waits for the queued uploads. A TW look has up to ~150 frames: on the world tree under phone conditions remove() took up to 1.4 s a look,
// 5.8 s in a 90 s walk (g211-tw-extract R7 profile). memory: Legacy's MemoryManager (get on a file not loaded gives no data; remove drops the slot).
export function freeLook(gl, files, memory) {
  for (const file of files) {
    dropTextures(gl, memory.get(file));
    memory.remove(gl, file);
  }
}
// web-perf-bisect r3: the same for any file Legacy frees (odin-rbl-stage wraps MemoryManager.remove with it, so its timed clean, cleanChunk, asks no
// gl.isTexture either: 359-416 ms of a 60 s walk in r3 profiles): the textures of a .spr (frames, palette), a .pal and a .str (layers' materials) are
// deleted and cleared, and remove() then finds none to ask about. deleteTexture of a deleted or lost texture does nothing (WebGL spec 5.14.8).
// release：.str 的圖同一個檔共用一張（odin-rbl-textures.mjs g8lShared），舞台給 releaseTexture，最後一個放掉才刪。
export function dropTextures(gl, data, release = (g, t) => g.deleteTexture(t)) {
  if (!gl || !data) return;
  for (const frame of data.frames ?? []) if (frame?.texture) { gl.deleteTexture(frame.texture); frame.texture = null; }
  if (data.texture) { gl.deleteTexture(data.texture); data.texture = null; }
  for (const layer of data.layers ?? []) for (const [i, material] of (layer?.materials ?? []).entries()) if (material) { release(gl, material); layer.materials[i] = null; }
}
// remove: Legacy's MemoryManager.remove; memory: its MemoryManager. The remove the stage puts in its place: textures dropped first, then Legacy's own.
// exist first: get() makes a slot for a file it lacks (MemoryManager.js:56-60), and remove() then goes on to read that name as a string (:212).
export const removeWithoutQuery = (remove, memory, release) => (gl, filename) => {
  if (memory.exist(filename)) dropTextures(gl, memory.get(filename), release);
  return remove(gl, filename);
};

export const isTw = entity => Number.isInteger(entity?.job) && entity.job >= TW_FIRST && entity.job <= TW_LAST;
const cells = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));

// R7 (user 12/08 19:40-19:45: load the map's NPCs while the logo / the bridge's film plays, decoded before the player enters, "進去一開始就全開"): as
// Legacy's loading screen loads a map's files before it goes (Renderer/MapRenderer.js:193-232), the looks of the NPCs in sight of `at` are loaded
// through Legacy's own loader, one look at a time (each a worker decode and its textures; the next once the .spr is in). rows: odin-hub-npcs.mjs
// [class, x, y, body path], nearest first; at most `cap` TW looks (TW_CAP, the most ever in sight). client: Legacy's Client; each look is loaded as
// EntityView asks it (Renderer/Entity/EntityView.js:387-417: the .act, then the .spr in RGBA for a non-player), the next once the .spr is in or failed.
// done() once all are in; the returned stop() gives up (no done); null when all were in at once (done already called). Nothing else is kept: the entities
// that come take them from MemoryManager.
export const PRELOAD_VIEW = 14; // Native's AREA_SIZE (battle_config area_size): what is in sight on arrival
// web-perf-bisect r3 (user 12/09: what the next page would work on is done behind the logo / film): Legacy's SpriteAtlas packs a sprite file the first
// time one of its frames is drawn (Renderer/SpriteAtlas.js:10, :346 frame -> pack), so the looks decoded here were all packed and uploaded in the first
// frames after the arrival. pack(spr) packs each look as it comes in, still behind the picture. It and the next look each wait for an idle moment
// (idle(fn)), as Legacy's own MemoryManager.clean frees in idle chunks (Core/MemoryManager.js:140-157 cleanChunk): a look's decode, its pack and
// the frame being drawn are three tasks, not one.
// r4 (user 12/09: the logo's bar counts this work too): progress(bytes, of) before each look and once all are in; a look counts as its two files' bytes (rows [4] + [5]).
export function preloadLooks({ rows, at, client, done, view = PRELOAD_VIEW, cap = TW_CAP, pack = () => {}, idle = run => run(), progress = () => {} }) {
  let tw = 0, i = 0, live = true, got = 0;
  const sizes = new Map();
  for (const row of rows) if (cells([row[1], row[2]], at) <= view && (!isTw({ job: row[0] }) || tw++ < cap)) sizes.set(row[3], (row[4] || 0) + (row[5] || 0));
  const paths = [...sizes.keys()], of = paths.reduce((sum, path) => sum + sizes.get(path), 0);
  const packed = spr => idle(() => { if (!live) return; try { pack(spr); } catch { /* not packed now: Legacy packs it when it is first drawn, as before */ } idle(next); });
  const next = () => { if (!live) return; if (i > 0) got += sizes.get(paths[i - 1]); progress(got, of); if (i < paths.length) { const path = paths[i++]; client.loadFile(`${path}.act`); client.loadFile(`${path}.spr`, packed, next, { to_rgba: true }); } else { live = false; done(); } };
  next();
  return live ? () => { live = false; } : null;
}
// r4 (user 12/09: what the next page works on is done behind the logo): looks decoded behind the logo for a hero elsewhere are used when the hero gets
// to the World Tree, maybe minutes later, and Legacy's clean frees what has not been read for 30 s (Core/MemoryManager.js:120-127). keepLooks(memory)
// puts a clean in memory.clean's place that first reads each kept file (MemoryItem's data getter sets lastTimeUsed; exist first: get makes a slot for
// a file it lacks), then runs Legacy's own; returns the kept set (the stage adds the files it loads ahead, clears it when the hero enters the tree).
export function keepLooks(memory) {
  const kept = new Set(), clean = memory.clean;
  memory.clean = (gl, now) => { for (const file of kept) if (memory.exist(file)) memory.get(file); return clean(gl, now); };
  return kept;
}
// r4: the looks in sight of `at` loaded, decoded and packed ahead (preloadLooks; cached or not: Legacy's loader reads the SW cache too), each file put
// in `kept` (keepLooks) as it is asked for. Returns progress(): { loaded, total } bytes (rows [4] + [5]) while under way, null once all are in.
export function aheadLooks(kept, { client, ...options }) {
  const run = { loaded: 0, total: 0, done: false };
  preloadLooks({ ...options, client: { loadFile: (file, ...rest) => { kept.add(file); return client.loadFile(file, ...rest); } }, progress: (got, of) => { run.loaded = got; run.total = of; }, done: () => { run.done = true; } });
  return () => (run.done ? null : { loaded: run.loaded, total: run.total });
}
// The look at path (DB.getBodyPath) is decoded in Legacy's memory: both files loaded (exist first: MemoryManager.get makes a slot for a file it lacks).
export const lookDecoded = (memory, path) => ['.spr', '.act'].every(ext => memory.exist(path + ext) && Boolean(memory.get(path + ext)));

// each(callback): Legacy's EntityManager.forEach; hero(): Session.Entity; emit(event): the feed; release(job): free that look; hold(job, on): keep that
// look from Legacy's 30 s clean while it waits unworn (on) or not any more; keep: how many wait (TW_KEEP); rand: [0, 1). flush(): free all that wait (a new map).
export function createTwChatter({ each, hero, emit, release = () => {}, hold = () => {}, keep = TW_KEEP, rand = Math.random }) {
  const unworn = []; // looks no entity wears, least recently worn first
  const next = new Map(); // GID -> the tick its next emotion is due
  const shows = []; // end ticks of the emotions still up, oldest first
  const looks = new Set(); // TW jobs some entity in Legacy's list wore at the last check
  let last = -Infinity, checked = -Infinity;
  const within = ([a, b]) => a + rand() * (b - a);
  const one = list => list[Math.floor(rand() * list.length)];
  return {
    frame(now) {
      if (now - checked < CHATTER.check) return null;
      checked = now;
      const at = hero()?.position;
      const seen = new Set(), worn = new Set(), near = [];
      each(entity => {
        if (!isTw(entity)) return;
        seen.add(entity.GID);
        worn.add(entity.job);
        if (!next.has(entity.GID)) {
          next.set(entity.GID, now + within(CHATTER.every));
          if (entity.animation) entity.animation.tick -= Math.floor(rand() * CHATTER.phase);
        }
        if (at && entity.position && cells(entity.position, at) <= CHATTER.view) near.push(entity);
      });
      for (const gid of next.keys()) if (!seen.has(gid)) next.delete(gid);
      for (const job of looks) if (!worn.has(job)) { looks.delete(job); unworn.push(job); hold(job, true); }
      for (const job of worn) { looks.add(job); const i = unworn.indexOf(job); if (i >= 0) { unworn.splice(i, 1); hold(job, false); } }
      while (unworn.length > keep) { const job = unworn.shift(); hold(job, false); release(job); }
      while (shows.length && shows[0] <= now) shows.shift();
      if (shows.length >= CHATTER.max || now - last < CHATTER.gap) return null;
      const due = near.filter(entity => next.get(entity.GID) <= now);
      if (!due.length) return null;
      const speaker = one(due);
      const mates = near.filter(entity => entity !== speaker && cells(entity.position, speaker.position) <= CHATTER.near);
      const event = { e: 'emo', id: speaker.GID, emo: one(mates.length ? TALK : ALONE) };
      next.set(speaker.GID, now + within(CHATTER.every));
      if (mates.length) {
        const mate = one(mates);
        next.set(mate.GID, Math.min(next.get(mate.GID), now + within(CHATTER.reply)));
      }
      speaker.setAction?.(feature());
      shows.push(now + CHATTER.show);
      last = now;
      emit(event);
      return event;
    },
    flush() { for (const job of unworn.splice(0)) { hold(job, false); release(job); } },
    unworn: () => [...unworn],
  };
}

// Sight events (docs/g211/sight-contract.md) on their way into Legacy. R6 (user 12/08, the iPhone reloaded twice after fetching 107 TW sprites in a
// minute): a TW NPC's entry waits here and is let in by admit(now), called in Legacy's Renderer frame (odin-rbl-stage minimapFrame, no timer of its
// own): one at most every TW_ADMIT_GAP ms, nearest to the hero first, and at most TW_CAP in Legacy at once. So its sprite is fetched and decoded only
// once it is let in, one at a time, never as a burst of a whole group. What concerns a waiting NPC is dropped (its leaving forgets it).
// pass(event) / admit(now) -> the events to hand to Legacy, in order. R7: loaded(event) true (its look already decoded: preloadLooks) is let in at
// once, with no gap: nothing is fetched or decoded for it. r5 (中控 12/09, R7 changed): `each` of them per frame at most (21 at once were one 0.5-0.9 s
// first frame at 4x CPU, runs/r4/N-prof), so their first draws spread over frames under the arrival veil (Background settled: waiting() is false).
// r9 (r8.9 point 4): decode(event, done) given, the nearest undecoded one is not let in on the gap: its look is decoded first (the stage: preloadLooks
// at an idle moment, lookIdle), then it comes in as a decoded one; a look that did not decode (done, still not loaded) comes in on the gap as before.
export function createTwGate({ hero, cap = TW_CAP, gap = TW_ADMIT_GAP, each = TW_ADMIT_EACH, loaded = () => false, decode = null }) {
  const shown = new Set(), held = new Map(), asked = new Map(); // asked: id -> false while its look decodes, true once tried
  let lastIn = -Infinity;
  const nearest = () => {
    const at = hero()?.position;
    let best = null, far = Infinity;
    for (const event of held.values()) {
      if (loaded(event) || asked.get(event.id) === false) continue; // r5: decoded ones come in `each` a frame, not on the gap; r9: nor one decoding
      const d = at ? cells([event.x, event.y], at) : 0;
      if (d < far) { best = event; far = d; }
    }
    return best;
  };
  return {
    pass(event) {
      if (event?.e === 'in' && event.kd === 'npc' && isTw({ job: event.cls })) {
        if (shown.has(event.id)) return [event];
        held.set(event.id, event);
        return [];
      }
      if (held.has(event?.id)) {
        if (event.e === 'out') { held.delete(event.id); asked.delete(event.id); }
        return [];
      }
      if (event?.e === 'out') shown.delete(event.id);
      return [event];
    },
    admit(now) {
      const out = [...held.values()].filter(event => loaded(event)).slice(0, Math.max(0, Math.min(each, cap - shown.size)));
      for (const event of out) { held.delete(event.id); asked.delete(event.id); shown.add(event.id); }
      if (shown.size >= cap || now - lastIn < gap) return out;
      const next = nearest();
      if (!next) return out; // nobody (undecoded) waiting
      lastIn = now;
      if (decode && !asked.has(next.id)) { asked.set(next.id, false); decode(next, () => { if (asked.has(next.id)) asked.set(next.id, true); }); return out; }
      held.delete(next.id); asked.delete(next.id);
      shown.add(next.id);
      return [...out, next];
    },
    counts: () => ({ shown: shown.size, held: held.size }),
    waiting: () => shown.size < cap && [...held.values()].some(event => loaded(event)), // a decoded one is still to come in
  };
}
