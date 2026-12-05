// G8L-211 guild emblem: GET /ro/guild-emblem/<guild_id>/<version>.bmp, the emblem the eye's Guild shell asks for (odin-rbl-env/Guild.js).
// Legacy downloads an emblem from rAthena's web server (Guild.js:200-232 POST /emblem/download; rAthena src/web/emblem_controller.cpp reads the
// stored emblem and answers its bytes). rAthena keeps it in guild.emblem_data as the hex of the client's zlib-compressed BMP (char/int_guild.cpp
// :168-179, read back :390-393; emblem_id is the version, +1 per change :1812). The map server unpacks the same bytes for ZC_GUILD_EMBLEM_IMG and
// Legacy inflates them (Guild.js:767-790 onGuildEmblem): here the Dashboard inflates them once and answers the BMP.
// The version is in the URL, so one URL is one content forever (immutable); the Dashboard reads the DB once per guild and version (one read in
// flight per guild) and keeps the answer, a guild's newer version asked for is read again at most once per RECHECK_MS. Server only (dashboard.mjs).
import { inflateSync } from 'node:zlib';

const PATH = /^\/ro\/guild-emblem\/([1-9]\d{0,9})\/(\d{1,10})\.bmp$/;
const EMBLEM_MAX = 65536; // a 24x24 BMP is ~1.8 KiB; mmo_guild.emblem_data holds 2 KiB compressed
export const RECHECK_MS = 10_000;
const LIMIT = 4096; // guilds remembered

export function createGuildEmblemStatic({ sql, now = Date.now }) {
  const guilds = new Map(); // guild id -> { version, bmp: Buffer|null, at, reading: Promise|null }
  async function read(id) {
    const row = String(await sql(`SELECT emblem_id,emblem_data FROM guild WHERE guild_id=${id} LIMIT 1;`, 'guild_emblem')).split('\t');
    if (row.length !== 2 || !/^\d+$/.test(row[0])) return { version: -1, bmp: null };
    let bmp = null;
    try { bmp = /^(?:[0-9a-fA-F]{2})+$/.test(row[1]) ? inflateSync(Buffer.from(row[1], 'hex'), { maxOutputLength: EMBLEM_MAX }) : null; } catch {}
    return { version: Number(row[0]), bmp: bmp?.subarray(0, 2).toString('latin1') === 'BM' ? bmp : null };
  }
  async function lookup(id, version) {
    let entry = guilds.get(id);
    if (entry?.reading) await entry.reading;
    entry = guilds.get(id);
    if (entry && (entry.version >= version || now() - entry.at < RECHECK_MS)) return entry;
    const reading = read(id).then(found => {
      if (guilds.size >= LIMIT && !guilds.has(id)) guilds.delete(guilds.keys().next().value);
      guilds.set(id, { ...found, at: now(), reading: null });
    }, () => { if (guilds.get(id)?.reading === reading) guilds.delete(id); });
    guilds.set(id, { ...(entry ?? { version: -1, bmp: null, at: 0 }), reading });
    await reading;
    return guilds.get(id);
  }
  // null: not this namespace; true: answered (the emblem, or 404 for a guild / version that has none).
  return async function serveGuildEmblem(pathname, response, request, securityHeaders) {
    if (!pathname.startsWith('/ro/guild-emblem/')) return null;
    const match = PATH.exec(pathname);
    const id = match && Number(match[1]), version = match && Number(match[2]);
    const entry = match && ['GET', 'HEAD'].includes(request.method) && id <= 0xffffffff ? await lookup(id, version).catch(() => null) : null;
    if (!entry || entry.version !== version || !entry.bmp) {
      response.writeHead(404, { ...securityHeaders, 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
      response.end();
      return true;
    }
    response.writeHead(200, { ...securityHeaders, 'content-type': 'image/bmp', 'content-length': entry.bmp.length,
      'cache-control': 'public, max-age=31536000, immutable' });
    response.end(request.method === 'HEAD' ? undefined : entry.bmp);
    return true;
  };
}
