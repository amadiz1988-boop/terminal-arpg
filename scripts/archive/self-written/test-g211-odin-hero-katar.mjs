// G8L-211 odin-tiles-weapon (user 12/01: a Guillotine Cross with a katar, the Odin eye hero holds no weapon).
// Legacy draws a PC's weapon from its look's weapon view (DB/DBManager.js:2494-2532 getWeaponPath: data/sprite/인간족/<WeaponJobTable[job]>/
// <that>_<sex><WeaponTable[view]>), as a main layer at the body's origin (EntityRender.js:776-818 renderElement is_main: no anchor), after
// the head and hats (EntityRender.js:457-463). Here: the shipped manifest has that sheet for every job Legacy draws a katar on, Native's
// look.weapon (W-LOOK) picks it and no equipment list does, the eye draws it last, and the sheet puts the blade where the ACT puts it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import sharp from 'sharp';
import ts from 'typescript';
import { createLookAssets } from '../ops/ro-stack/ro-asset-resolver.mjs';
import { actBytes, sprBytes } from './lib/odin-fx-k6a-files.mjs';
import { createEntityStore } from '../ops/ro-stack/dashboard/odin-entities.js';
import { SELF, unit } from './lib/odin-entity-port-world.mjs';
import '../ops/ro-stack/dashboard/archive/self-written/odin-ground.js';
import './lib/odin-fx-fixture.mjs';

// The mutation table's mutant of a file this suite reads as text (app.js, ro-asset-resolver.js): in memory, never on disk.
const MUTANT = process.env.G211_HERO_KATAR_MUTANT ? JSON.parse(process.env.G211_HERO_KATAR_MUTANT) : null;
const read = (path) => {
  const source = readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  if (MUTANT?.file !== path) return source;
  const text = source.replaceAll('\r\n', '\n');
  if (text.split(MUTANT.from).length !== 2) throw Error(`MUTANT_ANCHOR ${MUTANT.id}`);
  return text.replace(MUTANT.from, () => MUTANT.to);
};
const manifest = JSON.parse(read('public/ro/client/showcase/manifest.json'));
// roBrowserLegacy 00018f7 DB/Jobs/WeaponJobTable.js:108-118 duplicateEntry(ASSASSIN, ASSASSIN_H, ..., GUILLOTINE_CROSS, ...): one sprite, 어세신.
const KATAR_KEYS = ['assassin', 'assassincross', 'guillotinecross'].flatMap((job) => [`${job}-male`, `${job}-female`]);

test('the manifest has the katar (view 16) for every job key Legacy draws it on, each action, no anchors (a main layer)', () => {
  const katar = manifest.equipment.weaponByView?.['16'];
  assert.deepEqual(Object.keys(katar ?? {}).sort(), [...KATAR_KEYS].sort());
  for (const key of KATAR_KEYS) {
    assert.ok(manifest.body[key], `${key} has a body`);
    for (const action of ['stand', 'walk', 'sit', 'attack', 'bowAttack']) {
      const sheet = katar[key][action];
      assert.match(sheet.src, new RegExp(`^/ro/client/showcase/equipment/view-16-weapon-assassin-${key.split('-')[1]}-${action}\\.png\\?v=[0-9a-f]{16}&b=\\d+$`), `${key} ${action}`);
      assert.deepEqual(sheet.frameCounts, manifest.body[key][action].frameCounts, `${key} ${action}: the weapon steps with the body`);
      assert.ok(sheet.anchors.flat().every((anchor) => anchor === null), `${key} ${action}: placed by the body's origin, not an anchor`);
    }
  }
});

async function resolver() {
  const ctx = vm.createContext({ console, Date, CommandTracking: { boundedAsset: (fn) => fn({ throwIfAborted() {} }) },
    fetch: async () => ({ ok: true, json: async () => ({ version: 'v1', indexes: { equipment: [], items: [] } }) }) });
  ctx.window = ctx;
  vm.runInContext(read('ops/ro-stack/dashboard/ro-asset-resolver.js'), ctx);
  ctx.roAssetResolver.configureLookAssets(createLookAssets);
  await ctx.roAssetResolver.load();
  return ctx.roAssetResolver;
}
const LOOK = { job: 4059, hair: 16, weapon: 16, shield: 0, headBottom: 0, headTop: 0, headMid: 0, hairColor: 0, clothesColor: 0, robe: 0, sex: 1, body: 0 };
test('W-LOOK: the hero\'s weapon layer is Native look.weapon\'s view, never the equipment list\'s', async () => {
  const api = await resolver(), katar = { slot: 'rightHand', itemId: 1250, weaponType: 'Katar' };
  for (const [sex, key] of [[1, 'guillotinecross-male'], [0, 'guillotinecross-female']]) {
    const { layers } = api.resolvePaperDoll({ character: { classId: 4059, look: { ...LOOK, sex } }, equipment: [] }, manifest);
    assert.equal(layers.weapon, manifest.equipment.weaponByView['16'][key], key);
  }
  // A katar in the list but no weapon in the look: nothing (the look is what the server shows; Legacy reads only it).
  assert.equal(api.resolvePaperDoll({ character: { classId: 4059, look: { ...LOOK, weapon: 0 } }, equipment: [katar] }, manifest).layers.weapon, null);
});

// The eye's hero, drawn with the recording canvas of tests/ops/odin-eye-fixture.ts.
function eyeFixture() {
  const out = { exports: {} };
  vm.runInNewContext(ts.transpileModule(read('tests/ops/odin-eye-fixture.ts'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText,
    { exports: out.exports, module: out });
  return out.exports.fixture();
}
test('the eye draws the weapon in front last, over hair and headgear (EntityRender.js:457), at the body\'s origin', () => {
  const p = eyeFixture();
  Object.assign(globalThis, p.globals, { Image: class { set src(value) { this.name = value; this.onload?.(); } get src() { return this.name; } } });
  const sheet = (name) => ({ src: `${name}`, backSrc: `${name}-back`, frontSrc: `${name}-front`, frameCounts: Array(8).fill(1), anchors: Array.from({ length: 8 }, () => [null]) });
  const layers = { body: { src: 'body', frameCounts: Array(8).fill(1), anchors: Array.from({ length: 8 }, () => [null]) }, hair: sheet('hair'), headTop: sheet('headTop'), weapon: sheet('weapon') };
  const hero = () => ({ manifest: { frameWidth: 96, frameHeight: 160, originX: 48, originY: 108 }, layers, anchorInto: (o) => { o.x = 0; o.y = 0; return o; } });
  const eye = globalThis.roOdinEye.mount({ ...p.options, ground: { draw: () => false, close() {} }, selfId: () => 10, observed: () => false, hero,
    live: () => ({ map: 'prt_fild08', playerX: 100, playerY: 100, monsters: [], players: [] }) });
  eye.open(false); for (let i = 0; i < 3; i++) p.step();
  const drawn = p.calls.filter(([op, args]) => op === 'drawImage' && typeof args[0]?.src === 'string');
  const last = drawn.slice(-7);
  assert.deepEqual(Array.from(last, ([, args]) => args[0].src), ['headTop-back', 'weapon-back', 'hair-back', 'body', 'hair-front', 'headTop-front', 'weapon-front'], 'one hero, back to front');
  assert.deepEqual(Array.from(last.at(-1)[1].slice(5, 7)), [-48, -108], 'the weapon sits on the body origin');
  eye.destroy?.();
});

// The sheet build on a katar shaped like the client's (어세신_남_카타르_카타르: one blade a frame, attack directions 0/1 and 6/7 mirrored),
// through the real build mode, a fake client extract and Legacy's two tables (their bytes as Legacy has them, EUC-KR in latin1).
test('the built katar sheet puts each blade where its ACT layer is, mirrored ones mirrored', { timeout: 120000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'katar-')), B = '\\', euckr = String.fromCharCode(190, 238, 188, 188, 189, 197); // 어세신
  try {
    // A 6x10 blade with a bright tip on its left column, so a mirror shows.
    const blade = { width: 6, height: 10, pixels: Array.from({ length: 60 }, (_, i) => (i % 6 === 0 ? 2 : 1)) };
    const at = [[-10, -55], [-9, -51], [-12, -54]], empty = { animations: [[{ x: 0, y: 0, index: -1 }]] };
    // R2: group 88 (ATTACK3) holds the blade 52 px right of the origin, past the 96-wide cell's 48 (the client's reaches 51.5 / 56).
    const actions = Array.from({ length: 104 }, (_, a) => (a >= 32 && a < 40 && [32, 33, 38, 39].includes(a)
      ? { animations: at.map(([x, y]) => [{ x: a >= 38 ? -x : x, y, index: 0, mirror: a >= 38 }]), delay: 100 }
      : a >= 88 && a < 96 ? { animations: [[{ x: 52, y: -40, index: 0 }], [{ x: -10, y: -55, index: 0 }]], delay: 100 } : empty));
    const palette = Array.from({ length: 256 }, (_, i) => (i === 2 ? [255, 0, 0, 0] : [0, 0, 255, 0]));
    const files = { act: actBytes({ actions }), spr: sprBytes({ indexed: [blade], palette }) };
    // The trail (_검광): a 40x10 arc 60 px left of the origin, in group 88 only.
    const arc = { width: 40, height: 10, pixels: Array(400).fill(1) };
    const trailFiles = { act: actBytes({ actions: Array.from({ length: 104 }, (_, a) => (a >= 88 && a < 96 ? { animations: [[{ x: -60, y: -60, index: 0 }]], delay: 100 } : empty)) }),
      spr: sprBytes({ indexed: [arc], palette }) };
    const client = join(dir, 'client'), rows = ['cp949_b64,utf8_path,safe_path,source,size,sha256,type,priority,variant,assumed_winner'];
    const { createHash } = await import('node:crypto');
    for (const [part, bytes] of [['', files], ['_검광', trailFiles]]) for (const sex of ['남', '여']) for (const ext of ['act', 'spr']) {
      const safe = `katar${part ? '-trail' : ''}-${sex === '남' ? 'm' : 'f'}.${ext}`;
      mkdirSync(join(client, 'extract', 'raw', 'data0'), { recursive: true });
      writeFileSync(join(client, 'extract', 'raw', 'data0', safe), bytes[ext]);
      rows.push(['x', ['data', 'sprite', '인간족', '어세신', `어세신_${sex}_카타르_카타르${part}.${ext}`].join(B), safe, 'data0.grf', bytes[ext].length,
        createHash('sha256').update(bytes[ext]).digest('hex'), ext, 0, 0, 1].join(','));
    }
    writeFileSync(join(client, 'MANIFEST.csv'), rows.join('\n'));
    const legacy = join(dir, 'legacy', 'src', 'DB');
    mkdirSync(join(legacy, 'Jobs'), { recursive: true }); mkdirSync(join(legacy, 'Items'), { recursive: true });
    writeFileSync(join(legacy, 'Jobs', 'WeaponJobTable.js'), `export default ${JSON.stringify({ 12: euckr, 4013: euckr, 4059: euckr })};`);
    writeFileSync(join(legacy, 'Items', 'WeaponTable.js'), `export default ${JSON.stringify({ 16: String.fromCharCode(95, 196, 171, 197, 184, 184, 163, 95, 196, 171, 197, 184, 184, 163) })};`); // _카타르_카타르
    // roBrowserLegacy DB/Items/WeaponTrailTable.js: KATAR '_카타르_카타르_검광' (EUC-KR in latin1)
    writeFileSync(join(legacy, 'Items', 'WeaponTrailTable.js'), `export default ${JSON.stringify({ 16: String.fromCharCode(95, 196, 171, 197, 184, 184, 163, 95, 196, 171, 197, 184, 184, 163, 95, 176, 203, 177, 164) })};`);
    const repo = join(dir, 'repo'), showcase = join(repo, 'public', 'ro', 'client', 'showcase');
    mkdirSync(showcase, { recursive: true }); mkdirSync(join(repo, 'docs', 'project-control'), { recursive: true });
    const counts = (n) => ({ frameCounts: Array(8).fill(n) });
    writeFileSync(join(showcase, 'manifest.json'), JSON.stringify({ body: { 'guillotinecross-male': { stand: counts(3) } }, equipment: {}, assetVersioning: { buildEpoch: 1 } }));
    execFileSync(process.execPath, [new URL('./build-ro-character-showcase.mjs', import.meta.url).pathname.replace(/^\/(\w:)/, '$1')], { cwd: repo,
      env: { ...process.env, RO_SHOWCASE_WEAPON_VIEW: '16', RO_CLIENT_FULL_ROOT: client, RO_ROBROWSER_ROOT: join(dir, 'legacy') }, stdio: 'pipe' });
    const built = JSON.parse(readFileSync(join(showcase, 'manifest.json'), 'utf8'));
    assert.deepEqual(Object.keys(built.equipment.weaponByView['16']), ['guillotinecross-male'], 'only a key with a body');
    const attack = built.equipment.weaponByView['16']['guillotinecross-male'].attack;
    assert.deepEqual(attack.frameCounts, [3, 3, 1, 1, 1, 1, 3, 3]);
    assert.ok(attack.anchors.flat().every((anchor) => anchor === null), 'the ACT anchors are not carried: a main layer sits on the body origin');
    const { data, info } = await sharp(join(showcase, 'equipment', 'view-16-weapon-assassin-male-attack.png')).raw().toBuffer({ resolveWithObject: true });
    const box = (fx, dy) => { // the opaque pixels of one cell, and where its red column is
      let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1, red = -1;
      for (let y = 0; y < 160; y++) for (let x = 0; x < 96; x++) {
        const i = ((dy * 160 + y) * info.width + fx * 96 + x) * 4;
        if (!data[i + 3]) continue;
        x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); if (data[i] > 200) red = x;
      }
      return { x0, y0, x1, y1, red };
    };
    for (const [direction, mirrored] of [[0, false], [1, false], [6, true], [7, true]]) at.forEach(([x, y], frame) => {
      const ax = mirrored ? -x : x, b = box(frame, direction);
      // buildSheet centres a layer on originX + x, originY + y (48, 108), as Legacy's SpriteRenderer centres it on the ACT position.
      assert.deepEqual([b.x0, b.y0, b.x1, b.y1], [48 + ax - 3, 108 + y - 5, 48 + ax + 2, 108 + y + 4], `direction ${direction} frame ${frame}`);
      assert.equal(b.red, mirrored ? b.x1 : b.x0, `direction ${direction} frame ${frame}: the tip on the ${mirrored ? 'right (mirrored)' : 'left'}`);
    });
    for (const direction of [2, 3, 4, 5]) assert.equal(box(0, direction).x1, -1, `direction ${direction}: no blade where the ACT has none`);
    // R2: ATTACK3's blade reaches past the shared cell: its sheet's cell is wider on the same origin and keeps the whole blade.
    const attack3 = built.equipment.weaponByView['16']['guillotinecross-male'].attack3;
    assert.ok(attack3.frameWidth >= 2 * (52 + 3) && attack3.originX === attack3.frameWidth / 2, `a cell for x 52 +- 3: ${attack3.frameWidth}`);
    const wide = await sharp(join(showcase, 'equipment', 'view-16-weapon-assassin-male-attack3.png')).raw().toBuffer({ resolveWithObject: true });
    assert.equal(wide.info.width, 2 * attack3.frameWidth, 'two frames of the wider cell');
    const span = (frame, direction) => { let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1;
      for (let y = 0; y < 160; y++) for (let x = 0; x < attack3.frameWidth; x++) if (wide.data[((direction * 160 + y) * wide.info.width + frame * attack3.frameWidth + x) * 4 + 3]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      return [x0, y0, x1, y1]; };
    for (let direction = 0; direction < 8; direction++) {
      assert.deepEqual(span(0, direction), [attack3.originX + 52 - 3, 108 - 40 - 5, attack3.originX + 52 + 2, 108 - 40 + 4], `ATTACK3 direction ${direction}: whole blade at x 52`);
      assert.deepEqual(span(1, direction), [attack3.originX - 10 - 3, 108 - 55 - 5, attack3.originX - 10 + 2, 108 - 55 + 4], `ATTACK3 direction ${direction} frame 1`);
    }
    assert.equal(built.equipment.weaponByView['16']['guillotinecross-male'].attack.frameWidth, undefined, 'a sheet that fits keeps the shared cell');
    // The trail: its own main layer, only the group its ACT draws in, whole.
    const trail = built.equipment.weaponTrailByView['16']['guillotinecross-male'];
    assert.deepEqual(Object.keys(trail), ['attack3']);
    assert.ok(trail.attack3.frameWidth >= 2 * (60 + 20) && trail.attack3.anchors.flat().every((anchor) => anchor === null));
    const arcPng = await sharp(join(showcase, 'equipment', 'view-16-weapon-assassin-male-trail-attack3.png')).raw().toBuffer({ resolveWithObject: true });
    let arcPixels = 0; for (let i = 3; i < arcPng.data.length; i += 4) if (arcPng.data[i]) arcPixels++;
    assert.equal(arcPixels, 8 * 400, 'the whole 40x10 arc in each direction');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---- G8L-211 R2 (12/01 中控: the user sees no katar while 150040 keeps attacking) ----
// Legacy holds READYFIGHT between attacks (Engine/MapEngine/Entity.js:868-883, next: READYFIGHT repeat) and a katar swings ATTACK3
// (Renderer/Entity/EntityAction.js:94-97 ATTACK -> [ATTACK1, ATTACK2, ATTACK3][DB.getWeaponAction]; DB/Jobs/WeaponAction.js:168 KATAR = 2).
// A PC ACT holds 8 directions per action (EntityAction.js:161-173 action ids), so the sheet of an action is the one built from group id x 8.
const groupsOfBuild = () => Object.fromEntries([...read('scripts/build-ro-character-showcase.mjs').match(/const groups = \{([^}]*)\}/)[1].matchAll(/(\w+): (\d+)/g)].map(([, name, group]) => [name, Number(group)]));
async function combatView() {
  const { createOdinCombatView } = await import('../ops/ro-stack/dashboard/archive/self-written/odin-combat-view.mjs');
  const store = createEntityStore();
  store.base({ map: 'prontera', ts: 1000, self: unit(SELF, 'pc', 10, 10) });
  const drawn = [];
  const cv = createOdinCombatView({ timeline: { subscribe: () => () => {}, offset: () => 0 }, identity: () => ({ charId: 7, heroId: SELF, session: 's' }),
    now: () => 1000, loadMonsters: async () => ({ monsters: {} }), loadImage: async () => null,
    sight: (t) => ({ entities: store.values(t), selfId: SELF, at: t }), makeCanvas: () => ({ getContext: () => null }) });
  const ctx = { save() {}, restore() {}, drawImage() {}, globalAlpha: 1, imageSmoothingEnabled: false };
  return { cv, drawn, draw: (t) => cv.draw(ctx, t, (c, at, pose) => drawn.push({ ...pose }), { pxPerCell: 35, feet: 80 }), self: () => store.get(SELF) };
}
test('R2/R4: the hero shows the sheet of the ACT group Legacy plays: READYFIGHT group 32, ATTACK2 group 80 (every sword, dagger, bow...), a katar\'s ATTACK3 group 88', async () => {
  const v = await combatView(), groups = groupsOfBuild();
  v.cv.setActive(true);
  const self = v.self();
  for (const action of ['READYFIGHT', 'ATTACK2', 'ATTACK3']) {
    self.action = self.ACTION[action];
    v.drawn.length = 0;
    v.draw(1100);
    assert.equal(v.drawn.length, 1, action);
    assert.equal(groups[v.drawn[0].action], self.ACTION[action] * 8, `${action}: sheet ${v.drawn[0].action} is group ${self.ACTION[action] * 8}`);
  }
});

test('R2: the shipped katar jobs have ATTACK3 for body, katar and trail, stepping together; the trail only there', () => {
  const trails = manifest.equipment.weaponTrailByView?.['16'] ?? {};
  assert.deepEqual(Object.keys(trails).sort(), [...KATAR_KEYS].sort());
  for (const key of KATAR_KEYS) {
    const body = manifest.body[key].attack3, katar = manifest.equipment.weaponByView['16'][key].attack3, trail = trails[key];
    assert.ok(body?.src && katar?.src, key);
    assert.deepEqual(katar.frameCounts, body.frameCounts, `${key}: the katar steps with the body`);
    assert.deepEqual(Object.keys(trail), ['attack3'], `${key}: the trail ACT draws only in ATTACK3`);
    assert.deepEqual(trail.attack3.frameCounts, body.frameCounts, `${key}: the trail steps with the body`);
    for (const sheet of [katar, trail.attack3]) assert.ok(sheet.anchors.flat().every((anchor) => anchor === null) && sheet.originX === sheet.frameWidth / 2, `${key}: a main layer on the body origin`);
  }
  // The client's 길로틴크로스 ACT group 88 has 8 frames in every direction (logs/r2: act-dirs over ro-client-full).
  for (const key of ['guillotinecross-male', 'guillotinecross-female']) assert.deepEqual(manifest.body[key].attack3.frameCounts, Array(8).fill(8), key);
});

// app.js rankingLayerAsset / showcaseAsset run as written (TypeScript AST of the file), the page's layers and resolver stubbed.
function appLayers(layers) {
  const source = read('ops/ro-stack/dashboard/app.js'), ast = ts.createSourceFile('app.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const fn = (name) => ast.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === name).getText(ast);
  const ctx = vm.createContext({ window: { roAssetResolver: { resolveEquipmentAsset: () => null } }, characterShowcase: { equipment: [] }, showcaseLayersFor: () => layers });
  vm.runInContext(`${fn('showcaseAsset')}\n${fn('rankingLayerAsset')}\nthis.rankingLayerAsset = rankingLayerAsset;`, ctx);
  return (action) => ctx.rankingLayerAsset({ classId: 4059, appearance: {}, equipment: [] }, action);
}
test('R2: attack3 is shown only when the body and what the hands hold have it; a head layer without it rides \'attack\'', () => {
  const sheets = (...names) => Object.fromEntries(names.map((name) => [name, { src: name }]));
  const base = ['stand', 'walk', 'attack'];
  const layers = { body: sheets(...base, 'attack3'), hair: sheets(...base), headTop: sheets(...base), weapon: sheets(...base, 'attack3'), weaponTrail: sheets('attack3'), shield: null };
  const at = (pick) => Object.fromEntries(Object.entries(pick).map(([name, asset]) => [name, asset?.src ?? null]));
  assert.deepEqual(at(appLayers(layers)('attack3')), { body: 'attack3', hair: 'attack', headTop: 'attack', weapon: 'attack3', weaponTrail: 'attack3', shield: null });
  assert.deepEqual(at(appLayers(layers)('attack')), { body: 'attack', hair: 'attack', headTop: 'attack', weapon: 'attack', weaponTrail: null, shield: null });
  assert.deepEqual(at(appLayers(layers)('stand')), { body: 'stand', hair: 'stand', headTop: 'stand', weapon: 'stand', weaponTrail: null, shield: null });
  // A weapon without ATTACK3 (any but the katar today): the whole hero keeps group 32, never two motions at once.
  for (const name of ['weapon', 'shield']) {
    const other = { ...layers, [name]: sheets(...base) };
    assert.deepEqual(Object.values(at(appLayers(other)('attack3'))).filter((src) => src !== null), Object.keys(other).filter((key) => other[key] && key !== 'weaponTrail').map(() => 'attack'), name);
  }
  assert.equal(appLayers({ ...layers, body: sheets(...base) })('attack3').body.src, 'attack', 'a body without it');
});

test('R2: the eye draws the trail after the katar, each from its own cell width on the body origin', () => {
  const p = eyeFixture();
  Object.assign(globalThis, p.globals, { Image: class { set src(value) { this.name = value; this.onload?.(); } get src() { return this.name; } } });
  const sheet = (name, extra = {}) => ({ src: name, frontSrc: name, frameCounts: Array(8).fill(1), anchors: Array.from({ length: 8 }, () => [null]), ...extra });
  const layers = { body: sheet('body'), hair: sheet('hair'), weapon: sheet('weapon', { frameWidth: 106, originX: 53 }), weaponTrail: sheet('trail', { frameWidth: 148, originX: 74 }) };
  const hero = () => ({ manifest: { frameWidth: 96, frameHeight: 160, originX: 48, originY: 108 }, layers, anchorInto: (o) => { o.x = 0; o.y = 0; return o; } });
  const eye = globalThis.roOdinEye.mount({ ...p.options, ground: { draw: () => false, close() {} }, selfId: () => 10, observed: () => false, hero,
    live: () => ({ map: 'prt_fild08', playerX: 100, playerY: 100, monsters: [], players: [] }) });
  eye.open(false); for (let i = 0; i < 3; i++) p.step();
  const drawn = p.calls.filter(([op, args]) => op === 'drawImage' && typeof args[0]?.src === 'string').slice(-4);
  assert.deepEqual(Array.from(drawn, ([, args]) => args[0].src), ['body', 'hair', 'weapon', 'trail'], 'the trail last (EntityRender.js:457-463)');
  assert.deepEqual(Array.from(drawn[0][1].slice(1, 9)), [0, 0, 96, 160, -48, -108, 96, 160], 'the shared cell');
  assert.deepEqual(Array.from(drawn[2][1].slice(1, 9)), [0, 0, 106, 160, -53, -108, 106, 160], 'the katar\'s wider cell, same origin');
  assert.deepEqual(Array.from(drawn[3][1].slice(1, 9)), [0, 0, 148, 160, -74, -108, 148, 160], 'the trail\'s');
  eye.destroy?.();
});

test('R2: W-LOOK gives the hero the katar\'s trail from look.weapon, nothing without it', async () => {
  const api = await resolver();
  const { layers } = api.resolvePaperDoll({ character: { classId: 4059, look: LOOK }, equipment: [] }, manifest);
  assert.equal(layers.weaponTrail, manifest.equipment.weaponTrailByView['16']['guillotinecross-male']);
  assert.equal(api.resolvePaperDoll({ character: { classId: 4059, look: { ...LOOK, weapon: 0 } }, equipment: [{ slot: 'rightHand', itemId: 1250 }] }, manifest).layers.weaponTrail, null);
});

// R2: 150040's body (4059) has no A0 body, so the A0 drawer never armed the hero's entity and every swing was ATTACK1 (EntityAction.js:110-112
// "No action loaded yet"). Legacy sets the weapon from the look whatever body it draws (EntityView.js weapon setter): ATTACK3, run at
// animSpeed = attackMT / getPCAttackMotion (MapEngine/Entity.js:643-656; DBManager.js:1862-1865 an assassin's katar is 3.0), all 8 frames
// (EntityRender.js:1035-1049: next only at the last frame), then READYFIGHT once attackMT is past (EntityAction.js:82-91).
test('R2: a look A0 does not draw still swings its katar: ATTACK3, attackMT / 3 a frame, all 8 frames, then READYFIGHT', async () => {
  const { createOdinA0Hero } = await import('../ops/ro-stack/dashboard/archive/self-written/odin-a0-combat.mjs');
  const { createCombatActProfile } = await import('../ops/ro-stack/dashboard/combat-act-profile.mjs');
  const { expandAttackAct } = await import('../ops/ro-stack/dashboard/combat-timeline.mjs');
  const look = { job: 4059, sex: 1, body: 4059, weapon: 16 };
  const profile = createCombatActProfile({ lookOf: () => look, weaponTypeOf: () => 16 })(SELF, { s: SELF, t: 2, sk: 'pc', tk: 'mob' });
  assert.equal(profile.attackMotion, 3);
  const store = createEntityStore();
  store.base({ map: 'prontera', ts: 1000, self: unit(SELF, 'pc', 10, 10, { cls: 4059 }) });
  store.values(1100);
  const self = store.get(SELF);
  const hero = createOdinA0Hero({ lookOf: () => look, profileOf: () => profile, prepare: () => Promise.reject(Error('no A0 body')) });
  assert.equal(hero.draw({}, 1100, { x: 0, y: 0 }, self), false, 'the showcase draws it');
  assert.equal(self.weapon?.attack, 2, 'armed: DB.getWeaponAction answers ATTACK3');
  const amo = 165, plan = expandAttackAct({ s: SELF, t: 2, sk: 'pc', tk: 'mob', amo, dmo: 288, dmg: 10, dmg2: 0, div: 1, ty: 0, skl: 0 }, { profile });
  assert.equal(plan.motion.speed, amo / 3);
  self.odinAttack(null, { t: 1150, ...plan.motion });
  assert.equal(self.action, self.ACTION.ATTACK3);
  const seen = [];
  for (let at = 1150; at <= 1150 + 8 * 55; at += 5) { store.values(at); seen.push([self.action, self.odinFrame(8, 100, 'body', at)]); }
  const swing = seen.filter(([action]) => action === self.ACTION.ATTACK3).map(([, frame]) => frame);
  assert.deepEqual([...new Set(swing)], [0, 1, 2, 3, 4, 5, 6, 7], 'every frame, the blade of directions 2-5 (frames 3-7) included');
  assert.equal(swing.length, 7 * 11 + 1, 'frame 7 reached at 7 x 55 ms, past attackMT 165');
  assert.equal(seen.at(-1)[0], self.ACTION.READYFIGHT);
});
