// G8L-211 A1 rbl-full-closure: every player look file Legacy asks for over the Native look universe (scripts/data/look-universe.json), so the
// eye's plan B draws every character rAthena can push, not only the World Tree jobs. Rule: a look value Native can send is drawn by Legacy's own
// screen; the files that needs are Legacy's own path rules run on it, and a file the client does not hold is listed as absent (原廠無: Legacy
// loads nothing for that layer, as the original client draws nothing).
// 借鏡來源 (roBrowserLegacy 00018f7, vendor/rbl, run verbatim, never re-typed):
//   paths    DB/DBManager.js getBodyPath :1446, getBodyPalPath :1608, getHeadPath :1627, getHeadPalPath :1662, getHatPath :1691, getRobePath :1705,
//            getRobePathNoSex :1728, getShieldPath :2417 (an offhand weapon goes to getWeaponPath, :2425-2428), getShieldViewID :2474,
//            getWeaponPath :2494, getWeaponTrail, getWeaponEffectPath :2580, getWeaponViewID :2677 (through scripts/lib/odin-rbl-paperdoll.mjs DB).
//   when     Renderer/Entity/EntityView.js: UpdateBodyStyle :544-610 (body > 0 at PACKETVER <= 20231220 draws getBodyVal's body, :424-537),
//            UpdateBodyPalette :628-660 (pal > 0), UpdateHeadPalette :696-710 (pal > 0), UpdateGeneric :719-930 (weapon falls back to
//            getWeaponViewID, shield to getShieldViewID, robe to getRobePathNoSex :915), getClassEquipmentEffectPath :73-78.
//   tables   DB/DBManager.js lazyInit :603-700: accessoryid.lub + accname.lub -> Object.assign(HatTable) :647-656, spriterobeid.lub +
//            spriterobename.lub -> Object.assign(RobeTable) :657-666, iteminfo AddItem -> ItemTable[id].ClassNum :5912-5934. The ClassNum rows are
//            scripts/data/look-universe-client.json (G1, the same iteminfo_new.lub, Configs customItemInfo :636-641); the names are read here
//            from the client's own lub with the repo's Lua 5.1 table reader (scripts/lib/ro-lua51.mjs, as build-look-universe.mjs does).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { rblKey } from '../../ops/ro-stack/dashboard/rbl-client-static.mjs';
import { clientFile, sha256 } from './odin-rbl-assets.mjs';
import { DB, tables } from './odin-rbl-paperdoll.mjs';
import { extractStaticMethod } from './ro-rbl-source.mjs';
import { jobHitSounds } from './odin-rbl-closure.mjs';

export const LOOK_UNIVERSE_PATH = 'scripts/data/look-universe.json';
export const LOOK_CLIENT_PATH = 'scripts/data/look-universe-client.json';
const DATAINFO = 'data/luafiles514/lua files/datainfo/';
export const LUA_TABLES = Object.freeze({
  hat: { files: ['accessoryid.lub', 'accname.lub'], table: 'AccNameTable', into: 'HatTable' },
  robe: { files: ['spriterobeid.lub', 'spriterobename.lub'], table: 'RobeNameTable', into: 'RobeTable' },
  // lazyInit's third merge (DBManager.js:669-697 Object.assign(MonsterTable)): the monsters newer than the vendored MonsterTable, which Legacy would
  // otherwise draw as MonsterTable[1001], the Scorpion (:1551).
  mob: { files: ['npcidentity.lub', 'jobname.lub'], table: 'JobNameTable', into: 'MonsterTable' },
  // Their blob shadow sizes (EntityView.js:272 ShadowTable[job], 1 without a row). The Korean client's files: Taiwan's shadowtable names a monster its own
  // identity table lacks, so it does not load.
  shadow: { files: ['jobidentity.lub', 'npcidentity.lub', 'shadowtable.lub'], table: 'ShadowFactorTable', into: 'ShadowTable', dir: 'kr-feb2026/raw/data/luafiles514/lua files/datainfo' },
});
const SEX = { female: 0, male: 1 }; // DBManager.js:303 SexTable
const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// EntityView.js's module functions, run as they are (the vendored file, not a copy).
const viewSource = readFileSync(new URL('../../ops/ro-stack/dashboard/vendor/rbl/Renderer/Entity/EntityView.js', import.meta.url), 'utf8');
const { default: JobConst } = await import('../../ops/ro-stack/dashboard/vendor/rbl/DB/Jobs/JobConst.js');
const { default: ShadowTable } = await import('../../ops/ro-stack/dashboard/vendor/rbl/DB/Monsters/ShadowTable.js');
const { default: MountTable } = await import('../../ops/ro-stack/dashboard/vendor/rbl/DB/Jobs/MountTable.js');
// The e_option bits updateEffectState mounts on (Renderer/Entity/EntityState.js:390-405 RIDING).
export const RIDING = Object.freeze(['OPTION_RIDING', 'OPTION_DRAGON1', 'OPTION_DRAGON2', 'OPTION_DRAGON3', 'OPTION_DRAGON4', 'OPTION_DRAGON5', 'OPTION_WUGRIDER', 'OPTION_MADOGEAR']);
const moduleFunction = name => extractStaticMethod(viewSource.replace(`\nfunction ${name}(`, `\n\tstatic ${name}(`), name);
export const View = runInNewContext(`${viewSource.match(/^const CLASS_EQUIPMENT_EFFECTS = new Map\(\[[\s\S]*?\]\);/m)[0]}
(class View { ${moduleFunction('getBodyVal')}
  static getClassEquipmentEffectPath(job, sex) { if (!CLASS_EQUIPMENT_EFFECTS.has(job)) return null; return DB.getWeaponEffectPath(-1, job, sex, CLASS_EQUIPMENT_EFFECTS.get(job)); } })`,
{ JobConst, DB });
if (!View.getClassEquipmentEffectPath.toString().includes('CLASS_EQUIPMENT_EFFECTS') || !/function getClassEquipmentEffectPath\(job, sex\) \{\n\tif \(!CLASS_EQUIPMENT_EFFECTS\.has\(job\)\) \{\n\t\treturn null;\n\t\}\n\treturn DB\.getWeaponEffectPath\(-1, job, sex, CLASS_EQUIPMENT_EFFECTS\.get\(job\)\);\n\}/.test(viewSource)) {
  throw new Error('EntityView.js getClassEquipmentEffectPath moved: re-read it (G8L-211 A1)');
}
// The body a body style draws (UpdateBodyStyle :555-560): getBodyVal's job when it differs from the job's own.
export const styledBody = job => View.getBodyVal.call({ _job: job });

// The client's name tables, read as Legacy's lazyInit reads them: { hat: { view: name }, robe: { view: name } } (names: the lub's raw bytes as
// latin1 characters, the form the vendored static tables use).
export async function clientNameTables({ manifest, clientRoot }) {
  const { runLuaTables } = await import('./ro-lua51.mjs');
  const out = {}, sources = {};
  for (const [kind, { files, table, dir }] of Object.entries(LUA_TABLES)) {
    const bytes = files.map(file => {
      if (dir) { const data = readFileSync(join(clientRoot, dir, file)); sources[`${dir}/${file}`] = sha256(data); return data; }
      const row = manifest.rows.get(rblKey(DATAINFO + file));
      if (!row) throw new Error(`client file missing: ${DATAINFO}${file}`);
      sources[`datainfo/${file}`] = row.sha256;
      return readFileSync(clientFile(clientRoot, row));
    });
    out[kind] = Object.fromEntries([...runLuaTables(bytes).get(table)].filter(([k, v]) => Number.isInteger(k) && typeof v === (kind === 'shadow' ? 'number' : 'string')));
  }
  return { ...out, sources };
}

// What lazyInit changes in the vendored tables for the universe's values: the rows of HatTable / RobeTable / ItemTable.ClassNum the client
// gives differently (or the static table lacks). The stage applies the same rows (odin-rbl-stage installLookTables) so Legacy asks the browser for
// the very paths this closure put in the tree. classNum null (iteminfo has no ClassNum) keeps the static row, as G1's legacyDb does.
export function lookTables({ universe, names, classNum }) {
  const hats = new Set(['top', 'mid', 'low'].flatMap(slot => universe.head[slot].map(row => row.view)));
  const robes = new Set(universe.robe.map(row => row.view));
  const pick = (kind, views) => Object.fromEntries(Object.entries(names[kind]).filter(([view, name]) => views.has(Number(view)) && tables[LUA_TABLES[kind].into][view] !== name));
  const items = new Set([...universe.weapon, ...universe.shield].flatMap(row => row.items));
  const cls = Object.fromEntries(Object.entries(classNum).filter(([id, c]) => c !== null && items.has(Number(id)) && tables.ItemTable[id]?.ClassNum !== c));
  return { hat: pick('hat', hats), robe: pick('robe', robes), classNum: cls };
}

// lazyInit's merge (:650-652 Object.assign(HatTable), :660-662 Object.assign(RobeTable), :5921-5934 ItemTable[id] = { ...old, ClassNum }), on `into`.
export function applyLookTables(into, { hat = {}, robe = {}, classNum = {}, mob = {} }) {
  Object.assign(into.HatTable, hat);
  Object.assign(into.RobeTable, robe);
  Object.assign(into.MonsterTable, mob);
  for (const [id, c] of Object.entries(classNum)) into.ItemTable[id] = { ...(typeof into.ItemTable[id] === 'object' && into.ItemTable[id]), ClassNum: c };
}

const range = ({ min, max }) => Array.from({ length: max - min + 1 }, (_, i) => min + i);

// The same for the monsters the eye draws (`ids`): the MonsterTable rows the client gives and the vendored table lacks or gives otherwise. `own` ids
// (the TW monsters) keep their own row.
export const mobTable = ({ ids, names, own = {} }) => Object.fromEntries(ids.filter(id => !Object.hasOwn(own, id) && names.mob[id] && names.mob[id].toLowerCase() !== tables.MonsterTable[id]?.toLowerCase()).map(id => [id, names.mob[id]]));
export const mobShadows = (ids, names) => Object.fromEntries(ids.filter(id => !(id in ShadowTable) && names.shadow[id] !== undefined).map(id => [id, names.shadow[id]]));

// The universe's player looks against the client (call after applyLookTables(tables, ...)):
//   found: Legacy's keys the client holds. A layer is the paths Legacy tries in turn (UpdateGeneric's fallbacks); every one the client holds joins.
//   absent: { kind: [path] } the layers none of whose paths the client holds (原廠無: Legacy draws nothing there, as the original client), each
//   named by its first path (no extension). Trails and weapon / class effects are optional layers Legacy only probes: never absent.
//   scope: what the stage may hand Legacy (odin-rbl-stage covers): jobs whose body every sex Native gives them has; hairs: the styles whose head
//   those jobs and sexes have, hairsByJob: a job whose styles differ (Doram heads, DBManager.js:1631-1641); bodyStyles: the jobs whose body
//   style (body > 0) Legacy can draw (getBodyVal's body is in the client, or is the job's own).
export function universeNames({ universe, manifest }) {
  const found = new Set(), absent = new Map(); // first path -> kind
  const sprite = path => (path ? [`${path}.spr`, `${path}.act`] : null);
  // alternatives: the file sets Legacy tries in turn, each drawn only when all its files load (LoadView: .act and .spr).
  const layer = (kind, alternatives, { optional = false } = {}) => {
    const sets = alternatives.filter(Boolean).map(paths => paths.map(rblKey));
    let drawn = false;
    for (const keys of sets) if (keys.every(key => manifest.rows.has(key))) { keys.forEach(key => found.add(key)); drawn = true; }
    if (!drawn && sets.length && !optional) absent.set(sets[0][0].replace(/.spr$/, ''), kind);
    return drawn || !sets.length;
  };
  const palette = path => layer('palette', [path && [path]]);
  const hairs = range(universe.hair.style), colors = range(universe.hair.color).filter(pal => pal > 0), cloths = range(universe.hair.cloth).filter(pal => pal > 0);
  const hats = [...new Set(['top', 'mid', 'low'].flatMap(slot => universe.head[slot].map(row => row.view)))].sort((a, b) => a - b);
  const robes = universe.robe.map(row => row.view);
  // An Assassin's two weapons are drawn as one combined type (Engine/MapEngine/OffhandWeapon.js:129-143 mountWeapon, else SWORD): every combined type is a look.
  const combined = Object.entries(tables.WeaponType).filter(([name]) => /^[A-Z]+_[A-Z]+$/.test(name) && name.split('_').every(part => part in tables.WeaponType)).map(([, id]) => id);
  const weapons = [...new Set([...universe.weapon.flatMap(row => [row.view, ...row.items]), ...combined].filter(id => id > 0))];
  const shields = [...new Set(universe.shield.flatMap(row => [row.view, ...row.items]).filter(id => id > 0))];
  for (const sex of [0, 1]) for (const view of hats) layer('hat', [sprite(DB.getHatPath(view, sex))]);
  // One job and sex dressed in every look: { body, style } whether its body (and its body style's) is in the client; `own` loses the hairs it lacks.
  // mounted (G8L-211 H6): the mount body a riding job wears (MountTable), with no body style and no shield (getShieldPath isMounted, EntityView.js:775).
  const dress = (job, sex, own, mounted = false) => {
    const got = { body: layer('body', [sprite(DB.getBodyPath(job, sex))]), style: true };
    for (const pal of cloths) palette(DB.getBodyPalPath(job, pal, sex));
    const look = styledBody(job);
    if (look !== job && !mounted) {
      got.style = layer('body', [sprite(DB.getBodyPath(job, sex, look))]);
      for (const pal of cloths) palette(DB.getBodyPalPath(look, pal, sex));
    }
    for (const hair of hairs) {
      if (!layer('head', [sprite(DB.getHeadPath(hair, job, sex))])) own.delete(hair);
      for (const pal of colors) palette(DB.getHeadPalPath(hair, pal, job, sex));
    }
    // Robe: its own sprite, else the costume root's .spr with the job's .act (EntityView.js:913-923).
    for (const view of robes) {
      const path = DB.getRobePath(view, job, sex), root = DB.getRobePathNoSex(view, job, sex);
      layer('robe', [sprite(path), path && root && [`${root}.spr`, `${path}.act`]]);
    }
    // Weapon: the look's sprite, else getWeaponViewID's, else (when that is the same path) the base type's (EntityView.js:892-911); its trail
    // and glow follow the value drawn (:868-889); a class effect replaces the glow (:744-760).
    const glow = View.getClassEquipmentEffectPath(job, sex);
    layer('effect', [sprite(glow)], { optional: true });
    for (const id of weapons) {
      const first = DB.getWeaponPath(id, job, sex);
      let value = DB.getWeaponViewID(id), second = DB.getWeaponPath(value, job, sex);
      if (second === first) { value = DB.getWeaponType(id, true); second = DB.getWeaponPath(value, job, sex); }
      layer('weapon', [sprite(first), sprite(second)]);
      for (const one of new Set([id, value])) {
        layer('trail', [sprite(DB.getWeaponTrail(one, job, sex))], { optional: true });
        if (!glow) layer('effect', [sprite(DB.getWeaponEffectPath(one, job, sex, 0))], { optional: true });
      }
    }
    // Shield (an offhand weapon item goes to getWeaponPath, DBManager.js:2425-2428): its sprite, else getShieldViewID's (EntityView.js:815-830).
    for (const id of shields) layer('shield', [sprite(DB.getShieldPath(id, job, sex, mounted)), sprite(DB.getShieldPath(DB.getShieldViewID(id), job, sex, mounted))]);
    return got;
  };
  const jobs = [], styled = [], heads = new Map();
  for (const { id: job, sexes } of universe.jobs) {
    let bodies = true, style = true;
    const own = new Set(hairs);
    for (const sex of sexes.map(name => SEX[name])) {
      const got = dress(job, sex, own);
      bodies &&= got.body; style &&= got.style;
    }
    // The job's hit sounds (DB.getJobHitSound, DBManager.js:2666-2671).
    for (const wav of jobHitSounds(job)) layer('sound', [[`data/wav/${wav}`]]);
    if (bodies) { jobs.push(job); heads.set(job, [...own]); }
    if (bodies && style) styled.push(job);
  }
  // G8L-211 H6: what Native's e_option bits (look-universe ride) make Legacy draw. A riding bit puts the job in MountTable[job]'s body
  // (EntityState.js:390-405 updateEffectState; EntityView.js UpdateBody :265 job = costume), dressed as above when Native has no such job of its own;
  // a cart is Entity 'CART_<n>' (Entity.js:539-560 setCart, Engine/MapEngine/Entity.js:195-210), a falcon '<job>_FALCON' on a hunter (:154-172),
  // a wolf '<job>_WUG' (:174-192), all named by DB.getBodyPath (DBManager.js:1505-1547; getCartPath :2615).
  const bits = new Set((universe.ride?.option ?? []).map(row => row.const)), own = new Set(universe.jobs.map(row => row.id));
  if (RIDING.some(name => bits.has(name))) {
    for (const { id: job, sexes } of universe.jobs) {
      const mount = MountTable[job];
      if (mount !== undefined && !own.has(mount)) for (const sex of sexes.map(name => SEX[name])) dress(mount, sex, new Set(), true);
    }
  }
  const { min = 0, max = -1 } = universe.ride?.carts ?? {};
  for (let cart = min; cart <= max; cart++) layer('cart', [sprite(DB.getBodyPath(`CART_${cart}`, 0))]);
  if (bits.has('OPTION_FALCON')) for (const { id } of universe.jobs) if (DB.isHunter(id)) layer('falcon', [sprite(DB.getBodyPath(`${id}_FALCON`, 0))]);
  if (bits.has('OPTION_WUG')) for (const { id } of universe.jobs) layer('wug', [sprite(DB.getBodyPath(`${id}_WUG`, 0))]);
  // The styles most covered jobs share are scope.hairs; a job with another set says so.
  const sets = new Map();
  for (const [job, own] of heads) { const key = own.join(','); sets.set(key, [...(sets.get(key) ?? []), job]); }
  const common = [...sets].sort((a, b) => b[1].length - a[1].length)[0]?.[0] ?? '';
  const hairsByJob = Object.fromEntries([...heads].filter(([, own]) => own.join(',') !== common));
  return {
    found: [...found].sort(order),
    absent: Object.fromEntries([...new Set(absent.values())].sort(order).map(kind => [kind, [...absent].filter(([, k]) => k === kind).map(([key]) => key).sort(order)])),
    scope: { jobs, hairs: common ? common.split(',').map(Number) : [], hairsByJob, bodyStyles: styled },
  };
}

export function readUniverse(repo) {
  return {
    universe: JSON.parse(readFileSync(join(repo, LOOK_UNIVERSE_PATH), 'utf8')),
    classNum: JSON.parse(readFileSync(join(repo, LOOK_CLIENT_PATH), 'utf8')).classNum,
  };
}
