// G8L-211 R4. (1) Hair colour: Legacy loads data/palette/머리/머리<style>_<sex>_<n>.pal for colour n > 0 and the sprite's own palette for 0
// (DB/DBManager.js:1662 getHeadPalPath, Renderer/Entity/EntityView.js:696 UpdateHeadPalette); the manifest carries each palette baked
// (manifest.hairColor) and the resolver picks it from look.hairColor. (2) Attack: the speed / action / slice tables of the combat profile are
// Legacy's (DBManager.js:1862 getPCAttackMotion, :2708 getWeaponAction, :2732 getAttackSlice) for every job x sex x weapon type.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { createLookAssets } from '../ops/ro-stack/ro-asset-resolver.mjs';
import { createCombatActProfile } from '../ops/ro-stack/dashboard/combat-act-profile.mjs';
import { COMBAT_ACT_DATA } from '../ops/ro-stack/dashboard/combat-act-data.generated.mjs';

// A mutation run (test-g211-odin-hair-attack-mutations.mjs) hands the one file it changed, in memory; nothing is written to disk.
const MUTANT = process.env.G211_HAIR_ATTACK_MUTANT ? JSON.parse(process.env.G211_HAIR_ATTACK_MUTANT) : null;
const read = (path) => {
  const source = readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  if (MUTANT?.file !== path) return source;
  const text = source.replaceAll('\r\n', '\n');
  if (text.split(MUTANT.from).length !== 2) throw Error(`MUTANT_ANCHOR ${MUTANT.id}`);
  return text.replace(MUTANT.from, () => MUTANT.to);
};
const manifest = JSON.parse(read('public/ro/client/showcase/manifest.json'));
const record = JSON.parse(read('docs/project-control/showcase-hair-colors-v1-private-assets.json'));
async function resolver() {
  const ctx = vm.createContext({ console, Date, CommandTracking: { boundedAsset: (fn) => fn({ throwIfAborted() {} }) },
    fetch: async () => ({ ok: true, json: async () => ({ version: 'v1', indexes: { equipment: [], items: [] } }) }) });
  ctx.window = ctx;
  vm.runInContext(read('ops/ro-stack/dashboard/ro-asset-resolver.js'), ctx);
  ctx.roAssetResolver.configureLookAssets(createLookAssets);
  await ctx.roAssetResolver.load();
  return ctx.roAssetResolver;
}
const LOOK = { job: 4059, hair: 16, weapon: 16, shield: 0, headBottom: 0, headTop: 0, headMid: 0, hairColor: 8, clothesColor: 0, robe: 0, sex: 1, body: 0 };
const hairOf = async (look) => (await resolver()).resolvePaperDoll({ character: { classId: 4059, look }, equipment: [] }, manifest).layers.hair;

test('R4 hair: look.hairColor n picks the palette n sheets, same anchors and frames as the colour-0 hair', async () => {
  const base = manifest.hair['male-16'];
  for (let color = 1; color <= 8; color++) {
    const hair = await hairOf({ ...LOOK, hairColor: color }), baked = manifest.hairColor['male-16'][color];
    assert.deepEqual(Object.keys(hair), Object.keys(base), `colour ${color}: the same actions`);
    for (const action of Object.keys(base)) {
      assert.equal(hair[action].src, baked[action].src, `${color} ${action}`);
      assert.equal(hair[action].backSrc, baked[action].backSrc);
      assert.equal(hair[action].frontSrc, baked[action].frontSrc);
      assert.match(hair[action].frontSrc, new RegExp(`/male-16-c${color}-front-${action}\\.png\\?`), 'the colour is in the file the client names');
      assert.deepEqual(hair[action].anchors, base[action].anchors, 'the cell and anchors do not move with the colour');
      assert.deepEqual(hair[action].frameCounts, base[action].frameCounts);
      assert.notEqual(hair[action].frontSrc, base[action].frontSrc, 'a different file than colour 0');
    }
  }
});

test('R4 hair: colour 0 and a colour with no palette draw the sprite palette (EntityView.js:696, EntityRender.js:793-794); no hair stays none', async () => {
  const base = manifest.hair['male-16'];
  assert.deepEqual(await hairOf({ ...LOOK, hairColor: 0 }), base);
  for (const color of [9, 99, -1, 0.5]) assert.deepEqual(await hairOf({ ...LOOK, hairColor: color }), base, `colour ${color}`);
  assert.equal(await hairOf({ ...LOOK, hair: 0 }), null);
  // colour 0 loads no palette even if a manifest listed one (EntityView.js:696 `pal <= 0`)
  const withZero = { ...manifest, hairColor: { ...manifest.hairColor, 'male-16': { ...manifest.hairColor['male-16'], 0: { stand: { src: '/x.png' } } } } };
  assert.deepEqual((await resolver()).resolvePaperDoll({ character: { classId: 4059, look: { ...LOOK, hairColor: 0 } }, equipment: [] }, withZero).layers.hair, base);
  // a female look takes the female style's palette, not the male one
  const female = await hairOf({ ...LOOK, sex: 0, hairColor: 8 });
  assert.match(female.stand.frontSrc, /\/female-16-c8-front-stand\.png\?/);
});

test('R4 hair: every style x sex x colour 1..8 x action is in the manifest and in the private-asset record, nothing else', () => {
  const rows = new Map(record.files.map((row) => [row.path, row]));
  let refs = 0;
  for (const [key, sheets] of Object.entries(manifest.hair)) {
    assert.deepEqual(Object.keys(manifest.hairColor[key]).sort(), ['1', '2', '3', '4', '5', '6', '7', '8'], key);
    for (let color = 1; color <= 8; color++) {
      assert.deepEqual(Object.keys(manifest.hairColor[key][color]), Object.keys(sheets), `${key} c${color}`);
      for (const [action, sheet] of Object.entries(manifest.hairColor[key][color])) for (const part of ['back', 'front']) {
        const file = sheet[`${part}Src`].replace(/^.*\//, '').replace(/\?.*$/, '');
        assert.equal(file, `${key}-c${color}-${part}-${action}.png`);
        const row = rows.get(file);
        assert.ok(row, `${file} in the record`);
        assert.match(sheet[`${part}Src`], new RegExp(`\\?v=${row.sha256.slice(0, 16)}&b=\\d+$`), `${file}: the version query is the file's sha`);
        refs++;
      }
    }
  }
  assert.equal(refs, record.fileCount, 'the record lists exactly the referenced files');
  assert.equal(record.files.length, record.fileCount);
  assert.equal(record.totalBytes, record.files.reduce((sum, row) => sum + row.bytes, 0));
  assert.equal(record.fileCount, 84 * 8 * 5 * 2, '84 styles x 8 colours x 5 actions x back/front');
});

test('R4 hair: the record names the palette file Legacy loads for each colour (data\\palette\\머리\\머리<style>_<남|여>_<n>.pal)', () => {
  for (const row of record.files) {
    const sex = row.sex === 'male' ? '남' : '여';
    assert.equal(row.sources[2].clientPath, `data\\palette\\머리\\머리${row.style}_${sex}_${row.color}.pal`, row.path);
    assert.ok(row.sources[1].clientPath.startsWith(`data\\sprite\\인간족\\머리통\\${sex}\\${row.style}_`), row.path);
  }
});

// ---- attack speed / action / slice: Legacy's own tables ----
const looks = new Map();
const profile = createCombatActProfile({ lookOf: (id) => looks.get(id), weaponTypeOf: (look) => look.weapon });
const playerProfile = (job, sex, weapon) => { looks.set(1, { job, sex, weapon }); return profile(1, { sk: 'pc', s: 1, t: 2, tk: 'mob', tc: 1002 }); };
test('R4 attack: Guillotine Cross 2nd (4334) and Shadow Cross riding (4267) swing a katar / two blades at 3.0 like every assassin (00018f7 DBManager.js:1213-1230,1862-1865)', () => {
  for (const job of [4334, 4267]) for (const sex of [0, 1]) {
    for (const type of [16, 25, 26, 27, 28, 29, 30]) assert.equal(playerProfile(job, sex, type).attackMotion, 3, `${job}/${sex}/${type}`);
    assert.equal(playerProfile(job, sex, 1).attackMotion, 6, `${job}/${sex}: a dagger is 6`);
    assert.equal(playerProfile(job, sex, 0).attackMotion, 6, `${job}/${sex}: bare hands 6`);
  }
  assert.equal(playerProfile(4059, 1, 16).attackMotion, 3, 'the hero 150040 (GX 4059) stays 3.0');
  assert.equal(playerProfile(7, 1, 16).attackMotion, 6, 'a knight is not an assassin');
});
test('R4 attack: every job x sex x weapon type has the action, speed and slice Legacy functions give (needs RO_ROBROWSER_ROOT = roBrowserLegacy 00018f7)',
  { skip: !process.env.RO_ROBROWSER_ROOT && 'RO_ROBROWSER_ROOT not set', timeout: 120000 }, async () => {
    const { loadLegacyAttackTable } = await import('./lib/legacy-attack-table.mjs');
    const { DB } = await loadLegacyAttackTable(process.env.RO_ROBROWSER_ROOT);
    const wrong = []; let rows = 0;
    for (const job of Object.keys(COMBAT_ACT_DATA.weaponAction.jobs).map(Number)) for (const sex of [0, 1]) for (let type = 0; type < 32; type++) {
      const p = playerProfile(job, sex, type); if (!p) continue; rows++;
      const dual = DB.isDualWeapon(job, sex, type), slice = DB.getAttackSlice(job, type), ours = p.motions.attack;
      const want = { action: [5, 10, 11][DB.getWeaponAction(type, job, sex)], motion: DB.getPCAttackMotion(job, sex, type, dual), slice: slice ? `${slice.frame}+${slice.length}` : '-' };
      const got = { action: (ours.action / 8) | 0, motion: p.attackMotion, slice: ours.frame !== undefined ? `${ours.frame}+${ours.length}` : '-' };
      if (JSON.stringify(want) !== JSON.stringify(got)) wrong.push(`${job}/${sex}/${type} legacy ${JSON.stringify(want)} ours ${JSON.stringify(got)}`);
    }
    assert.ok(rows > 10000, `rows ${rows}`);
    assert.deepEqual(wrong, []);
  });
