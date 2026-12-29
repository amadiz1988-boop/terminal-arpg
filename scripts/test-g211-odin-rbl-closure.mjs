// G8L-211 A1 rbl-full-closure: the tree holds every player look Native can push (scripts/data/look-universe.json) as Legacy's own path rules
// name it, and the stage hands Legacy exactly the looks the tree holds. Rule under test: a job is in scope iff the client has its body for every
// sex Native gives it; a hair is in scope iff its head is in the tree; a hat / robe / weapon / shield file is in the tree or listed absent (原廠無).
// Offline (CI has no client): the committed record is checked against Legacy's vendored path methods (scripts/lib/odin-rbl-paperdoll.mjs DB).
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { brotliCompressSync } from 'node:zlib';
import test from 'node:test';
import { chromium } from 'playwright';
import { createRblClientStatic, rblKey } from '../ops/ro-stack/dashboard/rbl-client-static.mjs';
import { RECORD_PATH, payloadOf, sha256 } from './lib/odin-rbl-assets.mjs';
import { mapEffectIds, waterfallPaths } from './lib/odin-rbl-mapfx.mjs';
import { buildEffectTables, loadEffectSource } from './lib/rbl-effect-tables.mjs';
import { collectRequests, normalize } from './lib/odin-fx-pack.mjs';
import { DB, tables } from './lib/odin-rbl-paperdoll.mjs';
import { applyLookTables, readUniverse } from './lib/odin-rbl-universe.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const repo = join(import.meta.dirname, '..');
const DASH = join(repo, 'ops/ro-stack/dashboard');
const record = JSON.parse(readFileSync(join(repo, RECORD_PATH), 'utf8'));
const { universe } = readUniverse(repo);
const SEX = { female: 0, male: 1 };
const inTree = new Set(record.files.map(file => file.key));
const sprite = path => inTree.has(rblKey(`${path}.spr`)) && inTree.has(rblKey(`${path}.act`));
const absent = kind => new Set(record.paperdoll.absent?.[kind] ?? []);
applyLookTables(tables, record.paperdoll.tables ?? {}); // what the stage installs (installLookTables) before Legacy draws

void test('scope.jobs is every universe job whose body the tree holds for each sex Native gives it; the rest are listed absent', () => {
  const scope = new Set(record.scope.jobs), bodies = absent('body');
  assert.ok(universe.jobs.length > 150, 'the whole e_job universe, not the World Tree list');
  for (const { id, sexes } of universe.jobs) {
    const held = sexes.every(sex => sprite(DB.getBodyPath(id, SEX[sex])));
    assert.equal(scope.has(id), held, `job ${id}`);
    if (!held) assert.ok(sexes.some(sex => bodies.has(rblKey(DB.getBodyPath(id, SEX[sex])))), `job ${id}: its missing body is listed`);
  }
  // The production characters of the work order: Guillotine Cross 4059 (150040), a baby, a transcendent class, an Archer.
  for (const job of [4059, 4024, 4008, 3, 0]) assert.ok(scope.has(job), `job ${job}`);
  assert.deepEqual(record.scope.bodyStyles.filter(job => !scope.has(job)), [], 'a body style is only for a job in scope');
});

void test('scope hairs: every scope job and sex has the head of each hair in scope; a hair left out is listed absent', () => {
  const heads = absent('head');
  for (const job of record.scope.jobs) {
    const hairs = record.scope.hairsByJob[job] ?? record.scope.hairs;
    const sexes = universe.jobs.find(row => row.id === job).sexes.map(sex => SEX[sex]);
    for (let hair = universe.hair.style.min; hair <= universe.hair.style.max; hair++) {
      for (const sex of sexes) {
        const path = DB.getHeadPath(hair, job, sex);
        if (hairs.includes(hair)) assert.ok(sprite(path), `job ${job} sex ${sex} hair ${hair}`);
        else if (!sprite(path)) assert.ok(heads.has(rblKey(path)), `job ${job} sex ${sex} hair ${hair} is listed absent`);
      }
    }
  }
});

void test('every hat, robe, weapon and shield value of the universe is in the tree or listed absent, after the client\'s lazyInit rows', () => {
  const hats = absent('hat');
  const views = [...new Set(['top', 'mid', 'low'].flatMap(slot => universe.head[slot].map(row => row.view)))];
  let checked = 0;
  for (const view of views) for (const sex of [0, 1]) {
    const path = DB.getHatPath(view, sex);
    if (!path) continue;
    assert.ok(sprite(path) || hats.has(rblKey(path)), `hat ${view} sex ${sex}`);
    checked++;
  }
  assert.ok(checked > 3000, `hats checked: ${checked}`);
  // The client's own rows (accname / spriterobename / iteminfo ClassNum, DBManager.js:647-666, :5921-5934) are what Legacy's tables hold, and the
  // tree holds the hats they name: the closure asked for the client's names, not the vendored static ones.
  const rows = record.paperdoll.tables;
  for (const [view, name] of Object.entries(rows.hat)) assert.equal(tables.HatTable[view], name, `HatTable ${view}`);
  for (const [view, name] of Object.entries(rows.robe)) assert.equal(tables.RobeTable[view], name, `RobeTable ${view}`);
  for (const [id, cls] of Object.entries(rows.classNum)) assert.equal(tables.ItemTable[id].ClassNum, cls, `ItemTable ${id}`);
  const named = Object.keys(rows.hat).filter(view => [0, 1].some(sex => sprite(DB.getHatPath(Number(view), sex))));
  assert.ok(named.length > 100, `hats named by the client rows in the tree: ${named.length}`);
  // The two hats the A0 scene kept for itself (#673) are client files Legacy draws.
  for (const view of [2308, 2309]) assert.ok(sprite(DB.getHatPath(view, 1)), `hat ${view}`);
  // 150040's katar (weapon 16) and an Archer's bow (11), as Legacy names them for the job (DBManager.js getWeaponPath :2494).
  assert.ok(sprite(DB.getWeaponPath(16, 4059, 1)), 'Guillotine Cross katar');
  assert.ok(sprite(DB.getWeaponPath(11, 3, 1)), 'Archer bow');
  const weapons = absent('weapon'), robes = absent('robe'), shields = absent('shield');
  for (const job of [0, 3, 4059, 4024, 4008]) for (const sex of [0, 1]) {
    for (const row of universe.robe) {
      const path = DB.getRobePath(row.view, job, sex);
      if (path) assert.ok(sprite(path) || inTree.has(rblKey(`${path}.act`)) || robes.has(rblKey(path)), `robe ${row.view} job ${job} sex ${sex}`);
    }
    for (const row of universe.weapon) for (const id of [row.view, ...row.items].filter(v => v > 0)) {
      const first = DB.getWeaponPath(id, job, sex);
      const second = DB.getWeaponPath(DB.getWeaponViewID(id), job, sex);
      const third = DB.getWeaponPath(DB.getWeaponType(id, true), job, sex);
      assert.ok([first, second, third].some(path => path && sprite(path)) || weapons.has(rblKey(first ?? second)), `weapon ${id} job ${job} sex ${sex}`);
    }
    for (const row of universe.shield) for (const id of [row.view, ...row.items].filter(v => v > 0)) {
      const first = DB.getShieldPath(id, job, sex), second = DB.getShieldPath(DB.getShieldViewID(id), job, sex);
      assert.ok([first, second].some(path => path && sprite(path)) || !first || shields.has(rblKey(first)), `shield ${id} job ${job} sex ${sex}`);
    }
  }
});

void test('the page\'s first read is scope.json: the scope, the guardians and the lazyInit rows, never the path index, under 512 KiB', () => {
  const { index, scope } = payloadOf(record);
  const parsed = JSON.parse(scope);
  assert.deepEqual(Object.keys(parsed).sort(), ['guardians', 'mapAlias', 'schema', 'scope', 'tables', 'treeSha256']);
  // R3: the client's resnametable rows for the scope's maps (DBManager.js:591-597), handed to Legacy's thread at boot (odin-rbl-stage.mjs boot).
  assert.deepEqual(parsed.mapAlias, record.world.aliases);
  assert.equal(parsed.mapAlias['prt_fild08d.rsw'], 'prt_fild08.rsw', 'a copy map reads its original');
  assert.ok(Object.keys(parsed.mapAlias).length > 1000 && Object.keys(parsed.mapAlias).every(key => /\.(rsw|gnd|gat)$/.test(key)));
  assert.deepEqual(parsed.scope, record.scope);
  assert.ok(Buffer.byteLength(scope) <= 512 * 1024, `scope.json ${Buffer.byteLength(scope)} bytes`);
  assert.ok(Buffer.byteLength(index) > 512 * 1024, 'the index is what the page must not load');
  assert.equal(parsed.files, undefined);
  for (const kind of ['hat', 'robe', 'classNum']) assert.equal(typeof parsed.tables[kind], 'object', kind);  // R4b: the page asks scope.json?v=<first 12 hex of its sha256> (app.js loadOdinRblStage), so a new tree is not served from the hour-long /ro/ cache
  const asked = [...playerPageSource().matchAll(/fetch\('\/ro\/client\/rbl\/scope\.json(\?v=[0-9a-f]*)?'\)/g)].map(m => m[1]);
  assert.deepEqual(asked, [`?v=${sha256(Buffer.from(scope)).slice(0, 12)}`], 'one read, by the content hash of this scope.json');
});

void test('the route answers a br client with obj/<sha>.bin.br (the same bytes) and any other with the .bin', async () => {
  const root = mkdtempSync(join(tmpdir(), 'g211-rbl-br-'));
  try {
    const put = (rel, bytes) => { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), bytes); };
    const spr = Buffer.from('SP-body'.repeat(50)), jpg = Buffer.from('JFIF-pic');
    const files = { 'data/a.spr': sha256(spr), 'data/b.jpg': sha256(jpg) };
    put('ro/client/rbl/index.json', JSON.stringify({ files }));
    put(`ro/client/rbl/obj/${sha256(spr)}.bin`, spr);
    put(`ro/client/rbl/obj/${sha256(spr)}.bin.br`, brotliCompressSync(spr));
    put(`ro/client/rbl/obj/${sha256(jpg)}.bin`, jpg);
    const serve = createRblClientStatic({ publicRoot: root });
    const ask = async (path, encoding) => {
      const out = {};
      out.result = await serve(path, { writeHead(status, h) { out.status = status; out.headers = h; }, end(body) { out.body = body; } },
        { method: 'GET', headers: encoding === undefined ? {} : { 'accept-encoding': encoding } }, {});
      return out;
    };
    // [path, accept-encoding, content-encoding, bytes]
    const rows = [
      ['/ro/client/rbl/data/a.spr', 'gzip, deflate, br', 'br', brotliCompressSync(spr)],
      ['/ro/client/rbl/data/a.spr', 'br;q=0', undefined, spr],
      ['/ro/client/rbl/data/a.spr', 'gzip', undefined, spr],
      ['/ro/client/rbl/data/a.spr', undefined, undefined, spr],
      ['/ro/client/rbl/data/b.jpg', 'br', undefined, jpg], // no .br for it: the .bin
    ];
    for (const [path, encoding, coded, bytes] of rows) {
      const out = await ask(path, encoding), label = [path, encoding].join(' ');
      assert.equal(out.result, true, label);
      assert.equal(out.headers['content-encoding'], coded, label);
      assert.equal(out.headers.vary, 'Accept-Encoding');
      assert.deepEqual(out.body, bytes, label);
    }
    assert.notEqual((await ask('/ro/client/rbl/data/a.spr', 'br')).headers.etag, (await ask('/ro/client/rbl/data/a.spr')).headers.etag, 'each representation its own etag');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// covers() runs in the browser (the stage imports the vendored Legacy, which touches the DOM at import).
void test('browser: covers() takes every look on a covered map, also a job, sex, hair or body style the tree lacks (R3: plan B always, Legacy skips a missing piece)', { timeout: 90000 }, async () => {
  const scope = { maps: ['moc_pryd03'], jobs: [0, 12, 4059, 4218], sexes: [0, 1], hairs: [0, 16], hairsByJob: { 4218: [1, 2] }, bodyStyles: [4059] };
  // [look tuple [job,hair,weapon,shield,bottom,top,mid,hairColor,clothColor,robe,sex,body], covered]
  const rows = [
    [[4059, 16, 16, 0, 0, 872, 0, 8, 0, 0, 1, 0], true], // 150040
    [[4059, 16, 16, 0, 0, 872, 0, 8, 0, 0, 1, 1], true], // a body style the tree holds
    [[0, 16, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1], true], // a body style it does not (R3: Legacy skips the missing body)
    [[12, 0, 1201, 1201, 0, 0, 0, 0, 0, 0, 1, 0], true], // an Assassin's two daggers (Legacy resolveEntityWeapons)
    [[0, 0, 0, 0, 2308, 2309, 2308, 0, 0, 0, 0, 0], true], // the hats #673 kept for A0
    [[4218, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], true], // a Doram hair from hairsByJob
    [[4218, 16, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], true], // a human hair a Doram does not have (R3: skipped)
    [[4008, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0], true], // a job not in scope (R3: skipped)
    [[0, 30, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0], true], // a hair not in scope (R3: skipped)
    [[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0], true], // a sex not in scope (R3: skipped)
  ];
  const PAGE = `<!doctype html><meta charset="utf-8"><script type="module">
const out = window.__out = { done: false };
try {
  const { covers } = await import('/odin-rbl-stage.mjs');
  const scope = ${JSON.stringify(scope)}, rows = ${JSON.stringify(rows)};
  out.got = rows.map(([look]) => covers(scope, { k: 'base', map: 'moc_pryd03', self: { kd: 'pc', look } }, null));
  out.otherMap = covers(scope, { k: 'base', map: 'prontera', self: { kd: 'pc', look: rows[0][0] } }, null);
} catch (error) { out.error = String(error?.stack ?? error); }
out.done = true;
</script>`;
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
    const file = resolve(DASH, `.${decodeURIComponent(url.pathname)}`);
    if (!file.startsWith(DASH) || !['.js', '.mjs'].includes(extname(file))) { res.writeHead(404); res.end(); return; }
    try { const body = readFileSync(file); res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(body); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const out = await (await page.waitForFunction(() => window.__out?.done && window.__out, null, { timeout: 60000 })).jsonValue();
    assert.equal(out.error, undefined, out.error);
    assert.deepEqual(out.got, rows.map(([, want]) => want));
    assert.equal(out.otherMap, false, 'a map the tree does not cover');
  } finally {
    await browser.close();
    await new Promise(ok => server.close(ok));
  }
});

// G8L-211 map effects (12/03): an RSW effect object whose EffectTable files are not in the tree failed to load, was replayed in the same tick and froze the page
// (pay_dun04 / iz_dun03, id 109 'bubble%d'). Legacy: Loaders/World.js:231-238 reads the objects, Renderer/Map/Effects.js:66-71 spams each by id.
const rswWith = effects => {
  const text = (value, size) => { const out = Buffer.alloc(size); out.write(value, 'latin1'); return out; };
  const long = value => { const out = Buffer.alloc(4); out.writeInt32LE(value); return out; };
  const float = value => { const out = Buffer.alloc(4); out.writeFloatLE(value); return out; };
  return Buffer.concat([Buffer.from('GRSW'), Buffer.from([1, 2]), text('', 40), text('', 40), text('', 40), long(effects.length),
    ...effects.flatMap(id => [long(4), text('fx', 80), float(0), float(0), float(0), long(id), float(0), float(0), float(0), float(0), float(0)])]);
};
void test('mapEffectIds: the ids of the RSW effect objects, per map, sorted and unique; a map the client has no RSW for adds none', () => {
  const rows = new Map([['data/a.rsw', { path: 'a' }], ['data/b.rsw', { path: 'b' }], ['data/c.rsw', { path: 'c' }], ['data/real_c.rsw', { path: 'rc' }]]);
  const files = { a: rswWith([109, 44, 109]), b: rswWith([]), c: rswWith([999]), rc: rswWith([349]) };
  const out = mapEffectIds({ maps: ['a', 'b', 'c', 'gone'], aliases: { 'c.rsw': 'real_c.rsw' }, manifest: { rows }, clientRoot: 'unused', read: row => files[row.path] });
  assert.deepEqual(out, { ids: [44, 109, 349], byMap: { a: [44, 109], c: [349] } }, 'b has no effect objects, gone has no RSW, c reads its alias');
});
void test('waterfallPaths: three textures of set 1 (set 3 for dark variants) and the spray puff, once; other rows add none', () => {
  assert.deepEqual(waterfallPaths([{ type: 'WATERFALL', variant: 'large' }, { type: 'WATERFALL', variant: 'small' }, { type: 'STR', file: 'x' }]),
    ['data/texture/effect/freeze_a_small.bmp', 'data/texture/effect/waterfall11.tga', 'data/texture/effect/waterfall12.tga', 'data/texture/effect/waterfall13.tga']);
  assert.deepEqual(waterfallPaths([{ type: 'WATERFALL', variant: 'dark-small' }]).filter(path => path.includes('waterfall')),
    ['data/texture/effect/waterfall31.tga', 'data/texture/effect/waterfall32.tga', 'data/texture/effect/waterfall33.tga']);
  assert.deepEqual(waterfallPaths([{ type: '3D' }, undefined]), []);
});
void test('the record holds the files of every effect id the maps place (bubble%d of id 109, the waterfalls, the torch)', () => {
  assert.ok(record.world.effectIds?.length, 'the record names the effect ids the maps place');
  const held = new Set(record.files.map(file => normalize(file.path)));
  const ids = record.world.effectIds.map(String), table = buildEffectTables(loadEffectSource(), [], [], ids);
  const rows = ids.filter(id => table.effects[id]).map(id => [id, table.effects[id]]);
  assert.ok(rows.length, 'some of the ids have an EffectTable row');
  for (const [id, own] of rows) {
    const { requests } = collectRequests({ ...table, effects: { [id]: own } });
    for (const path of [...requests.keys(), ...waterfallPaths(own)].filter(path => !path.endsWith('.wav'))) assert.ok(held.has(path), `effect ${id}: ${path} is in the tree`);
  }
  for (const path of ['data/texture/effect/bubble1.str', 'data/texture/effect/bubble4.str', 'data/texture/effect/waterfall11.tga', 'data/sprite/이팩트/torch_01.spr']) assert.ok(held.has(path), `${path} is in the tree`);
});

// G8L-211 (12/29): Legacy draws a monster id MonsterTable lacks as MonsterTable[1001], the Scorpion (DBManager.js:1551), and says nothing. So every
// monster a map places (read raw from the spawn index) and every one the scope lists has a name of its own after the client's jobname rows, and its
// sprite and ACT are in the tree; the rows reach the stage in a table of their own (tables.npc's monster rows are the TW monsters, twMobIds).
void test('no monster is drawn as another: each spawn and scope monster has its own MonsterTable row and its files, from the client\'s jobname rows', async () => {
  const { twMobIds } = await import(pathToFileURL(join(DASH, 'odin-tw-damage.mjs')).href);
  const { default: ShadowTable } = await import(pathToFileURL(join(DASH, 'vendor/rbl/DB/Monsters/ShadowTable.js')).href);
  const { mob = {}, shadow = {}, npc = {} } = record.paperdoll.tables, names = { ...tables.MonsterTable, ...npc, ...mob };
  const spawns = JSON.parse(readFileSync(join(repo, 'ops/ro-stack/persistent-agent/world-map-teleport-source.json'), 'utf8')).maps.flatMap(row => row.spawnIds);
  const wrong = (rows, tree) => [...new Set([...spawns, ...record.scope.mobs])].filter(id => !rows[id] || (!/\.gr2$/i.test(rows[id])
    && !['spr', 'act'].every(ext => tree.has(rblKey(`data/sprite/\xb8\xf3\xbd\xba\xc5\xcd/${rows[id]}.${ext}`)))));
  assert.deepEqual(wrong(names, inTree), []);
  assert.deepEqual(record.scope.mobsAbsent, [], 'no stand-in either');
  const { 21323: goat, ...without } = names;
  assert.equal(goat, 'ep18_grey_goat');
  assert.deepEqual(wrong(without, inTree), [21323], 'a monster without a row is caught');
  assert.deepEqual(wrong(names, new Set([...inTree].filter(key => !key.endsWith('/ep18_grey_goat.act')))), [21323], 'and one without its ACT');
  assert.ok(Object.keys(mob).length > 300 && !Object.keys(mob).some(id => twMobIds(npc).has(Number(id))), 'they are not TW monsters');
  assert.deepEqual(JSON.parse(payloadOf(record).scope).tables.mob, mob, 'scope.json hands them to the stage');
  for (const [id, size] of Object.entries(shadow)) assert.ok(id in mob && !(id in ShadowTable) && size >= 0 && size <= 5, `shadow ${id} ${size}`);
  assert.equal(shadow[21301], 2, 'the client\'s own shadow size');
});

// G8L-211 TW NPC looks (scripts/lib/odin-rbl-tw.mjs): each row of docs/project-control/odin-rbl-tw-npc.json is an NPC class Legacy's own
// getBodyPath (DBManager.js:1446-1492, after the npcidentity rows DB.init merges into MonsterTable :669-697) sends to its sprite, the tree holds
// that sprite from the TW root, scope.json hands the rows to the stage (installLookTables npc), and the generator draws them (actors.npcs).
void test('TW NPC looks: every row is an NPC id Legacy draws from data/sprite/npc/<row>, held in the tree from tw-dec2026 and handed to the stage', async () => {
  const { readTwMobs, readTwNpcs, TW_DIR } = await import('./lib/odin-rbl-tw.mjs');
  const rows = readTwNpcs(repo);
  assert.ok(Object.keys(rows).length > 0);
  const { npc = {} } = record.paperdoll.tables ?? {};
  assert.deepEqual(npc, { ...rows, ...readTwMobs(repo) }, 'scope tables carry the rows (installLookTables npc), the TW monster rows too');
  assert.equal(JSON.parse(payloadOf(record).scope).tables.npc[Object.keys(rows)[0]], Object.values(rows)[0], 'scope.json too');
  const before = Object.fromEntries(Object.keys(rows).map(id => [id, DB.getBodyPath(Number(id), 0)]));
  for (const path of Object.values(before)) assert.equal(path, 'data/sprite/npc/1_etc_01', 'without the rows Legacy draws its placeholder');
  Object.assign(tables.MonsterTable, rows);
  try {
    for (const [id, name] of Object.entries(rows)) {
      assert.ok(record.actors.npcs.includes(Number(id)), `${id} is an actor`);
      const path = DB.getBodyPath(Number(id), 0);
      assert.equal(path, `data/sprite/npc/${name}`);
      for (const ext of ['spr', 'act']) assert.equal(record.files.find(file => file.key === `${path}.${ext}`)?.source, TW_DIR, `${path}.${ext} from ${TW_DIR}`);
    }
  } finally { for (const id of Object.keys(rows)) delete tables.MonsterTable[id]; }
});

void test('TW NPC looks: readTwNpcs refuses an id outside 19000-19998 or a non tw_ name; addTwRows adds only names the other roots lack', async () => {
  const { readTwNpcs, addTwRows, TW_DIR, TW_NPC_PATH } = await import('./lib/odin-rbl-tw.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'tw-npc-'));
  try {
    mkdirSync(join(dir, 'docs/project-control'), { recursive: true });
    const spec = npc => { writeFileSync(join(dir, TW_NPC_PATH), JSON.stringify({ npc })); return () => readTwNpcs(dir); };
    assert.deepEqual(spec({ 19000: 'tw_1', 19998: 'tw_a_2' })(), { 19000: 'tw_1', 19998: 'tw_a_2' });
    for (const bad of [{ 18999: 'tw_1' }, { 19999: 'tw_1' }, { 117: 'tw_1' }, { 19000: '4_f_kafra1' }, { 19000: 'TW_1' }, { 19000: 'tw_1/../x' }, { abc: 'tw_1' }]) assert.throws(spec(bad), /bad TW NPC row/, JSON.stringify(bad));
    mkdirSync(join(dir, TW_DIR));
    writeFileSync(join(dir, TW_DIR, 'MANIFEST-TW.csv'), 'path,size,sha256\ndata/sprite/npc/tw_1.spr,10,aa\ndata/sprite/npc/1_etc_01.spr,5,bb\n');
    const kept = { path: 'x', sha256: 'cc' };
    const manifest = { sha256: 'm', count: 1, rows: new Map([['data/sprite/npc/1_etc_01.spr', kept]]) };
    assert.deepEqual(addTwRows(manifest, dir), { added: 1 });
    assert.equal(manifest.count, 3);
    assert.notEqual(manifest.sha256, 'm', 'the TW manifest is folded into the client digest');
    assert.equal(manifest.rows.get('data/sprite/npc/1_etc_01.spr'), kept, 'a name the client holds stays the client\'s');
    assert.deepEqual({ ...manifest.rows.get('data/sprite/npc/tw_1.spr'), file: null }, { path: 'data/sprite/npc/tw_1.spr', safe: null, source: TW_DIR, size: 10, sha256: 'aa', winner: true, file: null });
    assert.equal(manifest.rows.get('data/sprite/npc/tw_1.spr').file, join(dir, TW_DIR, 'data', 'sprite', 'npc', 'tw_1.spr'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// Chinese TW monster name: Han characters, kept TW name separators (庭園-鐮刀守衛, 中秋月兔(黃), 娜雅·特蕾依, G8L-211 12/18), no Latin except the TW prefix
const TW_ZH = /^(TW)?[㐀-鿿]+(?:[-·][㐀-鿿]+|\([㐀-鿿]+\))*$/u;
// G8L-211 TW monsters (12/16): each mob row is a Native mob id (db/import/mob_db_tw.yml) Legacy's getBodyPath sends to data/sprite/몬스터/<row>
// (DBManager.js:1551, cp949 bytes), held in the tree from tw-dec2026, drawn by the generator (actors.mobs) and named in the asset index.
void test('TW monsters: every mob row is a monster id Legacy draws from data/sprite/몬스터/<row>, held from tw-dec2026, named in Chinese', async () => {
  const { readTwMobs, readTwNpcs, TW_DIR } = await import('./lib/odin-rbl-tw.mjs');
  const rows = readTwMobs(repo), npcs = readTwNpcs(repo);
  const ids = Object.keys(rows).map(Number);
  // 12/17 batch 1: +16; batch 2 (R5, ids from 20021): +34; R6 batch 3 (field) + batch 4 (cave): +676 → 731 (count from the Native mob_db_tw.yml); G8L-211 tw-fill (12/18, all 522 TW species): 957; +14 heroes 22280-22293 (12/25): 971
  for (const id of [3686, 3687, 3688, 3776, 3777, 3778, 3779, 3780, 3781, 3782, 3783, 3831, 3832, 3833, 3890, 3891, 3931, 3932, 3933, 3934, 3935,
    20695, 20736, 20738, 20739, 20740, 20741, 20742, 20751, 20752, 20754, 20755, 20757, 20758, 20759, 20760, 20785, 20786, 20791, 20792, 20793, 20794, 20795,
    20829, 20832, 20878, 20879, 20881, 20882, 20883, 20884, 20885, 20886, 20887, 20888]) assert.ok(ids.includes(id), `${id} still a TW monster`);
  assert.equal(ids.length, 971);
  assert.deepEqual(ids, [...ids].sort((a, b) => a - b));
  const vendored = new Set(Object.keys(tables.MonsterTable).map(Number));
  const names = new Map(JSON.parse(readFileSync(join(repo, 'docs/ro-asset-index/monsters.json'), 'utf8')).entries.map(e => [e.mobId, e]));
  for (const [id, name] of Object.entries(rows)) {
    assert.ok(!vendored.has(Number(id)) && !(id in npcs), `${id} is a new id`);
    assert.match(names.get(Number(id))?.canonicalZhHant ?? '', TW_ZH, `${id} has a Chinese name`); // TW蠍子: same name as RO mob 1001 without the prefix (owner, 12/16)
    assert.ok(record.scope.mobs.includes(Number(id)) && !record.scope.mobsAbsent.includes(Number(id)), `${id} is drawn, not a stand-in`);
    Object.assign(tables.MonsterTable, { [id]: name });
    try {
      const path = DB.getBodyPath(Number(id), 0);
      assert.equal(path, `data/sprite/\xb8\xf3\xbd\xba\xc5\xcd/${name}`);
      for (const ext of ['spr', 'act']) assert.equal(record.files.find(file => file.key === `${path}.${ext}`)?.source, TW_DIR, `${path}.${ext} from ${TW_DIR}`);
    } finally { delete tables.MonsterTable[id]; }
  }
});

// R7: map-info (scripts/build-ro-map-info.mjs) lists every TW monster by its Chinese name and its only drop, Zeny. The amount is the Native
// generator's rule (ghost-island-rathena tools/tw-monsters/tw_monsters.json zeny: 8 + 2 × Level, Rate 10000, db/import/mob_db_tw.yml).
void test('TW monsters: map-info names each in Chinese, lists its own card (5%) at most and one Zeny row (8 + 2 × level, 100%); RO monsters list only real Zeny rows', async () => {
  const { readdirSync } = await import('node:fs');
  const { readTwMobs } = await import('./lib/odin-rbl-tw.mjs');
  const tw = new Set(Object.keys(readTwMobs(repo)).map(Number));
  const dir = join(repo, 'public/ro/data/map-info');
  const maps = new Set(); let cards = 0;
  for (const file of readdirSync(dir).filter(name => name.endsWith('.json'))) {
    for (const mob of JSON.parse(readFileSync(join(dir, file), 'utf8')).monsters) {
      for (const drop of mob.drops) assert.match(drop.name, /\p{Script=Han}/u, `${file} ${mob.id} item ${drop.itemId}: a Chinese name, not an English fallback`);
      // R8 (D31, owner 12/17): RO monsters list the Zeny rows the server really drops (G8L-105); checked row by row in the next test.
      if (!tw.has(mob.id)) { assert.ok(mob.zeny === undefined || mob.zeny.length > 0, `${file} RO ${mob.id}`); continue; }
      maps.add(file);
      assert.match(mob.name, TW_ZH, `${file} ${mob.id}`);
      const card = mob.drops[0]; assert.ok(mob.drops.length <= 1 && (!card || (card.itemId > 61000 && card.itemId < 61400 && card.ratePerTenThousand === 500 && card.name.includes('卡片'))), `${file} ${mob.id} ${card?.name}`); cards += card ? 1 : 0;
      assert.deepEqual(mob.zeny, [{ amount: 8 + 2 * mob.level, ratePerTenThousand: 10000 }], `${file} ${mob.id}`);
    }
  }
  // 274 pages on 12/25 + the six dungeons opened 12/30 (5b8e5584d); some maps with TW monsters (ba_*, sp_rudus*, verus01/02, treasure_n1/2 …) have no map-info page
  assert.equal(maps.size, 280, 'every map-info page of a map with TW monsters'); assert.equal(cards, 1082, 'rows with a card (12/25)');
});

// R8 (owner 12/17, Linear G8L-105): map-info shows what the server really drops. For every monster on every page, drops and zeny equal the
// Native mob_db Drops list (db/re/mob_db.yml, then db/import/mob_db.yml and its imports, a later Id replacing an earlier one): the item rows
// in order with their Rate, and the Zeny rows with amount and Rate (same count, same order). MvpDrops are the MVP prize, not listed here.
// Native tree: NATIVE_REPO (CI: docs/g211/native-contract/manifest.json nativeSha) or RO_RATHENA_ROOT.
void test('map-info drops and Zeny rows equal Native mob_db Drops, monster by monster', async () => {
  const { readdirSync, existsSync } = await import('node:fs');
  const native = process.env.NATIVE_REPO ?? process.env.RO_RATHENA_ROOT;
  assert.ok(native && existsSync(join(native, 'db/re/mob_db.yml')), 'NATIVE_REPO or RO_RATHENA_ROOT names a Native tree');
  const files = ['db/re/mob_db.yml', 'db/import/mob_db.yml'];
  const footer = readFileSync(join(native, 'db/import/mob_db.yml'), 'utf8').split(/^Footer:/m)[1] ?? '';
  for (const m of footer.matchAll(/^ {2}- Path: (\S+)/gm)) files.push(m[1]);
  const db = new Map();
  for (const rel of files) {
    let rows = null, list = null, row = null;
    for (const line of readFileSync(join(native, rel), 'utf8').split(/\r?\n/)) {
      let m = line.match(/^ {2}- Id: (\d+)/);
      if (m) { rows = { items: [], zeny: [] }; db.set(Number(m[1]), rows); list = row = null; continue; }
      m = line.match(/^ {4}(\w+):/);
      if (m) { list = m[1]; row = null; continue; }
      if (list !== 'Drops' || !rows) continue;
      m = line.match(/^ {6}- (Item|Zeny): *(\S+)/);
      if (m) { row = m[1] === 'Item' ? { aegisName: m[2] } : { amount: Number(m[2]) }; rows[m[1] === 'Item' ? 'items' : 'zeny'].push(row); continue; }
      m = line.match(/^ {8}Rate: *(\d+)/);
      if (m && row) row.ratePerTenThousand = Number(m[1]);
    }
  }
  let monsters = 0, zenyRows = 0;
  for (const file of readdirSync(join(repo, 'public/ro/data/map-info')).filter(name => name.endsWith('.json'))) {
    for (const mob of JSON.parse(readFileSync(join(repo, 'public/ro/data/map-info', file), 'utf8')).monsters) {
      const want = db.get(mob.id);
      assert.ok(want, `${file} ${mob.id} is in mob_db`);
      assert.deepEqual(mob.drops.map(d => ({ aegisName: d.aegisName, ratePerTenThousand: d.ratePerTenThousand })), want.items, `${file} ${mob.id} items`);
      assert.deepEqual(mob.zeny ?? [], want.zeny, `${file} ${mob.id} Zeny rows`);
      monsters++; zenyRows += want.zeny.length;
    }
  }
  assert.ok(monsters > 2500 && zenyRows > 9000, `read ${monsters} monsters, ${zenyRows} Zeny rows`);
});

// R8 C (owner 12/17: 天翼之鍊的怪物好像沒有圖片): every monster a map-info page lists resolves (ops/ro-stack/ro-asset-resolver.mjs, the
// same lookup /api/ro-assets feeds app.js) to a Chinese name and a portrait, and the portrait is a shipped file: one of the 127 private
// package files (docs/project-control/web-runtime-assets-manifest-v1.2.0.json) or one the R8 record lists (scripts/build-ro-monster-thumbnails.mjs),
// with the same SHA-256. Only the record's `missing` monsters (no 2D sprite: 3D .gr2 models) have none; nothing stands in for them.
void test('map-info monsters: each resolves to a Chinese name and a shipped portrait; only 2D-less monsters lack one', async () => {
  const { readdirSync } = await import('node:fs');
  const { resolveMonsterAsset } = await import('../ops/ro-stack/ro-asset-resolver.mjs');
  const thumbs = JSON.parse(readFileSync(join(repo, 'docs/project-control/g211-monster-thumbs-v1-private-assets.json'), 'utf8'));
  const shipped = new Map(thumbs.files.map(f => [`${thumbs.publicRoot}${f.path}`, f.sha256]));
  const owner = new Map(thumbs.files.flatMap(f => f.mobIds.map(id => [id, `${thumbs.publicRoot}${f.path}`])));
  for (const [id, path] of Object.entries(thumbs.sharedWithExisting)) owner.set(Number(id), path);
  const recordPaths = new Set(thumbs.files.map(f => `${thumbs.publicRoot}${f.path}`));
  for (const a of JSON.parse(readFileSync(join(repo, 'docs/project-control/web-runtime-assets-manifest-v1.2.0.json'), 'utf8')).assets)
    if (/^public\/ro\/client\/monsters\/[^/]+\.webp$/.test(a.relative_path)) shipped.set(a.relative_path.slice('public'.length), a.sha256);
  const missing = new Map(thumbs.missing.map(m => [m.mobId, m.reason]));
  assert.deepEqual([...new Set(missing.values())], ['3d-model-gr2'], 'the only reason a monster has no portrait');
  const seen = new Set();
  for (const file of readdirSync(join(repo, 'public/ro/data/map-info')).filter(name => name.endsWith('.json'))) {
    for (const mob of JSON.parse(readFileSync(join(repo, 'public/ro/data/map-info', file), 'utf8')).monsters) {
      assert.doesNotMatch(mob.name, /^怪物 #\d+$/, `${file} ${mob.id} name`);
      if (seen.has(mob.id)) continue;
      seen.add(mob.id);
      const hit = resolveMonsterAsset({ mobId: mob.id, name: mob.name });
      assert.equal(hit.mobId, mob.id, `${mob.id} resolves to its own entry`);
      assert.match(hit.name ?? '', /\p{Script=Han}/u, `${mob.id} resolver name`);
      if (missing.has(mob.id)) { assert.equal(hit.asset?.webPath, undefined, `${mob.id} has no portrait`); continue; }
      const path = hit.asset?.webPath;
      assert.ok(shipped.has(path), `${mob.id} portrait ${path} is a shipped file`);
      assert.equal(hit.thumbnail.webSha256, shipped.get(path), `${mob.id} portrait hash`);
      // its own look: the record names this monster for that file; a monster the record does not name keeps one of the 127 originals
      if (owner.has(mob.id)) assert.equal(path, owner.get(mob.id), `${mob.id} portrait is its own look`);
      else assert.ok(!recordPaths.has(path), `${mob.id} borrows ${path}`);
    }
  }
  assert.equal(seen.size, 1773, 'monster species on map-info pages'); // 12/30: six more dungeons open (5b8e5584d) = 60 more kinds
  assert.equal(thumbs.fileCount, thumbs.files.length);
  assert.equal(new Set(thumbs.files.map(f => f.path)).size, thumbs.files.length, 'one file per look');
});

void test('TW monsters: the 11 TalesWeaver hit sounds their ACTs play are in the record, from the TW tree (odin-tw-mob-sound.mjs readies them)', async () => {
  const { TW_HIT_WAVS } = await import('../ops/ro-stack/dashboard/odin-tw-mob-sound.mjs');
  const { TW_DIR } = await import('./lib/odin-rbl-tw.mjs');
  for (const name of TW_HIT_WAVS) assert.equal(record.files.find(file => file.key === `data/wav/${name}`)?.source, TW_DIR, `data/wav/${name} from ${TW_DIR}`);
  assert.deepEqual(record.files.filter(file => /^data\/wav\/tw_/.test(file.key)).map(file => file.key).sort(), TW_HIT_WAVS.map(name => `data/wav/${name}`).sort(), 'no other tw_ wav');
});

void test('TW monsters: readTwMobs refuses an id outside 1001-3999 / 20021-20833 / 20852-22300 or a non tw_ name; addTwRows keys 몬스터 by its cp949 bytes', async () => {
  const { readTwMobs, addTwRows, TW_DIR, TW_NPC_PATH } = await import('./lib/odin-rbl-tw.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'tw-mob-'));
  try {
    mkdirSync(join(dir, 'docs/project-control'), { recursive: true });
    const spec = mob => { writeFileSync(join(dir, TW_NPC_PATH), JSON.stringify({ npc: {}, mob })); return () => readTwMobs(dir); };
    assert.deepEqual(spec({ 1001: 'tw_a', 3999: 'tw_b_2' })(), { 1001: 'tw_a', 3999: 'tw_b_2' });
    assert.deepEqual(spec({ 20021: 'tw_a', 20833: 'tw_b', 20852: 'tw_c', 22300: 'tw_d' })(), { 20021: 'tw_a', 20833: 'tw_b', 20852: 'tw_c', 22300: 'tw_d' }); // R5 (12/17): batch 2 on
    for (const bad of [{ 1000: 'tw_a' }, { 4000: 'tw_a' }, { 19000: 'tw_a' }, { 20020: 'tw_a' }, { 20834: 'tw_a' }, { 20851: 'tw_a' }, { 22301: 'tw_a' }, { 3931: 'poring' }, { 3931: 'TW_A' }, { 3931: 'tw_a/../x' }]) assert.throws(spec(bad), /bad TW mob row/, JSON.stringify(bad));
    mkdirSync(join(dir, TW_DIR));
    writeFileSync(join(dir, TW_DIR, 'MANIFEST-TW.csv'), 'path,size,sha256\ndata/sprite/몬스터/tw_a.spr,10,aa\n');
    const manifest = { sha256: 'm', count: 0, rows: new Map() };
    assert.deepEqual(addTwRows(manifest, dir), { added: 1 });
    assert.equal(manifest.rows.get('data/sprite/\xb8\xf3\xbd\xba\xc5\xcd/tw_a.spr')?.path, 'data/sprite/몬스터/tw_a.spr', 'the key is the name Legacy asks for');
    assert.equal(manifest.rows.get('data/sprite/\xb8\xf3\xbd\xba\xc5\xcd/tw_a.spr').file, join(dir, TW_DIR, 'data', 'sprite', '몬스터', 'tw_a.spr'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
