// G8L-211 guild emblem: the eye draws a guild's emblem the way roBrowserLegacy does. Expected values come from Legacy and rAthena, not from our code:
//   Legacy src/Engine/MapEngine/Entity.js:275-282  an entity with GUID asks requestGuildEmblem(GUID, GEmblemVer); GUID 0 asks nothing.
//   Legacy src/Engine/MapEngine/Guild.js:189-197   a version at or below the one held repaints every entity of the guild from the cache, no download.
//   Legacy src/Engine/MapEngine/Guild.js:246-266   commit: an older answer after a newer one is dropped; the callback and every entity of the guild repaint.
//   Legacy src/Engine/MapEngine/Guild.js:327-332   one request per guild and version, later callers wait on it (emblem.callback).
//   rAthena src/char/int_guild.cpp:168-179,390-393 guild.emblem_data = hex of the zlib-compressed BMP, emblem_id = the version.
// Each mutant below (in memory, module.registerHooks) breaks one of these and must turn the same checks red.
import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolveObjectURL } from 'node:buffer';
import { deflateSync } from 'node:zlib';

const GUILD = new URL('../ops/ro-stack/dashboard/odin-rbl-env/Guild.js', import.meta.url).href;
const HTTP = new URL('../ops/ro-stack/dashboard/guild-emblem-http.mjs', import.meta.url).href;
const FEED = new URL('../ops/ro-stack/dashboard/odin-rbl-feed.mjs', import.meta.url).href;
const MUTANTS = {
  'guild-no-dedupe': [GUILD, 'if (waiting) { waiting.push([callback, failed]); return; }', ''],
  'guild-no-refetch': [GUILD, 'if (version <= emblem.version)', 'if (emblem.version >= 0)'],
  'guild-zero-fetches': [GUILD, 'Number.isSafeInteger(guild_id) && guild_id > 0 &&', 'Number.isSafeInteger(guild_id) &&'],
  'guild-older-wins': [GUILD, 'if (version < emblem.version) return;', ''],
  'guild-no-repaint': [GUILD, 'for (const [done] of list) done(emblem.image, null);\n      repaint();', 'for (const [done] of list) done(emblem.image, null);'],
  'http-no-cache': [HTTP, 'entry.version >= version ||', 'false ||'],
  'http-any-version': [HTTP, 'entry.version !== version ||', ''],
  'http-no-recheck-limit': [HTTP, ' || now() - entry.at < RECHECK_MS', ''],
  'feed-no-guild': [FEED, 'Object.assign(pkt, { GUID: event.gu,', 'Object.assign(pkt, { GUID: 0,'],
  'feed-guild-zero': [FEED, 'Number.isSafeInteger(event.gu) && event.gu > 0', 'event.gu !== undefined'],
};
registerHooks({
  load(url, context, next) {
    const [base, query] = url.split('?');
    const name = new URLSearchParams(query ?? '').get('mutant');
    if (!name) return next(url, context);
    const [file, from, to] = MUTANTS[name];
    if (base !== file) return next(url, context);
    const source = readFileSync(new URL(base), 'utf8').replaceAll('\r\n', '\n');
    assert.equal(source.split(from).length, 2, `mutant ${name}: anchor must occur once`);
    return { format: 'module', source: source.replace(from, to), shortCircuit: true };
  },
});
const load = (url, mutant) => import(mutant && MUTANTS[mutant][0] === url ? `${url}?mutant=${mutant}` : url);

// --- the Guild shell (Legacy GuildEngine.requestGuildEmblem) -------------------------------------------------------------------------------
function world(Guild) {
  const fetched = [], gates = new Map(), entities = [];
  Guild.EntityManager = { forEach: fn => entities.forEach(fn) };
  // Texture.load: the blob's text stands for the decoded, magenta-free canvas.
  Guild.Texture = { load: (src, done) => resolveObjectURL(src).text().then(text => done.call({ emblem: text }, true)) };
  Guild.fetch = async url => {
    fetched.push(url);
    await gates.get(url);
    return url.includes('/404/') ? { ok: false } : { ok: true, blob: async () => new Blob([url]) };
  };
  const entity = (GUID, GEmblemVer) => {
    const e = { GUID, GEmblemVer, painted: [], setEntityGuildEmblem(image) { this.painted.push(image?.emblem); } };
    entities.push(e);
    return e;
  };
  // Entity.js:275-282: what the entry handler does for an entity
  const enter = e => new Promise((resolve, reject) => {
    if (!e.GUID) return resolve('no guild');
    Guild.requestGuildEmblem(e.GUID, e.GEmblemVer, image => { e.setEntityGuildEmblem(image); resolve(image?.emblem); }, () => resolve('failed'));
  });
  return { fetched, gates, entity, enter };
}
const url = (g, v) => `/ro/guild-emblem/${g}/${v}.bmp`;

async function guildChecks(Guild) {
  { // a flag NPC with a guild gets its emblem, drawn on it
    const w = world(Guild), flag = w.entity(101, 3);
    assert.equal(await w.enter(flag), url(101, 3));
    assert.deepEqual(w.fetched, [url(101, 3)]);
    assert.ok(flag.painted.includes(url(101, 3)), 'the flag is repainted with the emblem');
  }
  { // one guild, many entities: one download; a later one comes from the cache
    const w = world(Guild), many = [1, 2, 3, 4].map(() => w.entity(102, 1));
    const got = await Promise.all(many.slice(0, 3).map(w.enter));
    assert.deepEqual(got, [url(102, 1), url(102, 1), url(102, 1)]);
    assert.equal(await w.enter(many[3]), url(102, 1));
    assert.deepEqual(w.fetched, [url(102, 1)], 'one fetch for the guild and version');
    for (const e of many) assert.ok(e.painted.includes(url(102, 1)));
  }
  { // the version changed: download again; an older version repaints the newer from the cache
    const w = world(Guild), a = w.entity(103, 1);
    await w.enter(a);
    const b = w.entity(103, 2);
    assert.equal(await w.enter(b), url(103, 2));
    assert.deepEqual(w.fetched, [url(103, 1), url(103, 2)]);
    assert.equal(a.painted.at(-1), url(103, 2), 'every entity of the guild shows the new emblem');
    assert.equal(await w.enter(w.entity(103, 1)), url(103, 2));
    assert.equal(w.fetched.length, 2);
  }
  { // no guild: nothing asked, nothing drawn; GUID 0 at the shell is refused too
    const w = world(Guild), plain = w.entity(0, 0);
    assert.equal(await w.enter(plain), 'no guild');
    let failed = false;
    await new Promise(resolve => { Guild.requestGuildEmblem(0, 0, () => resolve(), () => { failed = true; resolve(); }); setTimeout(resolve, 50); });
    assert.equal(failed, true);
    assert.deepEqual(w.fetched, []);
    assert.deepEqual(plain.painted, []);
  }
  { // an emblem the server does not have: failure, and a later entry asks again
    const w = world(Guild);
    assert.equal(await w.enter(w.entity(404, 1)), 'failed');
    assert.equal(await w.enter(w.entity(404, 1)), 'failed');
    assert.equal(w.fetched.length, 2);
  }
  { // the older answer lands after the newer one: the newer stays (Guild.js:246-266)
    const w = world(Guild);
    let open;
    w.gates.set(url(105, 1), new Promise(resolve => { open = resolve; }));
    const old = w.enter(w.entity(105, 1));
    const fresh = w.entity(105, 2);
    assert.equal(await w.enter(fresh), url(105, 2));
    open();
    const late = await Promise.race([old, new Promise(resolve => setTimeout(() => resolve('dropped'), 50))]);
    assert.equal(late, 'dropped', 'the older answer calls nothing back (Guild.js:247-249)');
    assert.equal(fresh.painted.at(-1), url(105, 2));
    assert.equal(await w.enter(w.entity(105, 2)), url(105, 2));
  }
}

// --- the feed: Native in.gu / gev -> the entry packet's GUID / GEmblemVer ------------------------------------------------------------------
function feedChecks({ createRblFeed }) {
  const packets = [];
  const PACKET = { ZC: { NOTIFY_STANDENTRY11: 's', NOTIFY_MOVEENTRY11: 'm', NOTIFY_NEWENTRY11: 'n' } };
  const hooks = new Map([['s', p => packets.push(p)], ['m', p => packets.push(p)], ['n', p => packets.push(p)]]);
  const feed = createRblFeed({ hooks, PACKET });
  const flag = { e: 'in', id: 600, kd: 'npc', cls: 722, x: 150, y: 180, dir: 0, st: 0, spd: 200, opt: 0, lv: 0 };
  feed.feed({ ...flag, gu: 1000017, gev: 3 });
  feed.feed({ ...flag, id: 601 });
  feed.feed({ ...flag, id: 602, gu: 0, gev: 0 });
  feed.feed({ ...flag, id: 603, gu: 1000017 });
  assert.equal(packets.length, 4);
  assert.deepEqual([packets[0].GUID, packets[0].GEmblemVer], [1000017, 3]);
  assert.equal('GUID' in packets[1], false, 'no guild, no GUID');
  assert.equal('GUID' in packets[2], false, 'guild 0 is no guild');
  assert.deepEqual([packets[3].GUID, packets[3].GEmblemVer], [1000017, 0]);
}

// --- the Dashboard route: one DB read per guild and version, immutable URL -------------------------------------------------------------------
const bmp = (() => { // a 2x2 24-bit BMP, magenta pixel included
  const b = Buffer.alloc(54 + 16);
  b.write('BM', 0, 'latin1'); b.writeUInt32LE(b.length, 2); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14);
  b.writeInt32LE(2, 18); b.writeInt32LE(2, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28);
  b.set([255, 0, 255], 54);
  return b;
})();
const hexOf = buf => deflateSync(buf, { level: 9 }).toString('hex').toUpperCase();

async function httpChecks({ createGuildEmblemStatic, RECHECK_MS }) {
  const rows = new Map([[1000017, `3\t${hexOf(bmp)}`], [9, '1\tNULL'], [10, '2\tZZ'], [11, `1\t${hexOf(Buffer.from('not a bmp'))}`]]);
  const queries = [];
  let clock = 1_000_000;
  const serve = createGuildEmblemStatic({ now: () => clock, sql: async statement => {
    queries.push(statement);
    await new Promise(resolve => setImmediate(resolve));
    const id = Number(/guild_id=(\d+)/.exec(statement)[1]);
    return rows.get(id) ?? '';
  } });
  const ask = async (path, method = 'GET') => {
    const res = { status: 0, headers: null, body: undefined, writeHead(s, h) { this.status = s; this.headers = h; }, end(b) { this.body = b; } };
    const answered = await serve(path, res, { method }, { 'x-content-type-options': 'nosniff' });
    return answered === null ? null : res;
  };
  const ok = await ask('/ro/guild-emblem/1000017/3.bmp');
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body, bmp);
  assert.equal(ok.headers['content-type'], 'image/bmp');
  assert.equal(ok.headers['cache-control'], 'public, max-age=31536000, immutable');
  assert.equal(ok.headers['x-content-type-options'], 'nosniff');
  clock += RECHECK_MS; // the version held is never read again, however old the read
  const crowd = await Promise.all(Array.from({ length: 50 }, () => ask('/ro/guild-emblem/1000017/3.bmp')));
  assert.ok(crowd.every(r => r.status === 200));
  assert.equal(queries.length, 1, 'one DB read for the guild and version, whatever the viewers');
  // a version the guild does not have: 404, never cached by the browser
  const older = await ask('/ro/guild-emblem/1000017/2.bmp');
  assert.deepEqual([older.status, older.headers['cache-control']], [404, 'no-store']);
  assert.equal(queries.length, 1);
  const newer = await ask('/ro/guild-emblem/1000017/4.bmp');
  assert.equal(newer.status, 404);
  assert.equal(queries.length, 2, 'a newer version is read again (the last read is RECHECK_MS old)');
  assert.equal((await ask('/ro/guild-emblem/1000017/4.bmp')).status, 404);
  assert.equal(queries.length, 2, 'and not again within RECHECK_MS');
  rows.set(1000017, `4\t${hexOf(bmp)}`);
  clock += RECHECK_MS;
  assert.equal((await ask('/ro/guild-emblem/1000017/4.bmp')).status, 200);
  assert.equal(queries.length, 3);
  for (const id of [9, 10, 11, 12]) assert.equal((await ask(`/ro/guild-emblem/${id}/${rows.get(id)?.[0] ?? 1}.bmp`)).status, 404, `guild ${id}`);
  const before = queries.length;
  for (const path of ['/ro/guild-emblem/0/1.bmp', '/ro/guild-emblem/abc/1.bmp', '/ro/guild-emblem/1000017/3.png', '/ro/guild-emblem/1000017/',
    '/ro/guild-emblem/toString/1.bmp', '/ro/guild-emblem/__proto__/1.bmp', '/ro/guild-emblem/constructor/1.bmp', '/ro/guild-emblem/1000017/-1.bmp',
    '/ro/guild-emblem/4294967296/1.bmp', '/ro/guild-emblem/1000017/3.bmp/x', '/ro/guild-emblem/', '/ro/guild-emblem/1000017/false.bmp'])
    assert.equal((await ask(path)).status, 404, path);
  assert.equal((await ask('/ro/guild-emblem/1000017/4.bmp', 'POST')).status, 404);
  assert.equal(queries.length, before, 'a malformed path or method reads nothing');
  assert.equal(await ask('/ro/client/rbl/data/x.bmp'), null, 'another namespace is not answered');
  const head = await ask('/ro/guild-emblem/1000017/4.bmp', 'HEAD');
  assert.deepEqual([head.status, head.body, head.headers['content-length']], [200, undefined, bmp.length]);
}

test('Guild shell: flag gets its guild emblem; one fetch per guild and version; version change refetches; no guild draws nothing', async () => guildChecks((await load(GUILD)).default));
test('feed: Native in.gu / gev reach Legacy as GUID / GEmblemVer, no guild no field', async () => feedChecks(await load(FEED)));
test('Dashboard /ro/guild-emblem: BMP from guild.emblem_data, one DB read per guild and version, immutable', async () => httpChecks(await load(HTTP)));
for (const name of Object.keys(MUTANTS)) test(`mutant ${name} is caught`, async () => {
  const [file] = MUTANTS[name];
  const run = file === GUILD ? async () => guildChecks((await load(GUILD, name)).default)
    : file === FEED ? async () => feedChecks(await load(FEED, name)) : async () => httpChecks(await load(HTTP, name));
  await assert.rejects(run(), `mutant ${name} survived`);
});
