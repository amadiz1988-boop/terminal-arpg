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
import '../ops/ro-stack/dashboard/odin-ground.js';
import './lib/odin-fx-fixture.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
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
    const actions = Array.from({ length: 104 }, (_, a) => (a >= 32 && a < 40 && [32, 33, 38, 39].includes(a)
      ? { animations: at.map(([x, y]) => [{ x: a >= 38 ? -x : x, y, index: 0, mirror: a >= 38 }]), delay: 100 } : empty));
    const files = { act: actBytes({ actions }), spr: sprBytes({ indexed: [blade], palette: Array.from({ length: 256 }, (_, i) => (i === 2 ? [255, 0, 0, 0] : [0, 0, 255, 0])) }) };
    const client = join(dir, 'client'), rows = ['cp949_b64,utf8_path,safe_path,source,size,sha256,type,priority,variant,assumed_winner'];
    const { createHash } = await import('node:crypto');
    for (const sex of ['남', '여']) for (const ext of ['act', 'spr']) {
      const safe = `katar-${sex === '남' ? 'm' : 'f'}.${ext}`;
      mkdirSync(join(client, 'extract', 'raw', 'data0'), { recursive: true });
      writeFileSync(join(client, 'extract', 'raw', 'data0', safe), files[ext]);
      rows.push(['x', ['data', 'sprite', '인간족', '어세신', `어세신_${sex}_카타르_카타르.${ext}`].join(B), safe, 'data0.grf', files[ext].length,
        createHash('sha256').update(files[ext]).digest('hex'), ext, 0, 0, 1].join(','));
    }
    writeFileSync(join(client, 'MANIFEST.csv'), rows.join('\n'));
    const legacy = join(dir, 'legacy', 'src', 'DB');
    mkdirSync(join(legacy, 'Jobs'), { recursive: true }); mkdirSync(join(legacy, 'Items'), { recursive: true });
    writeFileSync(join(legacy, 'Jobs', 'WeaponJobTable.js'), `export default ${JSON.stringify({ 12: euckr, 4013: euckr, 4059: euckr })};`);
    writeFileSync(join(legacy, 'Items', 'WeaponTable.js'), `export default ${JSON.stringify({ 16: String.fromCharCode(95, 196, 171, 197, 184, 184, 163, 95, 196, 171, 197, 184, 184, 163) })};`); // _카타르_카타르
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
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
