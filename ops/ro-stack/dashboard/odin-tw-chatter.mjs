// G8L-211 TW NPC chatter (user 12/06 R4): the TalesWeaver NPCs (class 19000-19998, scripts/lib/odin-rbl-tw.mjs; Native TW_*) now and then show one of
// Legacy's own head emotions (emotion.spr, the attachment onEntityEmotion adds: Engine/MapEngine/Entity.js:535-546). The emotion is a local 'emo'
// sight event through the eye's feed (odin-rbl-feed ROUTES.emo -> EMOTION), never the server: rAthena's NPC emotion is clif_emotion, an area broadcast
// per NPC (script `emotion`), and 290 NPCs doing that on a timer would load the world tree. Pure picture: random, rare, at most CHATTER.max at a time,
// only near the hero, only on TW NPCs. A neighbour (within CHATTER.near) answers within CHATTER.reply, so a group takes turns.
// It also staggers the idle loop: setAction gives every entity animation.tick = now (Renderer/Entity/EntityAction.js:134) and an idle loop's frame is
// (now - tick) / delay (Renderer/Entity/EntityRender.js:805, :1031-1035), so a group that enters sight at once would loop in step.
// No timer of its own and no import: frame(now) runs in Legacy's Renderer frame (odin-rbl-stage minimapFrame).
export const TW_FIRST = 19000, TW_LAST = 19998;
export const CHATTER = Object.freeze({ max: 3, gap: 600, show: 3000, every: [8000, 25000], reply: [3000, 6000], near: 4, view: 10, phase: 30000, check: 250 });
// Emotion types (Legacy DB/Emotions.js): in a group ! ? ♪ aha ... thx heh hmm gg ok; alone ♪ ... hmm aha.
export const TALK = Object.freeze([0, 1, 2, 5, 9, 15, 18, 20, 29, 33]);
export const ALONE = Object.freeze([2, 9, 20, 5]);

export const isTw = entity => Number.isInteger(entity?.job) && entity.job >= TW_FIRST && entity.job <= TW_LAST;
const cells = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));

// each(callback): Legacy's EntityManager.forEach; hero(): Session.Entity; emit(event): the feed; rand: [0, 1).
export function createTwChatter({ each, hero, emit, rand = Math.random }) {
  const next = new Map(); // GID -> the tick its next emotion is due
  const shows = []; // end ticks of the emotions still up, oldest first
  let last = -Infinity, checked = -Infinity;
  const within = ([a, b]) => a + rand() * (b - a);
  const one = list => list[Math.floor(rand() * list.length)];
  return {
    frame(now) {
      if (now - checked < CHATTER.check) return null;
      checked = now;
      const at = hero()?.position;
      const seen = new Set(), near = [];
      each(entity => {
        if (!isTw(entity)) return;
        seen.add(entity.GID);
        if (!next.has(entity.GID)) {
          next.set(entity.GID, now + within(CHATTER.every));
          if (entity.animation) entity.animation.tick -= Math.floor(rand() * CHATTER.phase);
        }
        if (at && entity.position && cells(entity.position, at) <= CHATTER.view) near.push(entity);
      });
      for (const gid of next.keys()) if (!seen.has(gid)) next.delete(gid);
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
      shows.push(now + CHATTER.show);
      last = now;
      emit(event);
      return event;
    },
  };
}
