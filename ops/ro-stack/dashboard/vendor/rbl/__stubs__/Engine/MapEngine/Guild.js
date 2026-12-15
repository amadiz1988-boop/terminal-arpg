// G8L-211 guild emblem: hand shell for Engine/MapEngine/Guild.js, its requestGuildEmblem (roBrowserLegacy src/Engine/MapEngine/Guild.js:171-333).
// Legacy (PACKETVER >= 20170315) downloads the emblem from rAthena's web server (POST /emblem/download, a blob), takes its magenta out (Texture.load)
// and repaints every entity of the guild (setEntityGuildEmblem: the flag's cloth in GR2ModelRenderer, the name plate, the siege emblem). Here the
// Dashboard answers GET /ro/guild-emblem/<guild>/<version>.bmp (guild-emblem-http.mjs: one DB read per guild and version, an immutable URL).
// As Legacy: a version at or below the one held repaints from the cache (:189-197); an older answer landing after a newer one is dropped (:246-266).
// One download per guild and version: a caller that asks while it loads waits on the same answer (Legacy's packet path, :327-332 emblem.callback).
// Legacy commits an <img> made from the canvas (toDataURL); the canvas itself is committed here (every drawImage consumer takes it).
// Every other GuildEngine method stays a no-op (the eye has no guild window). EntityManager and Texture are set by odin-rbl-stage.mjs.
import { stub } from '../../_stub.js';
const rest = stub('Engine/MapEngine/Guild.js');
const emblems = new Map(); // guild id -> { version, image, waiting: Map<version, [callback, onFailure][]> }
const own = {
  EntityManager: null, Texture: null,
  fetch: url => globalThis.fetch(url),
  url: (guild, version) => `/ro/guild-emblem/${guild}/${version}.bmp`,
  requestGuildEmblem(guild_id, version, callback, onFailure) {
    const failed = onFailure || function () {};
    if (!(Number.isSafeInteger(guild_id) && guild_id > 0 && Number.isSafeInteger(version) && version >= 0)) { failed(); return; }
    let emblem = emblems.get(guild_id);
    if (!emblem) emblems.set(guild_id, (emblem = { version: -1, image: null, waiting: new Map() }));
    const repaint = () => own.EntityManager?.forEach(entity => { if (entity.GUID === guild_id) entity.setEntityGuildEmblem(emblem.image, null); });
    if (version <= emblem.version) { repaint(); callback(emblem.image, null); return; }
    const waiting = emblem.waiting.get(version);
    if (waiting) { waiting.push([callback, failed]); return; }
    const list = [[callback, failed]];
    emblem.waiting.set(version, list);
    const give = image => {
      emblem.waiting.delete(version);
      if (!image) { for (const [, fail] of list) fail(); return; }
      if (version < emblem.version) return;
      if (version > emblem.version) Object.assign(emblem, { version, image });
      for (const [done] of list) done(emblem.image, null);
      repaint();
    };
    Promise.resolve().then(() => own.fetch(own.url(guild_id, version))).then(r => (r.ok ? r.blob() : null)).catch(() => null).then(blob => { // oxlint-disable-line typescript/no-floating-promises -- the chain ends in its own catch/then; nothing awaits it
      if (!blob) return give(null);
      own.Texture.load(URL.createObjectURL(blob), function (ok) { give(ok ? this : null); }); // Texture.load revokes the blob URL
    });
  },
};
const Guild = new Proxy(own, { get: (o, k) => (k in o ? o[k] : rest[k]), set: (o, k, v) => { o[k] = v; return true; } });
export default Guild;
