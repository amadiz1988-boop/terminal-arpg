// G8L-211 plan B (B2 + the first B3 map): the raw client tree Legacy reads and Legacy's screen as the eye's one scene.
// Rule: Legacy asks for client files by its own names under /ro/client/rbl/ and gets exactly the recorded bytes, nothing else; where the tree
// covers the base Legacy's screen is the only picture (the eye's own ground, scene, FX, numbers and sounds stand aside), and closing the eye
// stops and frees it (Engine/MapEngine.js:864-866, :169). CI has no client files: the record is checked offline, the stage in a browser
// without them; the drawing itself is checked locally with the client (scripts/trace-odin-rbl-assets.mjs, REPORT).
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, utimesSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { chromium } from 'playwright';
import { createRblClientStatic, rblKey, rblKeyOfPath } from '../ops/ro-stack/dashboard/rbl-client-static.mjs';
import { collectSounds } from './lib/odin-rbl-sounds.mjs';
import { actBytes as sampleAct, sampleSprite } from './lib/odin-fx-k6a-files.mjs';
import { SPAWNS_PATH, bodyPath, jobHitSounds, mapNames, modelNames, weaponHitSounds, worldScope } from './lib/odin-rbl-closure.mjs';
import { RECORD_PATH, SCOPE, SELECTION_PATH, buildRecord, payloadOf, readClientManifest, sha256, shaOf, treeDigest, verifyRecord } from './lib/odin-rbl-assets.mjs';
import { loadOwners } from './lib/private-asset-owners.mjs';
import { runtimeFiles } from './lib/web-manifest-runtime.mjs';

const repo = join(import.meta.dirname, '..');
const DASH = join(repo, 'ops/ro-stack/dashboard');
const readJson = path => JSON.parse(readFileSync(join(repo, path), 'utf8'));
// Legacy's own URL for a name (vendor/rbl/Core/FileManager.js:248-256): each segment encodeURIComponent'd under remoteClient.
const legacyUrl = name => `/ro/client/rbl/${name.replace(/\\/g, '/').replace(/[^/]+/g, encodeURIComponent)}`;
const BODY = 'data/sprite/\xc0\xce\xb0\xa3\xc1\xb7/\xb8\xf6\xc5\xeb/\xb3\xb2/\xc3\xca\xba\xb8\xc0\xda_\xb3\xb2.spr'; // 인간족/몸통/남/초보자_남.spr
const put = (root, rel, bytes) => { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), bytes); };

void test('the committed record is what the selection and the world scope name, whole, models only as the covered maps own, and its own tree digest', () => {
  const record = readJson(RECORD_PATH), selection = readJson(SELECTION_PATH);
  assert.deepEqual(verifyRecord(record), []);
  assert.deepEqual(selection.scope, JSON.parse(JSON.stringify(SCOPE)), 'the selection was traced for the scope the code declares');
  assert.equal(record.selectionSha256, sha256(Buffer.from(JSON.stringify(selection))));
  // 11/29 all maps (work order G8L-211 odin-rbl-allmaps): the tree's scope is every map a player can go to, its spawns and every job, from the
  // repo's own data (not a hand list); what the stage draws (index.scope) is the maps the client gives whole.
  const world = worldScope(repo);
  assert.deepEqual(record.world.maps, world.maps);
  assert.deepEqual([...record.world.covered, ...Object.keys(record.world.uncovered)].sort((a, b) => (a < b ? -1 : 1)), world.maps, 'every map is covered or says why not');
  for (const map of ['prt_fild08', 'prontera', 'geffen', 'payon', 'morocc', 'izlude', 'pay_fild01', 'gef_dun00']) assert.ok(record.world.covered.includes(map), map);
  // R3: every map Native can go to (maps_athena.conf, the inventory's configuredForLoad) from the Taiwan client and, where it lacks a file, the Korean
  // one (resnametable copies read their original: dic_dun03 is covered now). What neither client gives whole shows 地圖準備中: the rest lack a ground (.gnd) or a texture / video the map names.
  assert.deepEqual(Object.keys(record.world.uncovered).sort(), ['1@ch1b', '1@exhn', 'ch1_dw', 'ch1_que01', 'ch1_vrgef1', 'ch1_vrgef2', 'iz_in_a', 'iz_in_b', 'iz_in_c',
    'iz_in_d', 'moc_para01', 'rag_fes', 'sch_lab', 'vr_cas', 'vr_clo1', 'vr_clo2', 'vr_gen', 'vr_po', 'vr_pop1', 'vr_pop2', 'vr_pop3']);
  assert.ok(record.world.covered.includes('dic_dun03') && record.world.covered.length > 1200, `covered ${record.world.covered.length}`);
  // R3: the mobs are each covered map's spawns and every monster of the look universe; a mob whose sprite or ACT the clients lack is listed for
  // the stage's stand-in (EntityView.js:43-45, odin-rbl-stage.mjs standInMobs).
  const spawned = [...new Set(record.world.covered.flatMap(map => world.spawns.get(map) ?? []))];
  const mobs = record.scope.mobs;
  for (const id of spawned) assert.ok(mobs.includes(id), `spawn ${id} is in the scope`);
  assert.ok(mobs.length > spawned.length && mobs.every((id, i) => i === 0 || mobs[i - 1] < id), 'the universe adds monsters, sorted');
  const lacks = new Set(record.actors.absent);
  assert.deepEqual(record.scope.mobsAbsent, mobs.filter(id => ['spr', 'act'].some(ext => lacks.has(rblKey(`${bodyPath(id, 0)}.${ext}`)))));
  assert.deepEqual(record.scope, { ...selection.scope, maps: record.world.covered, ...Object.fromEntries(['jobs', 'hairs', 'hairsByJob', 'bodyStyles', 'mobs', 'mobsAbsent'].map(key => [key, record.scope[key]])) }); // A1: the look scope is the universe closure (test-g211-odin-rbl-closure.mjs)
  assert.deepEqual([record.actors.jobs, record.actors.mobs], [world.jobs, mobs]);
  // 11/29 plants and bosses: Legacy asks MonsterTable[id] for every mob a map spawns (Entity.set -> DB.getBodyPath), so each spawn id of each covered map
  // (read raw from the rAthena spawn index, not through worldScope; the farm list `monsters` leaves plants, bosses and level 0 out) has its sprite and ACT
  // in the tree, or the record lists it as absent from the client. G8L-211 H2: a .gr2 body is its model and banks (odin-rbl-closure modelNames), not a sprite.
  const inTree = new Set(record.files.map(file => file.key)), clientLacks = new Set(record.actors.absent);
  const spawnRows = new Map(readJson(SPAWNS_PATH).maps.map(row => [row.map, row]));
  let checked = 0;
  for (const map of record.world.covered) {
    const row = spawnRows.get(map);
    if (!row) continue;
    for (const monster of row.monsters) assert.ok(row.spawnIds.includes(monster.id), `${map}: farm monster ${monster.id} is a spawn id`);
    for (const id of row.spawnIds) for (const key of /\.gr2$/.test(bodyPath(id, 0)) ? modelNames(bodyPath(id, 0)) : ['spr', 'act'].map(ext => rblKey(`${bodyPath(id, 0)}.${ext}`))) {
      assert.ok(inTree.has(key) || clientLacks.has(key), `${map}: spawn ${id} ${key} is in the tree or listed absent from the client`);
      checked++;
    }
  }
  assert.ok(checked > 1000, 'every covered map spawn was checked');
  for (const [map, id] of [['prt_fild06', 1080], ['prt_maze01', 1078], ['prt_maze01', 1079], ['prt_maze01', 1081], ['gef_fild07', 1083]]) assert.ok(spawnRows.get(map).spawnIds.includes(id), `${map} spawns ${id} (plant)`);
  for (const plant of ['green_plant', 'red_plant', 'yellow_plant', 'blue_plant']) for (const ext of ['spr', 'act']) assert.ok(inTree.has(`data/sprite/¸ó½ºÅÍ/${plant}.${ext}`), `${plant}.${ext}`);
  assert.deepEqual(record.files.map(file => file.key), [...new Set([...selection.requested, ...record.world.fromClosure, ...record.actors.fromTables, ...record.skills.fromTables, ...record.paperdoll.fromTables, ...record.hatEffects.fromTables, ...record.music.fromTables, ...record.sounds.fromTables])].sort((a, b) => (a < b ? -1 : 1)),
    'each traced name, map dependency, actor and skill asset, and actor/map sound, once');
  const skillKeys = new Set(record.skills.fromTables);
  for (const path of ['data/texture/effect/thunderstorm.str', 'data/texture/effect/thunder_center.bmp',
    'data/sprite/npc/skel_archer_arrow.act', 'data/sprite/npc/skel_archer_arrow.spr', 'data/sprite/npc/drosera_bullet.spr',
    'data/texture/effect/ring_yellow.tga', 'data/texture/effect/lockon128.tga', 'data/texture/effect/magic_target.tga']) {
    assert.ok(skillKeys.has(path), path);
  }
  for (let frame = 1; frame <= 6; frame++) assert.ok(skillKeys.has(`data/texture/effect/\xba\xd2\xc8\xad\xbb\xec${frame}.tga`), `Fire Bolt frame ${frame}`);
  assert.deepEqual(record.skills.absent, [], 'all native effect references found in the client');
  assert.equal(record.files.find(file => file.key === 'data/sprite/npc/drosera_bullet.spr')?.path,
    'data\\sprite\\몬스터\\drosera_bullet.spr', 'the Legacy projectile name resolves to the original monster sprite');
  assert.ok(record.sounds.fromTables.every(key => /^data\/wav\/[^/]+\.wav$/.test(key) && !selection.requested.includes(key)), 'table sounds are wavs the trace did not already have');
  const why = Object.values(record.world.uncovered).join(' | '); // R3: the clients lack only what an uncovered map names (why it is uncovered)
  assert.ok(record.world.absent.length > 0 && record.world.absent.every(key => why.includes(key.replace(/^data\//, '')) || why.includes(key)), `absent ${record.world.absent.join(', ')}`);
  assert.ok(record.world.fromClosure.some(key => key.startsWith('data/model/')) && record.world.fromClosure.some(key => key.startsWith('data/texture/')));
  assert.ok(record.world.fromClosure.every(key => /^data\/[a-z0-9_@-]+\.(rsw|gnd|gat)$|^data\/(model|texture)\//.test(key)));
  // G8L-211 H2: + the 3D monsters' Granny models and their action banks (odin-rbl-closure modelNames)
  assert.ok(record.actors.fromTables.every(key => /^data\/sprite\/.+\.(spr|act)$|^data\/wav\/[^/]+\.wav$|^data\/model\/3dmob(_bone)?\/[^/]+\.gr2$/.test(key)));
  assert.ok(record.paperdoll.fromTables.length && record.paperdoll.fromTables.every(key => /^data\/(sprite|palette)\/.+\.(spr|act|pal)$/.test(key)), 'player paperdoll files: sprites and palettes');
  // The bodies the client lacks are the sexes a job does not have (rAthena: Bard is male only, Dancer female only)
  // G8L-211 H2 (was: the 3D guardians, treasurebox_2 and the guild flag 722 as absent .gr2.spr/.act): a .gr2 body now names its Granny model and
  // action banks (odin-rbl-closure modelNames, Legacy EntityView.js:357-384), all in the client, so none is absent.
  // G8L-211 H4: one NPC ACT (npc/4_baphomet.act) names a wav 'a' no client holds (a 404 in the original too). H3: item sprites (아이템/) by rule in test-g211-odin-sight-item.mjs. M1: pets 1963 (MonsterTable 새해인형) and 2200 J_TAINI (pet_db) have no body in the Taiwan client either (a 404 in the original too).
  assert.deepEqual(record.actors.absent.filter(key => !key.startsWith('data/sprite/\xbe\xc6\xc0\xcc\xc5\xdb/')), [`${bodyPath(19, 0)}.act`, `${bodyPath(19, 0)}.spr`, `${bodyPath(20, 1)}.act`, `${bodyPath(20, 1)}.spr`, ...[1963, 2200].flatMap(id => [`${bodyPath(id, 0)}.act`, `${bodyPath(id, 0)}.spr`])].map(rblKey).sort((a, b) => (a < b ? -1 : 1)));
  assert.deepEqual(record.sounds.absent, ['data/wav/a'], 'every wav the tables name is in the client, but the one an original ACT misnames');
  assert.equal(record.fileCount, record.files.length);
  // What the scope needs is in it: the maps, the Novice and a Swordman of either sex, a spawn's sprite, the damage skin, a hit sound.
  const keys = new Set(record.files.map(file => file.key));
  for (const key of ['data/prt_fild08.rsw', 'data/prt_fild08.gnd', 'data/prt_fild08.gat', 'data/pay_fild01.gnd', rblKey(BODY), 'data/sprite/\xb8\xf3\xbd\xba\xc5\xcd/poring.spr',
    rblKey(`${bodyPath(1, 0)}.spr`), rblKey(`${bodyPath(1, 1)}.act`), 'data/wav/player_metal.wav',
    'data/sprite/\xc0\xcc\xc6\xd1\xc6\xae/\xbc\xfd\xc0\xda.spr', 'data/wav/_hit_fist1.wav',
    'data/wav/se_prtbird_05.wav', 'data/wav/poring_move.wav']) assert.ok(keys.has(key), key);
  for (const wav of weaponHitSounds()) assert.ok(keys.has(rblKey(`data/wav/${wav}`)), wav); // Legacy WeaponHitSoundTable (G8L-211 _hit_sword.wav 404)
});

// Our bodyPath is Legacy's DB.getBodyPath and our hit sounds its getJobHitSound, for every job and monster of the scope (LESSONS 11/07: a rule
// taken from Legacy is checked against Legacy's own function). DBManager has import-time DOM work, so it runs in the browser.
void test('browser: the scope\'s sprite and hit sound names are Legacy\'s own DB.getBodyPath and getJobHitSound', { timeout: 90000 }, async () => {
  const record = readJson(RECORD_PATH);
  const ours = { bodies: [], hits: [] };
  for (const mob of record.actors.mobs) ours.bodies.push([mob, 0, bodyPath(mob, 0)]);
  for (const job of record.actors.jobs) for (const sex of [0, 1]) ours.bodies.push([job, sex, bodyPath(job, sex)]);
  for (const job of record.actors.jobs) ours.hits.push([job, jobHitSounds(job)]);
  const PAGE = `<!doctype html><meta charset="utf-8"><script type="module">
const out = window.__out = { done: false };
try {
  const { default: DB } = await import('/vendor/rbl/DB/DBManager.js');
  const want = ${JSON.stringify(ours)};
  out.bodies = want.bodies.map(([id, sex]) => [id, sex, DB.getBodyPath(id, sex)]);
  out.hits = want.hits.map(([job]) => [job, [].concat(DB.getJobHitSound(job))]);
} catch (error) { out.error = String(error?.stack ?? error); }
out.done = true;
</script>`;
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
    const file = resolve(DASH, `.${decodeURIComponent(url.pathname)}`);
    if (!file.startsWith(DASH)) { res.writeHead(404); res.end(); return; }
    try { const body = readFileSync(file); res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }); res.end(body); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const out = await (await page.waitForFunction(() => window.__out?.done && window.__out, null, { timeout: 60000 })).jsonValue();
    assert.equal(out.error, undefined, out.error);
    assert.ok(ours.bodies.length > 400, 'every spawn and job is compared');
    // R3: the look universe adds monsters; Legacy draws no sprite for its 'not visible' ids (DBManager.js:1448-1455: 45, 111, 139, 2337), so for
    // those only Legacy's null is checked (the tree may still hold the name: 2337 shares anopheles with 1627).
    const invisible = new Set([45, 111, 139, 2337]);
    assert.deepEqual(out.bodies.filter(([, , path]) => path === null).map(([id]) => id).filter(id => !invisible.has(id)), [], 'only the invisible ids of Legacy have no path');
    assert.deepEqual(ours.bodies.filter(([id]) => !invisible.has(id)), out.bodies.filter(([id]) => !invisible.has(id)));
    assert.deepEqual(ours.hits, out.hits);
  } finally {
    await browser.close();
    await new Promise(ok => server.close(ok));
  }
});

void test('the record is built from the client manifest: winners, Legacy keys, sorted unique names, shared bytes counted once, misses listed', () => {
  const root = mkdtempSync(join(tmpdir(), 'g211-rbl-manifest-'));
  try {
    const b64 = name => Buffer.from(name, 'latin1').toString('base64');
    const row = (name, source, size, sha, winner) => `${b64(name)},${name},${name},${source},${size},${sha},x,1,0,${winner}`;
    const A = 'a'.repeat(64), B = 'b'.repeat(64), C = 'c'.repeat(64);
    put(root, 'MANIFEST.csv', ['cp949_b64,utf8_path,safe_path,source,size,sha256,type,priority,variant,assumed_winner',
      row('data\\Prt_Fild08.RSW', 'data.grf', 10, A, 0), row('data\\prt_fild08.rsw', 'data0.grf', 11, B, 1), row('data\\prt_fild08.gnd', 'data.grf', 7, C, 0),
      row('data\\prt_fild08.gat', 'data.grf', 7, C, 1), row('data\\wav\\x.wav', 'data.grf', 3, A, 0), ''].join('\r\n'));
    const manifest = readClientManifest(root);
    assert.equal(manifest.count, 5);
    assert.equal(manifest.rows.get('data/prt_fild08.rsw').source, 'data0.grf', 'the assumed winner of a name several GRFs hold');
    assert.equal(manifest.sha256, sha256(readFileSync(join(root, 'MANIFEST.csv'))));
    const selection = { scope: SCOPE, requested: ['data/prt_fild08.gat', 'data/prt_fild08.rsw', 'data/prt_fild08.gnd', 'data/prt_fild08.gat', 'data/none.spr'] };
    const record = buildRecord({ selection, manifest });
    assert.deepEqual(record.files.map(f => [f.key, f.sha256, f.bytes]), [['data/prt_fild08.gat', C, 7], ['data/prt_fild08.gnd', C, 7], ['data/prt_fild08.rsw', B, 11]]);
    assert.deepEqual(record.missing, ['data/none.spr']);
    assert.deepEqual([record.fileCount, record.objectCount, record.totalBytes], [3, 2, 18]);
    assert.deepEqual(record.client, { manifestSha256: manifest.sha256, manifestRows: 5 });
    assert.equal(record.treeSha256, treeDigest(record.files));
    assert.match(verifyRecord(record).join(), /not in the client: data\/none\.spr/);
    const { index, objects } = payloadOf(record);
    assert.deepEqual(JSON.parse(index), { schema: 'odin-rbl-index/1', scope: JSON.parse(JSON.stringify(SCOPE)), treeSha256: record.treeSha256,
      files: { 'data/prt_fild08.gat': C, 'data/prt_fild08.gnd': C, 'data/prt_fild08.rsw': B } });
    assert.deepEqual(objects.map(o => o.sha256), [C, B]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// The sounds come from the files' own tables: an ACT's sound table through the frames' indexes ('atk' is the weapon's swing, not a file), an RSW's sound objects.
const actBytes = (names, frameSounds) => {
  const head = Buffer.alloc(16); head.write('AC', 0); head[2] = 1; head[3] = 2; head.writeUInt16LE(1, 4); // version 2.1, one action
  const frames = frameSounds.map(sound => { const f = Buffer.alloc(40); f.writeInt32LE(0, 32); f.writeInt32LE(sound, 36); return f; });
  const count = Buffer.alloc(8); count.writeInt32LE(frameSounds.length, 0); count.writeInt32LE(names.length, 4);
  return Buffer.concat([head, count.subarray(0, 4), ...frames, count.subarray(4), ...names.map(name => { const b = Buffer.alloc(40); b.write(name, 'latin1'); return b; })]);
};
const rswBytes = files => {
  const fixed = Buffer.alloc(6 + 120 + 4); fixed.write('GRSW', 0); fixed[4] = 1; fixed[5] = 2; fixed.writeInt32LE(files.length, 126); // version 1.2
  const sound = file => { const b = Buffer.alloc(4 + 160 + 12 + 4 + 8 + 4); b.writeInt32LE(3, 0); b.write('amb', 4); b.write(file, 84, 'latin1'); return b; };
  return Buffer.concat([fixed, ...files.map(sound)]);
};
void test('collectSounds reads the wavs from ACT frames and RSW sound objects: lower-cased keys, atk skipped, unused entries skipped, absent ones listed', () => {
  const root = mkdtempSync(join(tmpdir(), 'g211-rbl-sounds-'));
  try {
    const rows = new Map(), add = (key, bytes) => { rows.set(key, { source: 'data.grf', safe: key.replaceAll('/', '\\') }); put(root, join('extract/raw/data', ...key.split('/')), bytes); };
    add('data/a.act', actBytes(['hit.wav', 'atk', 'unused.wav', 'Gone.wav'], [0, -1, 1, 3, 0]));
    add('data/m.rsw', rswBytes(['Bird_01.WAV', 'hit.wav']));
    add('data/x.spr', Buffer.from('not parsed'));
    for (const key of ['data/wav/hit.wav', 'data/wav/bird_01.wav']) rows.set(key, { source: 'data.grf', safe: 'w' });
    const { found, absent } = collectSounds({ names: ['data/a.act', 'data/m.rsw', 'data/x.spr', 'data/wav/hit.wav'], manifest: { rows }, clientRoot: root });
    assert.deepEqual(found, ['data/wav/bird_01.wav', 'data/wav/hit.wav']);
    assert.deepEqual(absent, ['data/wav/gone.wav']);
    const manifest = { sha256: 'x', count: 0, rows: new Map([...rows].map(([k, v]) => [k, { ...v, path: k, size: 1, sha256: 'a'.repeat(64) }])) };
    const record = buildRecord({ selection: { scope: SCOPE, requested: ['data/wav/hit.wav'] }, manifest, sounds: { found, absent } });
    assert.deepEqual(record.sounds, { fromTables: ['data/wav/bird_01.wav'], absent: ['data/wav/gone.wav'] });
    assert.deepEqual(record.files.map(f => f.key), ['data/wav/bird_01.wav', 'data/wav/hit.wav']);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// A map the client cannot give whole is uncovered and its files stay out of the tree (the stage keeps the eye's own picture there).
void test('mapNames: a map whose base files or any referred name the client lacks is uncovered, with why, and adds no file', () => {
  const rows = new Map(['data/a.rsw', 'data/a.gnd', 'data/a.gat', 'data/b.rsw', 'data/b.gnd', 'data/b.gat', 'data/c.rsw', 'data/c.gnd', 'data/texture/t.bmp']
    .map(key => [key, { source: 'data.grf', safe: 'x' }]));
  const asked = [];
  const refs = map => { asked.push(map); return { names: [`data/${map}.gat`, `data/${map}.gnd`, `data/${map}.rsw`, 'data/texture/t.bmp', ...(map === 'b' ? ['data/model/gone.rsm'] : [])].sort() }; };
  const out = mapNames({ maps: ['a', 'b', 'c'], manifest: { rows }, clientRoot: 'unused', refs });
  assert.deepEqual(out.covered, ['a']);
  assert.deepEqual(out.uncovered, { b: 'not in the client: data/model/gone.rsm', c: 'not in the client: c.gat' });
  assert.deepEqual(out.found, ['data/a.gat', 'data/a.gnd', 'data/a.rsw', 'data/texture/t.bmp'], 'b\'s own files do not join');
  assert.deepEqual(out.absent, ['data/model/gone.rsm']);
  assert.deepEqual(asked, ['a', 'b'], 'a map without its base files is not parsed');
});

void test('verifyRecord refuses a record with a model no covered map refers to, a missing map file, a scope off the covered maps, a bad order, a bad sha or a stale digest', () => {
  const record = readJson(RECORD_PATH);
  const variant = change => { const copy = structuredClone(record); change(copy); return verifyRecord(copy).join('\n'); };
  const resort = r => { r.files.sort((a, b) => (a.key < b.key ? -1 : 1)); r.treeSha256 = treeDigest(r.files); };
  assert.match(variant(r => { r.files.push({ ...r.files[0], key: 'data/model/a.rsm' }); resort(r); }), /model that no covered map refers to/);
  assert.equal(variant(r => { r.files.push({ ...r.files[0], key: 'data/model/a.rsm' }); r.world.fromClosure.push('data/model/a.rsm'); resort(r); }), '', 'a covered map own model is allowed');
  assert.match(variant(r => { r.files = r.files.filter(f => f.key !== 'data/pay_fild01.gnd'); resort(r); }), /pay_fild01\.gnd missing/);
  assert.match(variant(r => { r.scope.maps = [...r.scope.maps, 'rag_fes']; }), /scope\.maps is not the covered maps/, 'an uncovered map is never drawn by Legacy');
  assert.match(variant(r => { r.scope.maps = r.scope.maps.filter(m => m !== 'payon'); }), /scope\.maps is not the covered maps/, 'a covered map is drawn by Legacy');
  assert.match(variant(r => { r.world.covered.push('rag_fes'); r.scope.maps.push('rag_fes'); }), /rag_fes is both covered and uncovered/);
  assert.match(variant(r => { r.files = r.files.filter(f => f.key !== 'data/prontera.gnd'); resort(r); }), /prontera\.gnd missing/);
  assert.match(variant(r => { r.files = r.files.filter(f => f.key !== 'data/prt_fild08.gat'); resort(r); }), /prt_fild08\.gat missing/);
  assert.match(variant(r => { r.files.reverse(); r.treeSha256 = treeDigest(r.files); }), /sorted/);
  assert.match(variant(r => { r.files.push({ ...r.files[0] }); resort(r); }), /sorted and unique/);
  assert.match(variant(r => { r.files[0].sha256 = 'x'; r.treeSha256 = treeDigest(r.files); }), /bad sha/);
  assert.match(variant(r => { r.files[0].key = r.files[0].key.toUpperCase(); resort(r); }), /not a Legacy key/);
  assert.match(variant(r => { r.treeSha256 = '0'.repeat(64); }), /treeSha256/);
  assert.match(variant(r => { r.missing = ['data/x.spr']; }), /not in the client/);
  assert.match(variant(r => { r.skills.absent = ['data/sprite/npc/drosera_bullet.spr']; }), /skill assets not in the client: data\/sprite\/npc\/drosera_bullet\.spr/);
});

// The deploy manifest's runtime graph reaches Legacy through app.js -> odin-rbl-stage.mjs; a web address in a vendored file
// ("see https://emscripten.org/docs/...") is not a docs read (scripts/lib/web-manifest-runtime.mjs docLiteral). Raw docs paths are still
// refused (scripts/test-web-manifest-runtime.mjs).
void test('the deploy manifest\'s runtime graph takes the stage and the vendored Legacy it imports', () => {
  const paths = execFileSync('git', ['-C', repo, 'ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
  const { files } = runtimeFiles(paths, path => readFileSync(join(repo, path)));
  for (const path of ['ops/ro-stack/dashboard/odin-rbl-stage.mjs', 'ops/ro-stack/dashboard/vendor/rbl/Vendors/wasmoon-lua5.1.js']) assert.ok(files.has(path), path);
});

// The route: one table of the ways a request can come.
void test('the dashboard route answers Legacy\'s names with the recorded bytes and nothing else', async () => {
  const root = mkdtempSync(join(tmpdir(), 'g211-rbl-route-'));
  try {
    const spr = Buffer.from('SP-body'), wav = Buffer.from('RIFF-hit');
    const index = files => {
      put(root, 'ro/client/rbl/index.json', JSON.stringify({ scope: SCOPE, files }));
      utimesSync(join(root, 'ro/client/rbl/index.json'), new Date(), new Date(Date.now() + Math.random() * 1e7)); // a new mtime each time
    };
    const files = { [rblKey(BODY)]: sha256(spr), 'data/wav/_hit_fist1.wav': sha256(wav), 'data/evil.spr': '../../../secret' };
    index(files);
    put(root, `ro/client/rbl/obj/${sha256(spr)}.bin`, spr);
    put(root, `ro/client/rbl/obj/${sha256(wav)}.bin`, wav);
    put(root, 'ro/secret.bin', 'SECRET'); // what an index value that is not a sha would name
    const serve = createRblClientStatic({ publicRoot: root });
    const ask = async (pathname, { method = 'GET', headers = {} } = {}) => {
      const out = { status: null, headers: null, body: undefined };
      const response = { writeHead(status, h) { out.status = status; out.headers = h; }, end(body) { out.body = body; } };
      out.result = await serve(pathname, response, { method, headers }, { 'x-frame-options': 'DENY' });
      return out;
    };
    const rows = [
      // [request path, method, result, status, body]
      [legacyUrl(BODY), 'GET', true, 200, spr],
      [legacyUrl(`data/${BODY.slice(5).replace(/[a-z]/g, c => c.toUpperCase())}`), 'GET', true, 200, spr], // ASCII case does not matter (GRF names); cp949 bytes stay
      [legacyUrl('data\\wav\\_hit_fist1.wav'), 'GET', true, 200, wav],
      [legacyUrl('data/wav/_hit_fist1.wav'), 'HEAD', true, 200, undefined],
      [legacyUrl('data/wav/_hit_fist1.wav'), 'POST', false, null, undefined],
      [legacyUrl('data/wav/none.wav'), 'GET', false, null, undefined],
      [legacyUrl('data/evil.spr'), 'GET', false, null, undefined], // an index value that is not a sha never names a file
      ['/ro/client/rbl/data/%2e%2e/%2e%2e/secret.bin', 'GET', false, null, undefined],
      ['/ro/client/rbl/data/../index.json', 'GET', false, null, undefined],
      ['/ro/client/rbl/data/%zz.spr', 'GET', false, null, undefined],
      ['/ro/client/rbl/index.json', 'GET', null, null, undefined], // not the data namespace: the plain static file
      ['/ro/client/ground/x.json', 'GET', null, null, undefined],
    ];
    for (const [path, method, result, status, body] of rows) {
      const out = await ask(path, { method });
      assert.equal(out.result, result, `${method} ${path}`);
      assert.equal(out.status, status, `${method} ${path}`);
      if (body) assert.deepEqual(out.body, body, path);
      else assert.equal(out.body, undefined, path);
    }
    const hit = await ask(legacyUrl('data/wav/_hit_fist1.wav'));
    assert.equal(hit.headers['content-type'], 'audio/wav');
    assert.equal(hit.headers['content-length'], wav.length);
    assert.equal(hit.headers['x-frame-options'], 'DENY', 'the dashboard\'s security headers go with it');
    assert.equal((await ask(legacyUrl(BODY))).headers['content-type'], 'application/octet-stream');
    const fresh = await ask(legacyUrl(BODY), { headers: { 'if-none-match': `"${sha256(spr)}"` } });
    assert.deepEqual([fresh.status, fresh.body], [304, undefined]);
    // A new index (a new tree placed) is read again, and so is an index that went away.
    index({});
    assert.equal((await ask(legacyUrl(BODY))).result, false);
    index(files);
    assert.equal((await ask(legacyUrl(BODY))).result, true);
    rmSync(join(root, 'ro/client/rbl/index.json'));
    assert.equal((await ask(legacyUrl(BODY))).result, false);
    assert.equal(rblKeyOfPath(legacyUrl(BODY)), rblKey(BODY));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// The eye with a Legacy stage (the public controller, the eye fixture's DOM and manual clock, an FX engine that counts).
const fixtureModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(join(repo, 'tests/ops/odin-eye-fixture.ts'), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText, { exports: fixtureModule.exports, module: fixtureModule });
await import('../ops/ro-stack/dashboard/odin-eye-post.js');
await import('../ops/ro-stack/dashboard/odin-eye-damage.js');
await import('../ops/ro-stack/dashboard/odin-eye-text.js');
await import('../ops/ro-stack/dashboard/odin-eye.js');

// R3 (user 12/02): the self-written scene is archived; Legacy is the eye's only scene. Until Legacy has its map (loading, a map the tree lacks,
// a failed load) the hole says 地圖準備中 and nothing of the eye's own is drawn, run or played in its place.
void test('Legacy is the eye\'s only scene: without its map the hole says 地圖準備中 and the eye has no scene, FX or numbers of its own', async () => {
  const p = fixtureModule.exports.fixture();
  Object.assign(globalThis, p.globals);
  let active = false, sounds = 0, volumes = 0;
  const sized = [], canvas = p.element('canvas');
  const stage = { canvas, active: () => active, size: (...a) => sized.push(a), syncVolume() { volumes++; } };
  const eye = globalThis.roOdinEye.mount({ ...p.options, legacyScene: () => stage, playEffect: () => { sounds++; } });
  const preparing = () => p.calls.filter(([name, args]) => name === 'fillText' && args[0] === '地圖準備中').length;
  try {
    eye.open(false); p.step(); p.step();
    assert.ok(preparing() > 0, 'no Legacy map: the hole says 地圖準備中');
    assert.equal(canvas.parentNode, null, 'and Legacy\'s canvas is nowhere');
    assert.equal(eye.acceptDamageCue({ occurredAt: new Date().toISOString() }), false, 'no numbers of the eye\'s own');
    assert.equal(eye.effect(1, 20), 0, 'no effects of its own');
    eye.onCombatCue({ kind: 'hit' });
    active = true;
    p.step(); p.step(); p.step();
    assert.equal(eye.legacyActive(), true);
    assert.equal(canvas.parentNode, p.log.parentNode, 'Legacy\'s canvas joins the eye\'s layers');
    assert.equal(canvas.parentNode.children.filter(c => c === canvas).length, 1, 'once');
    assert.equal(canvas.hidden, false);
    assert.equal(canvas.style.clipPath, eye.damageLayer().style.clipPath, 'the reveal clip of the other layers');
    assert.deepEqual([canvas.style.left, canvas.style.width, canvas.style.height], ['0px', '390px', '410px'], 'the LOG box');
    const field = eye.field();
    assert.deepEqual(sized.at(-1), [390, 410, 1, field.win.x, field.win.y, 410], 'the LOG box, the hero at the hole, and the scale height (the LOG height, also when the scene runs up under the titlebar)');
    assert.ok(volumes >= 3, 'the page\'s sound setting every frame');
    const said = preparing();
    p.step(); p.step();
    assert.equal(preparing(), said, 'under Legacy\'s screen nothing else is drawn');
    eye.sound('x.wav', 20);
    assert.equal(sounds, 0, 'state sounds are Legacy\'s');
    active = false;
    p.step();
    assert.equal(eye.legacyActive(), false);
    assert.equal(canvas.hidden, true, 'Legacy left its map: its canvas hides');
    p.step();
    assert.ok(preparing() > said, 'and the hole says 地圖準備中 again');
    active = true; p.step();
    p.document.visibilityState = 'hidden'; p.step();
    assert.equal(canvas.hidden, true, 'a hidden page hides it with the other layers');
    assert.equal(eye.legacyActive(), false);
    p.document.visibilityState = 'visible'; p.listeners.get('visibilitychange')?.(); p.step();
    assert.equal(canvas.hidden, false);
    eye.close();
    assert.equal(canvas.hidden, true, 'closing hides it at once');
    assert.equal(eye.legacyActive(), false);
    p.step();
    assert.equal(canvas.hidden, true, 'and the closing frames do not show it again');
  } finally { eye.destroy(); }
  assert.equal(canvas.parentNode, null, 'a destroyed eye keeps no Legacy canvas');
});

void test('an eye destroyed while Legacy\'s screen shows says Legacy is no longer active (the page\'s hit sounds come back)', async () => {
  const p = fixtureModule.exports.fixture();
  Object.assign(globalThis, p.globals);
  const canvas = p.element('canvas');
  const stage = { canvas, active: () => true, size() {}, syncVolume() {} };
  const eye = globalThis.roOdinEye.mount({ ...p.options, legacyScene: () => stage });
  eye.open(false); p.step(); p.step();
  assert.equal(eye.legacyActive(), true);
  eye.destroy();
  assert.equal(eye.legacyActive(), false);
  assert.equal(canvas.parentNode, null);
});

// The stage in a browser: no client files (CI), the real route over a tree that holds one name.
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript' };
// Native tuple: Swordman / male / hair 3, dagger + guard, Valkyrie Circlet, Angel Ribbon Wing, colours 2/2.
const PAPERDOLL = [
  'data/palette/머리/머리7_남_2.pal', 'data/palette/몸/검사_남_2.pal',
  ...['data/sprite/인간족/머리통/남/7_남', 'data/sprite/인간족/몸통/남/검사_남', 'data/sprite/인간족/검사/검사_남_단검',
    'data/sprite/방패/검사/검사_남_가드', 'data/sprite/악세사리/남/남_발키리의서클릿'].flatMap(path => [`${path}.spr`, `${path}.act`]),
  'data/sprite/로브/angelribbonwing/angelribbonwing.spr', 'data/sprite/로브/angelribbonwing/남/검사_남.act',
];
const PAGE = `<!doctype html><meta charset="utf-8"><body><div id="slot"></div><script type="module">
const out = window.__out = { done: false };
try {
  const { createRblStage, covers } = await import('/odin-rbl-stage.mjs');
  const V = '/vendor/rbl/'; // Legacy's vendored modules (browser)
  const { default: Renderer } = await import(V + 'Renderer/Renderer.js');
  const { default: MapRenderer } = await import(V + 'Renderer/MapRenderer.js');
  const { default: EntityManager } = await import(V + 'Renderer/EntityManager.js');
  const { default: SoundManager } = await import(V + 'Audio/SoundManager.js');
  const { default: Camera } = await import(V + 'Renderer/Camera.js');
  const { default: PostProcess } = await import(V + 'Renderer/Effects/PostProcess.js');
  const { default: Session } = await import(V + 'Engine/SessionStorage.js');
  const scope = { maps: ['prt_fild08'], jobs: [0], sexes: [0, 1], hairs: [0, 1, 2] };
  const self = (over = {}) => ({ id: 10, kd: 'pc', cls: 0, x: 170, y: 370, dir: 0, st: 0, spd: 150, opt: 0, lv: 9, ...over });
  const base = (map = 'prt_fild08', over) => ({ k: 'base', map, self: self(over) });
  const look = { sex: 1, hair: 2 };
  // Who the tree covers: one row per way a base can miss.
  out.covers = [covers(scope, base(), look), covers(scope, base('prontera'), look), covers(scope, base(undefined, { cls: 4001 }), look),
    covers(scope, base(undefined, { kd: 'mob' }), look), covers(scope, base(), { sex: 1, hair: 30 }), covers(scope, base(), { hair: 2 }),
    covers(scope, base(), null), covers(scope, { ...base(), k: 'ev' }, look), covers(null, base(), look)];
  let lookNow = look;
  const stage = createRblStage({ scope, volume: () => 0.25, selfLook: () => (lookNow === 'throw' ? (() => { throw new Error('look'); })() : lookNow) });
  const slot = document.getElementById('slot');
  slot.append(stage.canvas);
  stage.size(320, 240, 1, 80, 60);
  stage.syncVolume();
  out.volume = SoundManager.volume;
  let feed = stage.open();
  feed.feed(undefined, base('prontera'));
  out.uncovered = { active: stage.active(), booted: stage.diagnostics().booted };
  // Map load answers Legacy's main thread has handled (the stage wraps Thread.send at boot, around this one: counted after its check).
  const { default: Thread } = await import(V + 'Core/Thread.js');
  let answered = 0, inits = 0;
  const init = Renderer.init;
  Renderer.init = function (...a) { inits++; return init.apply(this, a); }; // Legacy boots once per page, however many maps the stage enters
  const send = Thread.send;
  Thread.send = (type, data, cb) => send(type, data, type === 'LOAD_MAP' && cb ? (...a) => { try { return cb(...a); } finally { answered++; } } : cb);
  const handled = async n => { const end = performance.now() + 30000; while (answered < n && performance.now() < end) await new Promise(r => setTimeout(r, 20)); };
  const asked = async n => { await fetch('/__asked?n=' + n); }; // answered once the route has seen n requests for the map
  const fields = ['job', 'sex', 'head', 'weapon', 'shield', 'accessory', 'accessory2', 'accessory3', 'headpalette', 'bodypalette', 'robe'];
  const readLook = entity => fields.map(key => entity[key]);
  feed.feed(undefined, base(undefined, { look: [0, 2, 1, 1, 0, 940, 0, 2, 0, 42, 1, 0] }));
  out.heroLook = readLook(Session.Entity);
  stage.updateSelfLook({ job: 0, sex: 1, hair: 2, weapon: 1, shield: 1, headTop: 940, hairColor: 3, robe: 42 });
  out.heroChanged = readLook(Session.Entity);
  await asked(1);
  out.entered = { active: stage.active(), loading: MapRenderer.loading, currentMap: MapRenderer.currentMap,
    parent: stage.canvas.parentNode === slot, width: stage.canvas.width, height: stage.canvas.height,
    shift: [Math.round(Camera.projection[8] * 100), Math.round(Camera.projection[9] * 100)], aid: Session.AID };
  // The eye sizes the stage every frame: Legacy's buffers are made again only when the panel changed.
  let fbos = 0;
  const recreate = PostProcess.recreateFbo;
  PostProcess.recreateFbo = function (...a) { fbos++; return recreate.apply(this, a); };
  stage.size(320, 240, 1, 80, 60);
  out.resized = [fbos];
  stage.size(320, 240, 2, 80, 60);
  out.resized.push(fbos, stage.canvas.width);
  out.fed = feed.feed({ e: 'in', at: Date.now(), id: 20, kd: 'mob', cls: 1002, x: 172, y: 371, dir: 4, st: 0, spd: 200, opt: 0, lv: 3, src: 'sight' });
  out.queued = EntityManager.get(20)?.objecttype ?? null; // the map is still loading: the unit waits
  feed.feed({ e: 'in', at: Date.now(), id: 21, kd: 'pc', cls: 1, x: 172, y: 370, dir: 4, st: 0, spd: 150, opt: 0, lv: 9,
    src: 'sight', look: [1, 3, 1, 1, 0, 940, 0, 2, 2, 42, 1, 0] });
  MapRenderer.onLoad(); // the map's load is stood in for here (its request is held, and fails below): the waiting units take their place
  out.mob = EntityManager.get(20)?.objecttype ?? null;
  const dressed = EntityManager.get(21);
  out.peerLook = readLook(dressed);
  const { default: Memory } = await import(V + 'Core/MemoryManager.js');
  const layers = new Set(), dyed = new Set(), draw = dressed.renderLayer;
  dressed.renderLayer = function (layer, spr, pal, size, pos, type, ...rest) {
    draw.call(this, layer, spr, pal, size, pos, type, ...rest);
    if (layer.index < 0) return;
    const hat = this.files.accessory2.spr;
    layers.add(type === 'head' && hat && Memory.get(hat) === spr ? 'accessory2' : type);
    if (pal !== spr) dyed.add(type);
  };
  // The real renderer, not an asset preload, must draw every equipment layer.
  if (dressed.robe === 42) {
    const required = ['body', 'head', 'weapon', 'shield', 'accessory2', 'robe'];
    const until = performance.now() + 15000;
    // The map load is held below; set up the same sprite context as the map's entity pass.
    const { default: SpriteRenderer } = await import(V + 'Renderer/SpriteRenderer.js');
    const { default: EntityComposer } = await import(V + 'Renderer/Entity/EntityComposer.js');
    const { mat4 } = (await import(V + 'Utils/gl-matrix.js')).default;
    const gl = Renderer.getContext(), view = mat4.create();
    mat4.translate(view, view, [-dressed.position[0], -dressed.position[1], -20]);
    SpriteRenderer.init(gl);
    // The client dagger and Guard have no visible idle frames; both have READYFIGHT frames.
    dressed.setAction({ action: dressed.ACTION.READYFIGHT, repeat: true });
    do {
      await new Promise(requestAnimationFrame);
      SpriteRenderer.bind3DContext(gl, view, Camera.projection, { use: false, near: 0, far: 1, color: [0, 0, 0] });
      SpriteRenderer.beginBatch(gl);
      try { dressed.renderEntity(); } finally {
        SpriteRenderer.endBatch();
        EntityComposer.endFrame(gl);
        SpriteRenderer.unbind(gl);
      }
    } while (!(required.every(type => layers.has(type)) && dyed.has('body') && dyed.has('head')) && performance.now() < until);
  }
  out.peerLayers = [...layers].sort();
  out.peerDyed = [...dyed].sort();
  // ZC_RECOVERY is registered at boot (#658 installRecovery): an HP recovery of the hero is Legacy's green number on the hero.
  const { default: Damage } = await import(V + 'Renderer/Effects/Damage.js');
  const heal = [], add = Damage.add;
  Damage.add = function (n, target, tick, weapon, type) { heal.push([n, target?.GID ?? null, type === Damage.TYPE.HEAL]); return add.apply(this, arguments); };
  out.recovery = [feed.feed({ e: 'rec', at: Date.now(), kind: 5, amt: 40 }), heal];
  Damage.add = add;
  Renderer.render(() => {}); // Legacy's loop as onMapComplete starts it (MapRenderer.js:647)
  let stops = 0;
  const stop = SoundManager.stop;
  SoundManager.stop = function (...a) { stops++; return stop.apply(this, a); };
  feed.close();
  out.closed = { active: stage.active(), rendering: Renderer.rendering, loading: MapRenderer.loading, currentMap: MapRenderer.currentMap,
    mob: EntityManager.get(20)?.objecttype ?? null, sounds: stops > 0, after: feed.feed({ e: 'out', at: Date.now(), id: 20, why: 0 }) };
  // A new session enters again while the first map request (the closed session's) is still held; when that one is answered (not a map: the
  // load fails) it says nothing about the new load. The new one's answer fails too: the stage leaves Legacy's map (no error box, no black hole).
  feed = stage.open();
  feed.feed(undefined, base());
  out.again = stage.active();
  await asked(2);
  await fetch('/__release?n=1');
  await handled(1);
  out.staleIgnored = { active: stage.active(), answered };
  await fetch('/__release?n=1');
  const end = performance.now() + 30000;
  while (stage.active() && performance.now() < end) await new Promise(r => setTimeout(r, 50));
  out.loadFailed = { active: stage.active(), failure: stage.diagnostics().failure, loading: MapRenderer.loading };
  await fetch('/__release?all=1'); // from here map requests are answered at once (and fail later; every check below is synchronous)
  // An uncovered base after a covered one leaves Legacy's map, and its packets go nowhere.
  feed.feed(undefined, base());
  out.reentered = stage.active();
  feed.feed(undefined, base('prontera'));
  out.uncoveredLeaves = { active: stage.active(), fed: feed.feed({ e: 'in', at: Date.now(), id: 21, kd: 'mob', cls: 1002, x: 1, y: 1, dir: 0, st: 0, spd: 200,
    opt: 0, lv: 3, src: 'sight' }), mob: EntityManager.get(21)?.objecttype ?? null };
  // A new session's feed ends the old one and its map; the old feed closing later does not end the new one's.
  feed.feed(undefined, base());
  const old = feed;
  feed = stage.open();
  out.replaced = { oldFeeds: old.feed({ e: 'out', at: 1, id: 20, why: 0 }), active: stage.active() };
  old.feed(undefined, base()); // the old session's base enters nothing
  out.replaced.oldBase = stage.active();
  feed.feed(undefined, base());
  old.close();
  out.oldClosed = stage.active();
  // A failure of the stage itself (here the look) leaves Legacy's map and never throws into the lane; the session stays off Legacy.
  lookNow = 'throw';
  out.threw = false;
  try { feed.feed(undefined, base()); } catch { out.threw = true; }
  lookNow = look;
  out.failed = { active: stage.active(), failed: stage.diagnostics().feed.failed !== null, later: feed.feed(undefined, base()), after: stage.active() };
  feed.close();
  out.inits = inits;
} catch (error) { out.error = String(error?.stack ?? error); }
out.done = true;
</script>`;

void test('browser: the stage enters a covered base only, asks the route for the map by Legacy\'s name, and leaves and frees on close', { timeout: 120000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'g211-rbl-stage-'));
  // Map requests are held until the page releases them one by one; /__asked?n= is answered once n of them came. Conditions, not waits.
  const held = [], waiters = [], names = new Set();
  let holding = true;
  let seen = 0;
  const release = () => { for (const w of waiters.splice(0)) { if (seen >= w.n) w.res.end('ok'); else waiters.push(w); } };
  try {
    const rsw = Buffer.from('not a real rsw');
    const files = { 'data/prt_fild08.rsw': sha256(rsw) };
    const { spr } = sampleSprite();
    const act = sampleAct({ actions: [{ animations: [[{ x: 0, y: 0, index: 0 }]] }], sounds: 0 });
    const record = readJson(RECORD_PATH);
    const wanted = new Set(PAPERDOLL);
    const served = new Set();
    for (const row of record.files) {
      const path = row.path.replaceAll('\\', '/').toLowerCase();
      if (!wanted.delete(path)) continue;
      const ext = extname(path);
      const bytes = process.env.ODIN_TEST_REAL_PAPERDOLL === '1'
        ? readFileSync(join(repo, `public/ro/client/rbl/obj/${shaOf(row)}.bin`))
        : ext === '.spr' ? spr : ext === '.act' ? act : Buffer.alloc(1024, 128);
      files[row.key] = sha256(bytes);
      put(root, `ro/client/rbl/obj/${files[row.key]}.bin`, bytes);
      served.add(row.key);
    }
    assert.deepEqual([...wanted], [], 'Legacy paperdoll files are in the generated record');
    put(root, 'ro/client/rbl/index.json', JSON.stringify({ scope: SCOPE, files }));
    put(root, `ro/client/rbl/obj/${sha256(rsw)}.bin`, rsw);
    const serveRbl = createRblClientStatic({ publicRoot: root });
    const answers = [];
    const server = createServer(async (req, res) => {
      const url = new URL(req.url, 'http://x');
      if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
      if (url.pathname === '/__asked') { waiters.push({ n: Number(url.searchParams.get('n')), res }); release(); return; }
      if (url.pathname === '/__release') {
        if (url.searchParams.has('all')) { holding = false; for (const answer of held.splice(0)) await answer(); } else await held.shift()?.();
        res.end('ok');
        return;
      }
      names.add(rblKeyOfPath(url.pathname));
      if (holding && rblKeyOfPath(url.pathname) === 'data/prt_fild08.rsw') {
        seen++; release();
        held.push(async () => { answers.push(await serveRbl(url.pathname, res, req, {})); });
        return;
      }
      const ours = await serveRbl(url.pathname, res, req, {}); // as dashboard.mjs: false is a 404, never another file
      if (ours === false) { res.writeHead(404); res.end(); return; }
      if (ours) return;
      const file = resolve(DASH, `.${decodeURIComponent(url.pathname)}`);
      if (!file.startsWith(DASH) || !TYPES[extname(file)]) { res.writeHead(404); res.end(); return; }
      try { const body = readFileSync(file); res.writeHead(200, { 'content-type': TYPES[extname(file)] }); res.end(body); } catch { res.writeHead(404); res.end(); }
    });
    await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      if (process.env.ODIN_TEST_DROP_APPEARANCE === '1') {
        const source = readFileSync(join(DASH, 'odin-rbl-feed.mjs'), 'utf8');
        const anchor = 'const look = event.look;';
        assert.equal(source.split(anchor).length, 2, 'entry appearance mutation anchor');
        await page.route('**/odin-rbl-feed.mjs', route => route.fulfill({ contentType: 'text/javascript', body: source.replace(anchor, 'const look = undefined;') }));
      }
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      let out;
      try { out = await (await page.waitForFunction(() => window.__out?.done && window.__out, null, { timeout: 90000 })).jsonValue(); } catch (error) {
        throw new Error(`page stuck after ${JSON.stringify(await page.evaluate(() => window.__out))}, map requests seen ${seen}`, { cause: error });
      }
      assert.equal(out.error, undefined, out.error);
      assert.deepEqual(errors, []);
      assert.deepEqual(out.covers, [true, false, true, false, true, true, false, false, false], 'R3: plan B always; only the map, our own pc and a look decide (a job, sex or hair the tree lacks is a piece Legacy skips)');
      assert.equal(out.volume, 0.25, 'Legacy\'s sounds take the page\'s volume');
      assert.deepEqual(out.uncovered, { active: false, booted: false }, 'an uncovered base boots nothing');
      assert.deepEqual(out.entered, { active: true, loading: true, currentMap: 'prt_fild08.gat', parent: true, width: 320, height: 240, shift: [50, -50], aid: 10 },
        'loading the covered map by Legacy\'s name; the canvas stays where the eye put it, panel-sized, the view centre at (80, 60)');
      assert.deepEqual(out.resized, [0, 1, 640], 'an unchanged panel costs nothing; a new pixel ratio makes the buffers again');
      assert.equal(out.fed, true);
      assert.equal(out.queued, null, 'a unit that comes while the map loads waits for onLoad');
      assert.equal(out.mob, 5, 'the monster is Legacy\'s entity');
      assert.deepEqual(out.heroLook, [0, 1, 2, 1, 1, 0, 940, 0, 2, 0, 42], 'the hero wears the Native base appearance');
      assert.deepEqual(out.heroChanged, [0, 1, 2, 1, 1, 0, 940, 0, 3, 0, 42], 'the hero follows the existing appearance push');
      assert.deepEqual(out.peerLook, [1, 1, 3, 1, 1, 0, 940, 0, 2, 2, 42], 'the other PC wears the Native entry appearance');
      assert.deepEqual([...served].filter(key => !names.has(key)), [], 'Legacy requested every expected file');
      for (const layer of ['body', 'head', 'weapon', 'shield', 'accessory2', 'robe']) assert.ok(out.peerLayers.includes(layer), `${layer}: ${out.peerLayers}`);
      assert.deepEqual(out.peerDyed, ['body', 'head']);
      assert.deepEqual(out.recovery, [true, [[40, 10, true]]], 'the stage registered Legacy\'s ZC_RECOVERY handler: a green number on the hero');
      assert.deepEqual(out.closed, { active: false, rendering: false, loading: false, currentMap: '', mob: null, sounds: true, after: false },
        'closing stops the loop, frees the map and its entities, stops sounds, forgets the map and feeds nothing more');
      assert.equal(out.again, true, 'a new session loads the map again (currentMap was cleared)');
      assert.deepEqual(out.staleIgnored, { active: true, answered: 1 }, 'the closed session\'s failed load does not end the new one');
      assert.equal(out.loadFailed.active, false, 'a map Legacy cannot load leaves the stage: the eye draws its own picture');
      assert.equal(typeof out.loadFailed.failure, 'string');
      assert.equal(out.loadFailed.loading, false);
      assert.deepEqual([out.reentered, out.uncoveredLeaves], [true, { active: false, fed: false, mob: null }], 'an uncovered base leaves Legacy\'s map');
      assert.deepEqual(out.replaced, { oldFeeds: false, active: false, oldBase: false });
      assert.equal(out.oldClosed, true, 'a replaced feed closing does not end the new session\'s map');
      assert.equal(out.threw, false);
      assert.deepEqual(out.failed, { active: false, failed: true, later: false, after: false });
      assert.equal(out.inits, 1, 'Legacy is booted once');
      assert.deepEqual(errors, []);
      assert.deepEqual(answers.slice(0, 2), [true, true], 'each map request reached the route and got the recorded bytes');
      // The hero Legacy draws is the state push's look: a man (sex 1, rAthena SEX_MALE) Novice with hair 2, which Legacy names 1
      // (DB.getBodyPath; getHeadPath HairIndexTable).
      for (const name of [BODY, 'data/sprite/\xc0\xce\xb0\xa3\xc1\xb7/\xb8\xd3\xb8\xae\xc5\xeb/\xb3\xb2/1_\xb3\xb2.spr']) assert.ok(names.has(name), name);
    } finally {
      await browser.close();
      await new Promise(ok => server.close(ok));
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// Legacy's SoundManager (vendored, as it is) with the stage's guard: a wav the tree lacks is asked for once, and a wav that will not decode is no page error.
const SOUND_PAGE = guard => `<!doctype html><meta charset="utf-8"><script type="module">
const out = window.__out = { done: false };
try {
  const { default: Thread } = await import('/vendor/rbl/Core/Thread.js');
  const { default: SoundManager } = await import('/vendor/rbl/Audio/SoundManager.js');
  ${guard ? "const { installSoundGuard } = await import('/odin-rbl-sound-guard.mjs'); installSoundGuard({ prefix: '/ro/client/rbl/data/wav/' });" : ''}
  Thread.init();
  Thread.send('SET_HOST', '/ro/client/rbl/');
  for (let round = 0; round < 3; round++) {
    for (const name of ['missing.wav', 'garbled.wav']) SoundManager.play(name);
    await new Promise(r => setTimeout(r, 500));
  }
} catch (error) { out.error = String(error?.stack ?? error); }
out.done = true;
</script>`;

for (const guard of [true, false]) {
  const title = guard ? 'with the stage\'s guard: asked once, no page error' : 'without it (the mutant): page errors, asked every time';
  void test(`browser: a wav the tree lacks or cannot decode, ${title}`, { timeout: 90000 }, async () => {
    const asked = { 'data/wav/missing.wav': 0, 'data/wav/garbled.wav': 0 };
    const server = createServer((req, res) => {
      const url = new URL(req.url, 'http://x');
      if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(SOUND_PAGE(guard)); return; }
      const key = rblKeyOfPath(url.pathname);
      if (key !== null) {
        if (key in asked) asked[key]++;
        if (key === 'data/wav/garbled.wav') { res.writeHead(200, { 'content-type': 'audio/wav' }); res.end(Buffer.from('this is not audio')); return; }
        res.writeHead(404); res.end(); return;
      }
      const file = resolve(DASH, `.${decodeURIComponent(url.pathname)}`);
      try { const body = readFileSync(file); res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }); res.end(body); } catch { res.writeHead(404); res.end(); }
    });
    await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
    const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
    try {
      const page = await browser.newPage();
      const errors = [], warns = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', message => { if (message.type() === 'warning') warns.push(message.text()); });
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      const out = await (await page.waitForFunction(() => window.__out?.done && window.__out, null, { timeout: 60000 })).jsonValue();
      assert.equal(out.error, undefined, out.error);
      if (guard) {
        assert.deepEqual(errors, []);
        assert.equal(asked['data/wav/missing.wav'], 1, 'a missing sound is asked for once, however often it is played');
        assert.equal(warns.filter(text => text.includes('not in the tree')).length, 1, 'and said once');
      } else {
        assert.ok(errors.some(text => /EncodingError|Unable to decode/.test(text)), `the unguarded page errors: ${errors.join()}`);
        assert.equal(asked['data/wav/missing.wav'], 3, 'and asks every time');
      }
    } finally {
      await browser.close();
      await new Promise(ok => server.close(ok));
    }
  });
}

// 素材共用（11/29）：同一份位元組只放一份。擁有者＝sfxpack > damage > fx；rbl（內容定址樹）與 fx 只記 sharedFrom，伺服器與網址去擁有者那裡讀。
void test('shared bytes: a row that names its owner has no sha256, the owner row has the same bytes, the tree digest is what it was, the index tells the route where to read', () => {
  const record = readJson(RECORD_PATH), owners = loadOwners(repo);
  const shared = record.files.filter(file => file.sharedFrom);
  assert.ok(shared.length >= 26, 'the wavs, shadow sprite and ef_hit2 that other records already own');
  for (const file of shared) {
    assert.equal(file.sha256, undefined, `${file.key} keeps no second sha256`);
    const owner = [...owners].find(([, o]) => o.record === file.sharedFrom.record && o.path === file.sharedFrom.path);
    assert.ok(owner, `${file.key} names an owner row that exists`);
    assert.equal(owner[1].bytes, file.bytes, `${file.key} same size as its owner`);
    assert.equal(shaOf(file), owner[0]);
  }
  const newSkills = new Set([...record.skills.fromTables, ...record.paperdoll.fromTables, ...record.hatEffects.fromTables, ...record.actors.fromTables.filter(key => key.startsWith('data/wav/_hit_')), ...record.music.fromTables]); // G8L-211 weapon hit wavs: 10 added, _hit_spear left skills
  // R3 (G8L-211 A1): the world is every map Native can go to from the Taiwan and Korean clients, so the all-maps part is re-pinned (11/29:
  // 29fe215289e68214e299df6bb0dccc9379f687cdda1d34989e84031acd3ddf3f); the rule stays: the table assets add no byte to it.
  assert.equal(treeDigest(record.files.filter(file => !newSkills.has(file.key))), '8611aa38bcc1d8c04c014f3a561b98d84cbc026f7d625eb93744f6b9b0256aed', // G8L-211 精煉礦石不再掉落（12/30，之前 05171d63...）：8 種礦石的 .spr/.act 共 16 removed，0 added, 0 changed. Before: G8L-211 新怪補名字（12/29，之前 9c1ea7d4...）：+591 個（191 種怪的 .spr/.act 與 209 個 wav），0 removed, 0 changed. Before: G8L-211 主角怪放大招（12/26，之前 f117338b...）：28 changed（data/sprite/몬스터/tw_2000000～2000013 .spr/.act），0 added, 0 removed. Before: G8L-211 各城居民（12/25，之前 127d227a...）：+102 個走路圖（51 位 data/sprite/npc/*_w.spr/.act），0 removed, 0 changed. Before: G8L-211 R125（12/25，之前 d7922049...）：+122 個走路圖（61 位 data/sprite/npc/tw_*_walk.spr/.act），0 removed, 0 changed. Before: 會生活的城鎮（12/24）：+30 個走路圖（15 位 data/sprite/npc/tw_*_walk.spr/.act），再疊上 G8L-211 the 14 TW heroes (12/25, was 3755e6a3...): +28 data/sprite/몬스터/tw_20000*.spr/.act, 0 removed, 0 changed. Before: G8L-211 TW monsters R6 batch 3 field + batch 4 cave (12/17, was 26848328...): +260 data/sprite/몬스터/tw_*.spr/.act (130 looks) and 7 changed (tw_{2100060,2100095,2100293,2100501,2100521,2100601,2100612}.act: a one-frame die gets the fade-out alpha frames, pictures byte for byte the same), 0 removed; without those 267 both records digest c832d26a.... G8L-211 TW hit sounds (12/17 R5, was 3c78b9bc...): +11 data/wav/tw_sfx_*.wav, 28 data/sprite/몬스터/tw_*.act get a sound table on their hurt frames (pictures byte for byte the same), 0 removed; without those 39 both records digest to b9cf4405.... TW monsters batch 2 (was 0eed4532...): +26 data/sprite/몬스터/tw_{2100021,2100023,2100039,2100052,2100067,2100069,2100077,2100095,2100190,2100293,2100521,2100601,2100612}.spr/.act, 0 changed, 0 removed; without those 26 both records digest 0eed4532.... G8L-211 TW monsters batch 1 (12/17, was 74697336...): +20 data/sprite/몬스터/tw_{2100019,2100035,2100037,2100042,2100044,2100057,2100060,2100185,2100187,2100501}.spr/.act and 8 changed (tw_{greenleaf_jelly,scorpion,bubu,dudu}.spr/.act re-cut: the clients' translucency kept, the die ghost dropped; tw_maneater_flower came out the same bytes); 0 removed. G8L-211 TW monsters + hair fix (12/16, was 3324174b...): +10 data/sprite/몬스터/tw_{greenleaf_jelly,scorpion,bubu,maneater_flower,dudu}.spr/.act and 4 changed (data/sprite/npc/tw_2000003/2000004 .spr/.act, the world-tree heroes' hair; g211-tw-hairfix); 0 removed; without those 14 both records digest a044a3bc.... TW NPC R6 slim (12/08, was 50715acc...): the same 580 TW files re-cut to 256-colour indexed stand + one feature action (ro-client-full/tw-dec2026; 0 added, 0 removed; without them the digest is still 9dec4d99...). TW NPC looks (12/08 R5, was 9dec4d99...): the TalesWeaver NPC looks only added files (+580: all 290 data/sprite/npc/tw_*.spr/.act from ro-client-full/tw-dec2026; 0 removed, 0 changed: without them the digest is 9dec4d99...). H2 (12/05, was 7a9851f0...): the 3D monsters' Granny models and action banks only added files (+20: 6 data/model/3dmob, 14 data/model/3dmob_bone; 0 removed, 0 changed). M1 (12/05, was b127790d...): the companion bodies added files (+176: 42 homun, 82 monster, 6 mercenary sprites, 46 wavs) and the homunculus NPC 6002 now takes Legacy's getBodyPath homunculus arm (homun/amistr, not 몬스터/amistr: -2 rows; 0 changed). H3 (12/05, was bba8d340...): floor items only added files (+1,786: 1,732 item sprites here, 54 drop-effect textures in skills; 0 removed, 0 changed). H4 (12/05, was ad6f8f23...): the NPC bodies only added files (+1,411: 1,370 npc sprites, 26 monster sprites, 15 wavs; 0 removed, 0 changed), as 11/29 below
    'adding skill, player paperdoll, weapon hit and map music assets changes no byte in the previous all-maps tree');
  // 11/29 plants and bosses: this digest was 9364c432... before the tree took every spawn id (not only the farm list). That change only added files (record diff: +200
  // spawn sprites/acts/wavs, 0 removed, 0 changed; the unchanged part is the same bytes), so the digest moves to the tree with them.
  const { index, objects } = payloadOf(record), parsed = JSON.parse(index);
  assert.equal(objects.length, record.objectCount, 'obj/ holds only what no other record owns');
  assert.ok(objects.every(file => file.sha256 && !file.sharedFrom));
  assert.equal(Object.keys(parsed.shared).length, new Set(shared.map(shaOf)).size);
  assert.equal(parsed.shared[parsed.files['data/wav/_hit_fist1.wav']], '/ro/client/sfx/official/_hit_fist1.wav');
  assert.equal(parsed.shared[parsed.files['data/wav/effect/ef_hit2.wav']], '/ro/client/damage/ef_hit2.wav');
  assert.equal(parsed.shared[parsed.files['data/sprite/shadow.spr']], '/ro/client/fx/sprite/shadow.spr');
  const both = { ...record, files: record.files.map(file => (file === shared[0] ? { ...file, sha256: shaOf(file) } : file)) };
  assert.equal(verifyRecord(both).filter(problem => /both sha256 and sharedFrom/.test(problem)).length, 1, 'sha256 and sharedFrom together is refused');
});

void test('shared bytes: buildRecord with owners records sharedFrom for owned content only, and the digest is the same as without owners', () => {
  const A = 'a'.repeat(64), B = 'b'.repeat(64);
  const rows = new Map([['data/wav/x.wav', { path: 'x', source: 'data0.grf', size: 5, sha256: A }], ['data/y.gat', { path: 'y', source: 'data.grf', size: 7, sha256: B }]]);
  const manifest = { sha256: 'm', count: 2, rows };
  const selection = { scope: SCOPE, requested: ['data/wav/x.wav', 'data/y.gat'] };
  const owners = new Map([[A, { record: 'odin-audio-sfxpack-v1', path: 'x.wav', bytes: 5 }]]);
  const plain = buildRecord({ selection, manifest }), shared = buildRecord({ selection, manifest, owners });
  assert.deepEqual(shared.files[0], { key: 'data/wav/x.wav', path: 'x', source: 'data0.grf', bytes: 5, sharedFrom: { record: 'odin-audio-sfxpack-v1', path: 'x.wav' } });
  assert.equal(shared.files[1].sha256, B);
  assert.deepEqual([shared.fileCount, shared.objectCount, shared.totalBytes], [2, 1, 7], 'the shared file is not an object of this tree');
  assert.deepEqual([plain.fileCount, plain.objectCount, plain.totalBytes], [2, 2, 12]);
});

void test('shared bytes: the route reads a shared sha from the owner\'s url under /ro/client/, never from outside it', async () => {
  const root = mkdtempSync(join(tmpdir(), 'g211-rbl-shared-'));
  try {
    const wav = Buffer.from('RIFF-shared'), own = Buffer.from('RIFF-own');
    put(root, 'ro/client/sfx/official/a.wav', wav);
    put(root, 'ro/secret.wav', 'SECRET');
    put(root, `ro/client/rbl/obj/${sha256(own)}.bin`, own);
    const shaA = sha256(wav), shaB = 'b'.repeat(64), shaC = 'c'.repeat(64);
    put(root, 'ro/client/rbl/index.json', JSON.stringify({ scope: SCOPE, files: { 'data/wav/a.wav': shaA, 'data/wav/own.wav': sha256(own), 'data/wav/b.wav': shaB, 'data/wav/c.wav': shaC },
      shared: { [shaA]: '/ro/client/sfx/official/a.wav', [shaB]: '/ro/client/../secret.wav', [shaC]: '/ro/secret.wav' } }));
    const serve = createRblClientStatic({ publicRoot: root });
    const ask = async pathname => {
      const out = { status: null, body: undefined };
      out.result = await serve(pathname, { writeHead(status) { out.status = status; }, end(body) { out.body = body; } }, { method: 'GET', headers: {} }, {});
      return out;
    };
    const a = await ask(legacyUrl('data/wav/a.wav'));
    assert.deepEqual([a.result, a.status, a.body], [true, 200, wav]);
    const mine = await ask(legacyUrl('data/wav/own.wav'));
    assert.deepEqual([mine.result, mine.status, mine.body], [true, 200, own], 'an unshared sha still comes from obj/');
    for (const name of ['b', 'c']) assert.equal((await ask(legacyUrl(`data/wav/${name}.wav`))).result, false, `${name}: a shared url outside /ro/client/ or with .. names no file`);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
