// G8L-211 gap 20: the guardian follows the hero in Legacy's screen (DECISIONS 11/04 18:09 Q4: a paperdoll at half the player's size, walking,
// following, on by default, no switch). Rule: where Legacy's screen is the eye's scene and the lobby names a guardian the roster has a paperdoll
// for, that guardian is one more Legacy Entity at half size that follows the hero and that nothing can pick; every file Legacy asks for
// for it is in the tree; with no such guardian, or no Legacy screen, nothing changes.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { createRblClientStatic, rblKey, rblKeyOfPath } from '../ops/ro-stack/dashboard/rbl-client-static.mjs';
import { actBytes, sampleSprite, sprBytes } from './lib/odin-fx-k6a-files.mjs';
import { RECORD_PATH, sha256 } from './lib/odin-rbl-assets.mjs';
import { bodyPath } from './lib/odin-rbl-closure.mjs';
import { guardianPalette, readFirstLayers, readSpr } from './lib/odin-rbl-guardian-pal.mjs';
import { DB, tables } from './lib/odin-rbl-paperdoll.mjs';
import { SPECS_PATH } from './lib/odin-rbl-guardians.mjs';

const repo = join(import.meta.dirname, '..');
const DASH = join(repo, 'ops/ro-stack/dashboard');
const readJson = path => JSON.parse(readFileSync(join(repo, path), 'utf8'));
const record = readJson(RECORD_PATH);
const specs = readJson(SPECS_PATH);

void test('the guardian palette is the roster\'s custom_pal: the clothes groups of the job\'s own palettes take the three colours, by how much of the stand frame they cover', () => {
  // Expected values: render.py custom_pal's own shade/L/hx run on this same data (ghost-island-research roster/render.py:11-45).
  const color = { 16: [200, 40, 40], 17: [160, 30, 30], 18: [120, 20, 20], 19: [80, 10, 10], 40: [30, 40, 200], 41: [25, 30, 160], 42: [20, 25, 120],
    43: [10, 15, 80], 64: [230, 230, 230], 65: [210, 210, 210] };
  const palette = Array.from({ length: 256 }, (_, i) => [...(color[i] ?? [i ? 1 : 0, i ? 1 : 0, i]), 0]);
  const pixels = [...Array(30).fill(16), ...Array(10).fill(17), ...Array(5).fill(18), ...Array(5).fill(19), ...Array(10).fill(40), ...Array(5).fill(41),
    ...Array(3).fill(42), ...Array(2).fill(43), 0, 0, 0];
  const spr = readSpr(Buffer.from(sprBytes({ indexed: [{ width: pixels.length, height: 1, pixels }], palette })));
  const layers = readFirstLayers(Buffer.from(actBytes({ actions: [{ animations: [[{ x: 0, y: 0, index: 0 }]] }] })));
  const original = base => Buffer.from(palette.flatMap((c, i) => (color[i] ? c.slice(0, 3).map(v => (i === base ? v : (v + 7 * (base + 1)) & 255)).concat(0) : c)));
  const pals = [original(-1), original(0), original(1)];
  const out = guardianPalette({ spr, layers, pals, colors: ['#6a3fa0', '#f2eefa', '#d8b35a'] });
  const at = i => [...out.subarray(i * 4, i * 4 + 3)];
  const expected = { 16: [142, 110, 183], 17: [118, 78, 167], 18: [89, 52, 134], 19: [55, 32, 83], 40: [254, 254, 254], 41: [254, 254, 254],
    42: [216, 212, 223], 43: [131, 129, 135], 64: [230, 230, 230], 65: [210, 210, 210] };
  for (const [i, rgb] of Object.entries(expected)) assert.deepEqual(at(Number(i)), rgb, `index ${i}`);
  assert.equal(out.length, 1024);
  assert.deepEqual([...out.subarray(0, 4)], [0, 0, 0, 0], 'the rest of the sprite\'s own palette stays');
});

void test('every lobby guardian the roster has a paperdoll for is in the deployed tree whole, by Legacy\'s own path rules; the others are named and not drawn', () => {
  const layout = readJson('ops/ro-stack/dashboard/lobby-showcase-layout.json');
  const members = [...layout.lobbyGroupsBatch2, ...layout.lobbyGroups].flatMap(group => group.members);
  // G8L-211 11/30: no lobby version is left without a paperdoll spec.
  assert.deepEqual(members.filter(id => !specs.versions[id]), [], 'every lobby version has a paperdoll spec');
  assert.deepEqual(specs.noSpec, [], 'no lobby version is listed as not drawn');
  for (const [id, key] of Object.entries(specs.versions)) assert.ok(specs.specs[key], `${id} -> ${key}`);
  assert.equal(Object.keys(specs.specs).length, 66, 'the roster: 32 guardians, 18 heroes and the 16 lobby versions added 11/30');
  const guardians = record.guardians;
  assert.deepEqual(guardians.versions, specs.versions);
  const have = new Set(record.files.map(file => file.key));
  // The name rows Legacy lacks, as the stage installs them.
  for (const [id, name] of Object.entries(guardians.names.hat)) tables.HatTable[id] = name;
  for (const [id, name] of Object.entries(guardians.names.robe)) tables.RobeTable[id] = name;
  for (const [id, name] of Object.entries(guardians.names.job)) tables.ClassTable[id] = tables.PaletteTable[id] = name;
  const missing = [];
  const need = key => { if (!have.has(rblKey(key))) missing.push(key); };
  for (const [versionKey, { look }] of Object.entries(guardians.looks)) {
    const spec = specs.specs[versionKey];
    for (const ext of ['spr', 'act']) {
      need(`${bodyPath(look.job, 0)}.${ext}`);
      need(`data/sprite/\xc0\xce\xb0\xa3\xc1\xb7/\xb8\xd3\xb8\xae\xc5\xeb/\xbf\xa9/${tables.HairIndexTable[0][look.head] || look.head}_\xbf\xa9.${ext}`);
      for (const hat of [look.accessory, look.accessory2, look.accessory3]) if (hat) need(`${DB.getHatPath(hat, 0)}.${ext}`);
    }
    if (look.headpalette) need(DB.getHeadPalPath(look.head, look.headpalette, look.job, 0));
    if (look.bodypalette) need(DB.getBodyPalPath(look.job, look.bodypalette, 0));
    assert.equal(Boolean(look.bodypalette), Boolean(spec.colors), `${versionKey}: a palette exactly when the roster gives colours`);
    if (look.robe) {
      need(`${DB.getRobePath(look.robe, look.job, 0)}.act`);
      // The robe's sprite is the job's own or the folder's single one; the tree holds whichever the client has.
      assert.ok(have.has(rblKey(`${DB.getRobePath(look.robe, look.job, 0)}.spr`)) || have.has(rblKey(`${DB.getRobePathNoSex(look.robe, look.job, 0)}.spr`)), `${versionKey}: robe sprite`);
    } else assert.deepEqual(spec.robe ?? [], [], `${versionKey}: a robe exactly when the roster gives one`);
  }
  assert.deepEqual(missing, [], 'every file Legacy asks for a guardian is in the tree');
  assert.equal(record.guardians.generated.length, Object.values(guardians.looks).filter(row => row.look.bodypalette).length);
  for (const key of record.guardians.generated) assert.ok(have.has(key), key);
  // Reserved ids stay far from Legacy's own.
  for (const id of [...Object.keys(guardians.names.hat), ...Object.keys(guardians.names.robe)]) assert.ok(Number(id) >= 900000, id);
});

const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript' };
const put = (root, rel, bytes) => { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), bytes); };
const PAGE = `<!doctype html><meta charset="utf-8"><body><div id="slot"></div><script type="module">
const out = window.__out = { done: false };
try {
  const V = '/vendor/rbl/';
  const { createRblStage } = await import('/odin-rbl-stage.mjs');
  const { default: MapRenderer } = await import(V + 'Renderer/MapRenderer.js');
  const { default: Renderer } = await import(V + 'Renderer/Renderer.js');
  const { default: EntityManager } = await import(V + 'Renderer/EntityManager.js');
  const { default: Session } = await import(V + 'Engine/SessionStorage.js');
  const { default: Camera } = await import(V + 'Renderer/Camera.js');
  const { default: SpriteRenderer } = await import(V + 'Renderer/SpriteRenderer.js');
  const { default: Mouse } = await import(V + '__stubs__/Controls/MouseEventHandler.js');
  const { default: HatTable } = await import(V + 'DB/Items/HatTable.js');
  const index = await (await fetch('/ro/client/rbl/index.json')).json();
  let choice = null;
  const stage = createRblStage({ scope: index.scope, guardians: index.guardians, guardian: () => choice, selfLook: () => ({ sex: 1, hair: 2 }) });
  document.getElementById('slot').append(stage.canvas);
  stage.size(640, 360, 1, 320, 180);
  const self = { id: 10, kd: 'pc', cls: 0, x: 170, y: 370, dir: 0, st: 0, spd: 150, opt: 0, lv: 9 };
  // A session as the eye runs it: the base enters, and the map's arrival is Legacy's onLoad (the map itself is held back by the route).
  const enter = pick => {
    choice = pick;
    const feed = stage.open();
    feed.feed(undefined, { k: 'base', map: 'prt_fild08', self });
    MapRenderer.onLoad();
    return feed;
  };
  const gid = '10_GUARDIAN';
  const state = () => ({ follower: stage.diagnostics().follower, entity: EntityManager.get(gid) !== null && EntityManager.get(gid) !== undefined });
  let feed = enter(null);
  out.noChoice = state();
  feed.close();
  feed = enter('nobody:v0'); // a version the lobby does not know (every lobby version has a spec since 11/30)
  out.noSpec = state();
  feed.close();

  const version = 'pride:v1';
  feed = enter(version);
  const hero = Session.Entity, guardian = EntityManager.get(gid);
  const fields = ['job', 'sex', 'head', 'weapon', 'shield', 'accessory', 'accessory2', 'accessory3', 'headpalette', 'bodypalette', 'robe'];
  out.entered = { ...state(), type: guardian.objecttype, sizes: [guardian.xSize, guardian.ySize], hero: [hero.xSize, hero.ySize],
    look: fields.map(key => guardian[key]), reserved: Object.entries(index.guardians.names.hat).every(([id, name]) => HatTable[id] === name) };
  // Legacy's renderer draws the map's entities (EntityManager.render), as MapRenderer does each frame.
  const gl = Renderer.getContext();
  SpriteRenderer.init(gl);
  const drawn = new Set();
  for (const entity of [hero, guardian]) {
    const draw = entity.renderLayer;
    entity.renderLayer = function (layer, spr, pal, size, pos, type, ...rest) {
      draw.call(this, layer, spr, pal, size, pos, type, ...rest);
      if (layer.index >= 0) drawn.add(this.GID + ':' + type);
    };
  }
  const frames = async until => {
    const end = performance.now() + 20000;
    do {
      await new Promise(requestAnimationFrame);
      Camera.update(Date.now()); // as MapRenderer.render: the camera looks at the hero
      EntityManager.render(gl, Camera.modelView, Camera.projection, { use: false, near: 0, far: 1, color: [0, 0, 0] }, false);
    } while (!until() && performance.now() < end);
    return until();
  };
  await frames(() => drawn.has('10:body') && drawn.has(gid + ':body'));
  out.drawn = { hero: drawn.has('10:body'), guardian: drawn.has(gid + ':body') };
  // It follows: the hero is put six cells away (as a finished walk leaves it), and the guardian comes within the follow range.
  const apart = () => Math.hypot(guardian.position[0] - hero.position[0], guardian.position[1] - hero.position[1]);
  hero.position[0] += 6;
  out.follow = { before: apart() };
  await frames(() => apart() < 3.5);
  out.follow.after = apart();
  // Nothing in the eye picks it: the same mouse scan that finds the hero never gives the guardian.
  const picked = new Set();
  for (let x = 0; x < innerWidth; x += 6) for (let y = 0; y < innerHeight; y += 6) {
    Mouse.screen = { x, y };
    const entity = EntityManager.intersect();
    if (entity) picked.add(String(entity.GID));
  }
  out.picked = [...picked];
  out.rects = [hero, guardian].map(e => [e.boundingRect.x1, e.boundingRect.y1, e.boundingRect.x2, e.boundingRect.y2, e.hideEntity, e.effectColor[3]]);
  // Far away (a teleport): put beside the hero at once.
  hero.position[0] += 40;
  await frames(() => apart() < 3.5);
  out.snapped = apart();
  feed.close();
  out.closed = state();
} catch (error) { out.error = String(error?.stack ?? error); }
out.done = true;
</script>`;

// Each mutant removes one behaviour; the scenario must then fail its own checks.
const MUTANTS = {
  noGuardian: ['EntityManager.add(guardian);', '', /GUARDIAN|reading|follower/],
  fullSize: ['export const GUARDIAN_SIZE = 2.5;', 'export const GUARDIAN_SIZE = 5;', /half the hero/],
  noFollow: ['    follow(this, guardian, state);', '', /it follows/],
  pickable: ['  unpickable(guardian);', '', /cannot be picked/],
};

function checkScenario(out, errors) {
  assert.equal(out.error, undefined, out.error);
  assert.deepEqual(errors, []);
  assert.deepEqual(out.noChoice, { follower: null, entity: false }, 'no guardian chosen: nothing is added');
  assert.deepEqual(out.noSpec, { follower: null, entity: false }, 'a version with no spec: nothing is drawn');
  const look = record.guardians.looks.pride.look;
  assert.deepEqual(out.entered.look, [look.job, 0, look.head, 0, 0, look.accessory, look.accessory2, look.accessory3, look.headpalette, look.bodypalette, look.robe],
    'the roster\'s appearance');
  assert.equal(out.entered.type, 0, 'a player entity');
  assert.equal(out.entered.follower, '10_GUARDIAN');
  assert.deepEqual(out.entered.sizes, [out.entered.hero[0] / 2, out.entered.hero[1] / 2], 'half the hero\'s Legacy size');
  assert.equal(out.entered.reserved, true, 'the costume names Legacy lacks are in its tables');
  assert.deepEqual(out.drawn, { hero: true, guardian: true }, 'Legacy draws it');
  assert.ok(!out.picked.includes('10_GUARDIAN'), 'the guardian cannot be picked');
  assert.ok(out.picked.includes('10'), 'the scan finds the hero (the scan can pick) ' + JSON.stringify(out.rects));
  assert.ok(out.follow.before >= 5 && out.follow.after < 3.5, `it follows: ${JSON.stringify(out.follow)}`);
  assert.ok(out.snapped < 3.5, 'far away it is put beside the hero');
  assert.deepEqual(out.closed, { follower: null, entity: false }, 'closing the eye takes it away');
}

async function runScenario(browser, server, mutant) {
  const page = await browser.newPage();
  try {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    if (mutant) {
      const source = readFileSync(join(DASH, 'odin-rbl-stage.mjs'), 'utf8');
      const [from, to] = MUTANTS[mutant];
      assert.equal(source.split(from).length, 2, `mutation anchor ${mutant}`);
      await page.route('**/odin-rbl-stage.mjs', route => route.fulfill({ contentType: 'text/javascript', body: source.replace(from, to) }));
    }
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const out = await (await page.waitForFunction(() => window.__out?.done && window.__out, null, { timeout: 120000 })).jsonValue();
    return { out, errors };
  } finally { await page.close(); }
}

void test('browser: the guardian is a half-size Legacy entity that follows the hero and cannot be picked; each missing behaviour is caught', { timeout: 600000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'g211-rbl-guardian-'));
  const asked = new Set(), absent = new Set(), hung = [];
  try {
    const { spr } = sampleSprite();
    // Every action and direction Legacy picks (idle, walk) has the same four frames of one layer.
    const act = actBytes({ actions: Array.from({ length: 40 }, () => ({ animations: Array.from({ length: 4 }, () => [{ x: 0, y: 0, index: 0 }]) })), sounds: 0 });
    const pal = Buffer.alloc(1024, 128);
    const bytes = { '.spr': spr, '.act': act, '.pal': pal };
    const files = {};
    for (const [ext, content] of Object.entries(bytes)) put(root, `ro/client/rbl/obj/${sha256(content)}.bin`, content);
    for (const { key } of record.files) {
      const ext = extname(key);
      if (/^data\/(sprite|palette)\//.test(key) && bytes[ext]) files[key] = sha256(bytes[ext]);
    }
    const scope = { maps: ['prt_fild08'], jobs: [0], sexes: [0, 1], hairs: [0, 1, 2] };
    put(root, 'ro/client/rbl/index.json', JSON.stringify({ scope, files, guardians: record.guardians }));
    const serveRbl = createRblClientStatic({ publicRoot: root });
    const server = createServer(async (req, res) => {
      const url = new URL(req.url, 'http://x');
      if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
      if (url.pathname === '/ro/client/rbl/index.json') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(readFileSync(join(root, 'ro/client/rbl/index.json'))); return; }
      const key = rblKeyOfPath(url.pathname);
      if (key === 'data/prt_fild08.rsw') { hung.push(res); return; } // the map never arrives: the stage stays loading, the scenario calls onLoad
      if (key !== null) { asked.add(key); if (!(key in files)) absent.add(key); }
      const ours = await serveRbl(url.pathname, res, req, {});
      if (ours === false) { res.writeHead(404); res.end(); return; }
      if (ours) return;
      const file = resolve(DASH, `.${decodeURIComponent(url.pathname)}`);
      if (!file.startsWith(DASH) || !TYPES[extname(file)]) { res.writeHead(404); res.end(); return; }
      try { const body = readFileSync(file); res.writeHead(200, { 'content-type': TYPES[extname(file)] }); res.end(body); } catch { res.writeHead(404); res.end(); }
    });
    await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
    const browser = await chromium.launch({ headless: true });
    try {
      const real = await runScenario(browser, server, null);
      checkScenario(real.out, real.errors);
      // Everything Legacy asked for the guardian is in the tree (the sample bytes stand in for the client's).
      const guardianKeys = [...asked].filter(key => /(c_ra_hair_wh|c_garnet_tiara|c_divine_phoenix)/.test(key) || key.includes('\xb0\xf8\xc0\xdb\xbb\xf6'));
      assert.ok(guardianKeys.length >= 4, `Legacy asked for the guardian's costume files: ${guardianKeys}`);
      // (Legacy asks a robe's sprite at the job's own path first and falls back to the folder's single one: EntityView.js:914-924.)
      const robeAtJobPath = /^data\/sprite\/\xb7\xce\xba\xea\/[^/]+\/\xbf\xa9\/[^/]+\.spr$/;
      assert.deepEqual([...absent].filter(key => !/shadow|\.wav$|\.pal$/.test(key) && !robeAtJobPath.test(key)), [], 'Legacy asked for nothing the tree lacks');
      for (const mutant of Object.keys(MUTANTS)) {
        const run = await runScenario(browser, server, mutant);
        assert.throws(() => checkScenario(run.out, run.errors), { message: MUTANTS[mutant][2] }, `mutant ${mutant} must fail the scenario`);
      }
    } finally {
      await browser.close();
      for (const res of hung) res.destroy();
      await new Promise(ok => server.close(ok));
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
