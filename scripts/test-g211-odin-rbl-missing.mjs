// G8L-211 A1 R3 (user 12/02: the self-written eye is retired, a missing piece never breaks the eye): Legacy is the eye's only scene; a piece the
// tree lacks is handled as Legacy handles it and counted once by what it was (odin-rbl-stage countMissing -> diagnose, app.js -> BROWSER_RENDER_HEALTH):
//   a layer: skipped (Renderer/Entity/EntityRender.js:789 `if (!spr || !act) return`); a palette: the sprite's own (EntityRender.js:792);
//   a monster sprite the record lists absent: Legacy's stand-in, the Poring (Renderer/Entity/EntityView.js:43-45 GR2_FALLBACK_JOB);
//   a map the tree lacks or cannot load: the stage leaves Legacy's map (no MapRenderer.js:600-603 error box), the eye shows 地圖準備中.
// One case per kind, each a tree without that kind's files; the page draws hero and monster frames and must raise no page error.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { rblKey, rblKeyOfPath } from '../ops/ro-stack/dashboard/rbl-client-static.mjs';
import { actBytes, sampleSprite } from './lib/odin-fx-k6a-files.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const repo = join(import.meta.dirname, '..');
const DASH = join(repo, 'ops/ro-stack/dashboard');
// The hero: Swordman, male, hair 7 (Legacy hair index), dagger + Guard, Valkyrie Circlet, Angel Ribbon Wing, colours 2/2 (the assets test's tuple).
const HERO = [1, 3, 1, 1, 0, 940, 0, 2, 2, 42, 1, 0];
// Legacy's names for those layers (cp949 bytes as latin1), by kind.
const K = s => rblKey(s);
const FILES = {
  body: ['data/sprite/\xc0\xce\xb0\xa3\xc1\xb7/\xb8\xf6\xc5\xeb/\xb3\xb2/\xb0\xcb\xbb\xe7_\xb3\xb2'],
  head: ['data/sprite/\xc0\xce\xb0\xa3\xc1\xb7/\xb8\xd3\xb8\xae\xc5\xeb/\xb3\xb2/7_\xb3\xb2'],
  weapon: ['data/sprite/\xc0\xce\xb0\xa3\xc1\xb7/\xb0\xcb\xbb\xe7/\xb0\xcb\xbb\xe7_\xb3\xb2_\xb4\xdc\xb0\xcb'],
  shield: ['data/sprite/\xb9\xe6\xc6\xd0/\xb0\xcb\xbb\xe7/\xb0\xcb\xbb\xe7_\xb3\xb2_\xb0\xa1\xb5\xe5'],
  hat: ['data/sprite/\xbe\xc7\xbc\xbc\xbb\xe7\xb8\xae/\xb3\xb2/\xb3\xb2_\xb9\xdf\xc5\xb0\xb8\xae\xc0\xc7\xbc\xad\xc5\xac\xb8\xb4'],
  monster: ['data/sprite/\xb8\xf3\xbd\xba\xc5\xcd/poring'],
};
const ROBE = ['data/sprite/\xb7\xce\xba\xea/AngelRibbonWing/\xb3\xb2/\xb0\xcb\xbb\xe7_\xb3\xb2']; // 로브/AngelRibbonWing/남/검사_남 (DB.getRobePath)
const PALETTES = ['data/palette/\xb8\xd3\xb8\xae/\xb8\xd3\xb8\xae7_\xb3\xb2_2.pal', 'data/palette/\xb8\xf6/\xb0\xcb\xbb\xe7_\xb3\xb2_2.pal'];
const keysOf = kind => kind === 'palette' ? PALETTES.map(K) : (kind === 'robe' ? ROBE : FILES[kind] ?? []).flatMap(path => [K(`${path}.spr`), K(`${path}.act`)]);
const KINDS = ['body', 'head', 'hat', 'weapon', 'shield', 'robe', 'palette', 'monster', 'map'];
// What else Legacy asks for this hero, in every case: the shadow (EntityRender.js renderShadow) and the dagger's swing light (인간족/검사/검사_남_단검_검광,
// EntityView.js:880 DB.getWeaponTrail); Entity.js:242 loads the shadow. Served, so only the kind a case takes away is missing.
const ALWAYS = ['data/sprite/shadow', 'data/sprite/\xc0\xce\xb0\xa3\xc1\xb7/\xb0\xcb\xbb\xe7/\xb0\xcb\xbb\xe7_\xb3\xb2_\xb4\xdc\xb0\xcb_\xb0\xcb\xb1\xa4'].flatMap(path => [K(`${path}.spr`), K(`${path}.act`)]);
const ALL = new Set([...KINDS.flatMap(keysOf), ...ALWAYS]);

const PAGE = kind => `<!doctype html><meta charset="utf-8"><body><div id="slot"></div><script type="module">
const out = window.__out = { done: false, diagnosed: [] };
try {
  const { createRblStage, STAND_IN_JOB } = await import('/odin-rbl-stage.mjs');
  const V = '/vendor/rbl/';
  const { default: MapRenderer } = await import(V + 'Renderer/MapRenderer.js');
  const { default: EntityManager } = await import(V + 'Renderer/EntityManager.js');
  const { default: Renderer } = await import(V + 'Renderer/Renderer.js');
  const { default: Camera } = await import(V + 'Renderer/Camera.js');
  const { default: Session } = await import(V + 'Engine/SessionStorage.js');
  const { default: Memory } = await import(V + 'Core/MemoryManager.js');
  const answered = new Set(), set = Memory.set; // every file Legacy asked has an answer here, loaded or failed (Core/Client.js -> Memory.set)
  Memory.set = (name, data, error) => { answered.add(name); return set(name, data, error); };
  // mobsAbsent: 1113 (Drops) has no sprite in this tree; the record says so, the stage draws the stand-in.
  // alias: a copy map (resnametable, scope.json mapAlias) whose files are the original's; the stage hands the rows to Legacy's thread at boot.
  const MAP = ['alias', 'shift'].includes(${JSON.stringify(kind)}) ? 'prt_fild08x' : 'prt_fild08';
  const scope = { maps: [MAP], mobsAbsent: [1113] }, mapAlias = { 'prt_fild08x.rsw': 'prt_fild08.rsw', 'prt_fild08x.gnd': 'prt_fild08.gnd', 'prt_fild08x.gat': 'prt_fild08.gat' };
  const stage = createRblStage({ scope, mapAlias, diagnose: (k, file) => { out.diagnosed.push(k); (out.files ??= []).push(k + ' ' + file); } });
  document.getElementById('slot').append(stage.canvas);
  stage.size(320, 240, 1, 160, 120);
  const self = { id: 10, kd: 'pc', cls: 1, x: 170, y: 370, dir: 0, st: 0, spd: 150, opt: 0, lv: 9, look: ${JSON.stringify(HERO)} };
  const feed = stage.open();
  if (${JSON.stringify(kind)} === 'shift') {
    feed.feed(undefined, { k: 'base', map: MAP, self });
    out.heroEntering = Array.from(Session.Entity.position.slice(0, 2)); // set at the base frame, before the map loads
    MapRenderer.onLoad();
    out.hero =Array.from(Session.Entity.position.slice(0, 2));
    feed.feed({ e: 'in', at: Date.now(), id: 20, kd: 'mob', cls: 1002, x: 172, y: 371, dir: 4, st: 0, spd: 200, opt: 0, lv: 3, src: 'sight' });
    out.mob = Array.from(EntityManager.get(20).position.slice(0, 2));
    feed.feed({ e: 'stop', at: Date.now(), id: 20, x: 173, y: 372 });
    out.stopped = Array.from(EntityManager.get(20).position.slice(0, 2));
  } else if (${JSON.stringify(kind)} === 'map') {
    feed.feed(undefined, { k: 'base', map: 'prontera', self }); // a map the tree does not hold
    out.uncovered = stage.active();
    feed.feed(undefined, { k: 'base', map: 'prt_fild08', self }); // a map it names whose files are not there: the load fails
    const end = performance.now() + 30000;
    while (stage.active() && performance.now() < end) await new Promise(r => setTimeout(r, 50));
    out.failed = { active: stage.active(), failure: stage.diagnostics().failure !== null };
  } else {
    feed.feed(undefined, { k: 'base', map: MAP, self });
    MapRenderer.onLoad(); // the map's load is stood in for (its request is held by the route): the hero and the units take their place
    feed.feed({ e: 'in', at: Date.now(), id: 20, kd: 'mob', cls: 1002, x: 172, y: 371, dir: 4, st: 0, spd: 200, opt: 0, lv: 3, src: 'sight' });
    feed.feed({ e: 'in', at: Date.now(), id: 21, kd: 'mob', cls: 1113, x: 168, y: 371, dir: 4, st: 0, spd: 200, opt: 0, lv: 3, src: 'sight' });
    out.standIn = [EntityManager.get(21)?.files?.body?.spr ?? null, EntityManager.get(20)?.files?.body?.spr ?? null];
    // Legacy's entity pass, frame after frame, until every layer file it asked for has an answer (loaded or failed).
    const { default: SpriteRenderer } = await import(V + 'Renderer/SpriteRenderer.js');
    const { default: EntityComposer } = await import(V + 'Renderer/Entity/EntityComposer.js');
    const { mat4 } = (await import(V + 'Utils/gl-matrix.js')).default;
    const gl = Renderer.getContext(), view = mat4.create();
    mat4.translate(view, view, [-170, -370, -20]);
    SpriteRenderer.init(gl);
    const entities = [Session.Entity, EntityManager.get(20), EntityManager.get(21)];
    const files = () => entities.flatMap(e => Object.values(e.files ?? {}).flatMap(f => [f?.spr, f?.act, f?.pal])).filter(Boolean);
    const end = performance.now() + 20000;
    let frames = 0;
    do {
      await new Promise(requestAnimationFrame);
      SpriteRenderer.bind3DContext(gl, view, Camera.projection, { use: false, near: 0, far: 1, color: [0, 0, 0] });
      SpriteRenderer.beginBatch(gl);
      try { for (const entity of entities) entity.renderEntity(); } finally { SpriteRenderer.endBatch(); EntityComposer.endFrame(gl); SpriteRenderer.unbind(gl); }
      frames++;
    } while ((frames < 5 || files().some(name => !answered.has(name))) && performance.now() < end);
    out.frames = frames;
    out.active = stage.active();
    out.standInJob = STAND_IN_JOB;
  }
  out.missing = stage.diagnostics().missing;
  feed.close();
  out.closed = stage.active();
} catch (error) { out.error = String(error?.stack ?? error); }
out.done = true;
</script>`;

const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript' };
async function run(kind) {
  const lacking = new Set(keysOf(kind));
  const { spr } = sampleSprite();
  // 13 actions x 8 directions, as a player's ACT has (Legacy reads act.actions[action * 8 + direction]), each with 4 frames: a standing body's frame
  // is its head turn (EntityRender.js:949-958), as in test-g211-odin-full-cover.mjs.
  const act = actBytes({ actions: Array.from({ length: 104 }, () => ({ animations: Array.from({ length: 4 }, () => [{ x: 0, y: 0, index: 0 }]) })), sounds: 0 });
  const pal = Buffer.alloc(1024, 128);
  const asked = new Set();
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE(kind)); return; }
    const key = rblKeyOfPath(url.pathname);
    if (key !== null) {
      asked.add(key);
      if (/^data\/prt_fild08\.(rsw|gnd|gat)$/.test(key) && kind !== 'map') return; // held: the page stands in for the map's load
      if (!ALL.has(key) || lacking.has(key)) { res.writeHead(404); res.end(); return; }
      const bytes = key.endsWith('.spr') ? spr : key.endsWith('.act') ? act : pal;
      res.writeHead(200, { 'content-type': 'application/octet-stream' }); res.end(bytes); return;
    }
    const file = resolve(DASH, `.${decodeURIComponent(url.pathname)}`);
    if (!file.startsWith(DASH) || !TYPES[extname(file)]) { res.writeHead(404); res.end(); return; }
    try { const body = readFileSync(file); res.writeHead(200, { 'content-type': TYPES[extname(file)] }); res.end(body); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
  const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const out = await (await page.waitForFunction(() => window.__out?.done && window.__out, null, { timeout: 90000 })).jsonValue();
    return { out, errors, asked };
  } finally {
    await browser.close();
    server.closeAllConnections?.();
    await new Promise(ok => server.close(ok));
  }
}

for (const kind of KINDS) {
  void test(`browser: the tree without its ${kind} files: the eye does not break, nothing throws, and each missing ${kind} piece is counted once and reported`, { timeout: 150000 }, async () => {
    const { out, errors, asked } = await run(kind);
    assert.equal(out.error, undefined, out.error);
    assert.deepEqual(errors, [], 'pageErrors 0');
    assert.equal(out.closed, false, 'closing the eye leaves Legacy\'s map');
    const lacking = keysOf(kind);
    if (kind === 'map') {
      assert.equal(out.uncovered, false, 'a map the tree lacks is not entered (地圖準備中)');
      assert.deepEqual(out.failed, { active: false, failure: true }, 'a map whose files fail to load is left, not shown as an error box');
      assert.equal(out.missing.map, 2, 'both counted');
      assert.deepEqual(out.diagnosed, ['map', 'map'], `and reported once each ${JSON.stringify(out.files)}`);
      return;
    }
    assert.equal(out.active, true, 'the hero\'s map stays Legacy\'s scene');
    for (const key of lacking) assert.ok(asked.has(key), `Legacy asked for ${key}`);
    // The stand-in: 1113 is drawn as the Poring (its body file is the Poring's), counted as a missing monster; the Poring itself is 1002.
    assert.equal(out.standIn[0], out.standIn[1], 'the absent monster wears the stand-in\'s sprite');
    // Each lacking file once, and always the stand-in note for 1113; without the monster files the Poring's own spr + act are missing too; a robe
    // whose job sprite fails is asked once more by its own name (EntityView.js:915 DB.getRobePathNoSex), which this tree lacks as well.
    const counted = Object.fromEntries(Object.entries(out.missing).filter(([, n]) => n > 0));
    assert.deepEqual(counted, kind === 'palette' ? { palette: 2, monster: 1 } : kind === 'monster' ? { monster: 3 } : kind === 'robe' ? { robe: 3, monster: 1 } : { [kind]: 2, monster: 1 },
      `missing counts ${JSON.stringify(out.missing)} ${JSON.stringify(out.files)}`);
    const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    assert.deepEqual([...out.diagnosed].sort(byName), Object.entries(counted).flatMap(([k, n]) => Array(n).fill(k)).sort(byName), 'each reported once');
  });
}

void test('a tree with every file: nothing is counted missing but the record\'s own absent monster', { timeout: 150000 }, async () => {
  const { out, errors } = await run('none');
  assert.equal(out.error, undefined, out.error);
  assert.deepEqual(errors, []);
  assert.deepEqual(out.missing, { monster: 1 });
});

// R3: a map the client keeps as a copy of another (data/resnametable.txt) reads the original's files, as Legacy does (GameEngine.js:98 ->
// MapLoader.js:292-296): the stage hands scope.json's mapAlias to the thread at boot.
void test('browser: an alias map asks Legacy for the files of its original, never the alias name', { timeout: 150000 }, async () => {
  const { out, errors, asked } = await run('alias');
  assert.equal(out.error, undefined, out.error);
  assert.deepEqual(errors, []);
  assert.ok(asked.has('data/prt_fild08.rsw'), `the original is asked: ${[...asked].filter(key => key.endsWith('.rsw')).join(', ')}`);
  assert.equal(asked.has('data/prt_fild08x.rsw'), false, 'the alias name is never asked');
});

// hub-splendide (12/06): the hub is an alias of a whole original map (g8l_hub = splendide), so Legacy's entities stand on Native's own cells:
// no offset (the hub-jawaii window and its mapShift are retired). Expectation migrated from hero + (5, 7).
void test('browser: an alias map puts the hero and every entity on Native cells (no offset)', { timeout: 150000 }, async () => {
  const { out, errors } = await run('shift');
  assert.equal(out.error, undefined, out.error);
  assert.deepEqual(errors, []);
  assert.deepEqual(out.heroEntering, [170, 370], 'the hero where Native says, while the map loads');
  assert.deepEqual(out.hero, [170, 370], 'the hero where Native says');
  assert.deepEqual(out.mob, [172, 371], 'an entry where Native says');
  assert.deepEqual(out.stopped, [173, 372], 'a stop where Native says');
});

// The page (app.js loadOdinRblStage) hands the stage scope.json's top-level mapAlias, beside its scope (the generator writes it there).
void test('app.js hands the stage scope.json\'s mapAlias', () => {
  const load = playerPageSource().split('function loadOdinRblStage()')[1].split('\nfunction ')[0];
  assert.match(load, /createRblStage\(\{ scope: index\.scope, mapAlias: index\.mapAlias, tables: index\.tables,/);
  assert.doesNotMatch(load, /mapShift/);
});
