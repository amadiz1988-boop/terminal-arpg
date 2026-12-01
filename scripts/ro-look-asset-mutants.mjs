// G8L-211 L1 mutation check for ops/ro-stack/ro-asset-resolver.mjs look queries (not a test-* file: run by
// tests/ops/ro-look-asset-mutants.test.ts). Each mutant rewrites the resolver source in memory through a vite
// transform (nothing is written to the product tree) and re-runs tests/ops/ro-look-asset.test.ts, which must fail.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const config = fileURLToPath(new URL('./ro-look-asset-mutant.vitest.config.mjs', import.meta.url));
const vitest = fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url));

export const mutants = [
  ['sprite boundary 103 -> 102', 'const WEAPON_TYPE_MAX = 103;', 'const WEAPON_TYPE_MAX = 102;'],
  ['sprite boundary 103 -> 104', 'const WEAPON_TYPE_MAX = 103;', 'const WEAPON_TYPE_MAX = 104;'],
  ['sprite test < -> <=', 'if (value < WEAPON_TYPE_MAX) {\n      return result(kind', 'if (value <= WEAPON_TYPE_MAX) {\n      return result(kind'],
  ['empty hand check dropped', "if (value === 0) return result(kind, value, { found: false, spriteId: 0, space: 'empty', weaponType: 0 });", 'if (false) return null;'],
  ['ClassNum step dropped', 'spriteId: isWeapon ? idKey(entry.viewId) ?? weaponType : 0', 'spriteId: isWeapon ? weaponType : 0'],
  ['ClassNum before type swapped for type only', 'spriteId: isWeapon ? idKey(entry.viewId) ?? weaponType : 0', 'spriteId: isWeapon ? (weaponType || idKey(entry.viewId)) : 0'],
  ['armor in weapon slot draws a weapon', 'spriteId: isWeapon ? idKey(entry.viewId) ?? weaponType : 0', 'spriteId: isWeapon ? idKey(entry.viewId) ?? weaponType : weaponType || idKey(entry.viewId)'],
  ['weapon value guessed through viewId', "const entry = equipment.get(value);\n    if (!entry) {\n      const weaponType", "const entry = equipment.get(value) ?? [...equipment.values()].find((e) => e.viewId === value);\n    if (!entry) {\n      const weaponType"],
  ['gatling/shotgun/grenade lists dropped', 'for (const [type, ids] of WEAPON_ID_LISTS) if (ids.includes(id)) return type;', ''],
  ['range lower bound exclusive', 'id >= min && id <= max', 'id > min && id <= max'],
  ['range upper bound exclusive', 'id >= min && id <= max', 'id >= min && id < max'],
  ['range table ignored', 'for (const [min, max, type] of WEAPON_RANGES) if (id >= min && id <= max) return type;', ''],
  ['non-weapon entry typed by range', 'if (entry.type !== WEAPON_ITEM_TYPE) return 0;', ''],
  ['indexed weaponType ignored', 'WEAPON_TYPE_BY_NAME[entry.weaponType] ?? weaponTypeFromId(entry.itemId)', 'weaponTypeFromId(entry.itemId)'],
  ['dagger name mapped wrong', 'Dagger: 1,', 'Dagger: 2,'],
  ['staff name mapped wrong', 'Staff: 10,', 'Staff: 11,'],
  ['2hStaff name mapped wrong', "'2hStaff': 23", "'2hStaff': 22"],
  ['shield 0 not empty', "if (value === 0) return result('shield', value, { found: false, spriteId: 0, space: 'empty' });", 'if (false) return null;'],
  ['shield range 2100-2199 upper', '[2100, 2199]', '[2100, 2198]'],
  ['shield range 2100-2199 lower', '[2100, 2199]', '[2101, 2199]'],
  ['shield range 28900 lower', '[28900, 28999]', '[28901, 28999]'],
  ['shield range 28999 upper', '[28900, 28999]', '[28900, 28998]'],
  ['shield range 460000 lower', '[460000, 460099]', '[460001, 460099]'],
  ['shield range 460099 upper', '[460000, 460099]', '[460000, 460098]'],
  ['shield small value is a weapon', "if (value < WEAPON_TYPE_MAX) return result('shield', value, { spriteId: value, space: 'view' });", ''],
  ['shield big non-range value is a view', "return weaponConversion('shield', value); // RBL", "return result('shield', value, { spriteId: value, space: 'view' }); // RBL"],
  ['left weapon ignored', 'left.type === WEAPON_ITEM_TYPE', 'false'],
  ['left item unchecked for found', 'left?.found && left.type', 'left.type'],
  ['shield itemId misses fall to viewId', "if (!entry) return miss(result('shield', value, { space: 'itemId' }));", "if (!entry) return result('shield', value, { spriteId: value, space: 'view' });"],
  ['head 0 not empty', "if (value === 0) return result(kind, value, { found: false, spriteId: 0, space: 'empty' });", ''],
  ['costume slot before plain slot', "headTop: ['headTop', 'costumeHeadTop']", "headTop: ['costumeHeadTop', 'headTop']"],
  ['headBottom reads head_low only', "['headLow', 'costumeHeadLow']", "['headLow']"],
  ['headBottom reads costume only', "['headLow', 'costumeHeadLow']", "['costumeHeadLow']"],
  ['headTop ignores costume slot', "['headTop', 'costumeHeadTop']", "['headTop']"],
  ['headMid ignores plain slot', "['headMid', 'costumeHeadMid']", "['costumeHeadMid']"],
  ['view index ignores slot', 'const key = `${entry.equipSlot}:${view}`;', 'const key = `x:${view}`;'],
  ['integer check dropped', 'typeof value === \'number\' && Number.isInteger(value) && value >= 0', "typeof value === 'number' && value >= 0"],
  ['negative accepted', 'Number.isInteger(value) && value >= 0 ? value : null', 'Number.isInteger(value) && value >= -1 ? value : null'],
  ['numeric strings coerced', "typeof value === 'number' && Number.isInteger(value)", 'Number.isInteger(Number(value))'],
  ['invisible job flag dropped', 'invisible: v === 32767', 'invisible: false'],
  ['sex 2 accepted', "case 'sex': return v > 1", "case 'sex': return v > 2"],
  ['body 2 accepted', "case 'body': return v > 1", "case 'body': return v > 2"],
  ['weaponType 31 accepted', 'v > 30 || v === 24', 'v > 31 || v === 24'],
  ['weaponType 24 (LAST) accepted', 'v > 30 || v === 24', 'v > 30'],
  ['weaponType kind not passthrough', "spriteId: v, space: 'type', weaponType: v", "spriteId: v + 1, space: 'type', weaponType: v"],
  ['hair upper bound inclusive', 'v > hairStyles ? miss(base)', 'v >= hairStyles ? miss(base)'],
  ['hair upper bound unchecked', 'v > hairStyles ? miss(base)', 'false ? miss(base)'],
  ['sprite weaponType bound', 'weaponType: value <= 30 ? value : null', 'weaponType: value <= 31 ? value : null'],
  ['items searched before equipment', "equipment.has(id) ? 'equipment' : items.has(id) ? 'items' : null", "items.has(id) ? 'items' : equipment.has(id) ? 'equipment' : null"],
  ['itemView accepts itemId 0', 'Number.isInteger(itemId) && itemId > 0', 'Number.isInteger(itemId) && itemId >= 0'],
  ['itemView accepts numeric strings', "typeof itemId === 'number' && Number.isInteger(itemId) && itemId > 0 ? itemId : null", 'idKey(itemId) > 0 ? idKey(itemId) : null'],
  ['itemView drops viewId', 'type: entry.type ?? null, viewId: idKey(entry.viewId)', 'type: entry.type ?? null, viewId: null'],
  ['itemView non-weapon type guessed', 'viewId: idKey(entry.viewId), weaponType: weaponTypeOf(entry),', 'viewId: idKey(entry.viewId), weaponType: weaponTypeFromId(id),'],
  ['unknown kind accepted', '!LOOK_KINDS.includes(kind)', 'false'],
  ['equipment index first-wins -> last-wins', 'if (id !== null && !equipment.has(id)) equipment.set(id, entry);', 'if (id !== null) equipment.set(id, entry);'],
  ['missing diagnostic dropped', "found: false, diagnosticCode: 'MISSING_RO_ASSET' });", 'found: false, diagnosticCode: null });'],
  // G8L-211 A3 client view index (headgear/robe views from the client's accname / spriterobename)
  ['view index source ignored', 'for (const index of source.lookViews ?? []) {', 'for (const index of []) {'],
  ['view index drops robe group', "for (const group of ['head', 'robe']) {", "for (const group of ['head']) {"],
  ['view index drops head group', "for (const group of ['head', 'robe']) {", "for (const group of ['robe']) {"],
  ['kr-only views ignored', "for (const v of index[group]?.krOnly ?? []) clientViews.set(`${group}:${v}`, 'kr');", "for (const v of []) clientViews.set(`${group}:${v}`, 'kr');"],
  ['tw views ignored', "for (const v of index[group]?.tw ?? []) clientViews.set(`${group}:${v}`, 'tw');", "for (const v of []) clientViews.set(`${group}:${v}`, 'tw');"],
  ['tw views labelled kr', "for (const v of index[group]?.tw ?? []) clientViews.set(`${group}:${v}`, 'tw');", "for (const v of index[group]?.tw ?? []) clientViews.set(`${group}:${v}`, 'kr');"],
  ['kr-only views labelled tw', "for (const v of index[group]?.krOnly ?? []) clientViews.set(`${group}:${v}`, 'kr');", "for (const v of index[group]?.krOnly ?? []) clientViews.set(`${group}:${v}`, 'tw');"],
  ['kr list written after tw (kr wins ties)', "for (const v of index[group]?.tw ?? []) clientViews.set(`${group}:${v}`, 'tw');", "for (const v of index[group]?.tw ?? []) clientViews.has(`${group}:${v}`) || clientViews.set(`${group}:${v}`, 'tw');"],
  ['index group prefix lost (tw)', "for (const v of index[group]?.tw ?? []) clientViews.set(`${group}:${v}`, 'tw');", "for (const v of index[group]?.tw ?? []) clientViews.set(`x:${v}`, 'tw');"],
  ['index group prefix lost (kr)', "for (const v of index[group]?.krOnly ?? []) clientViews.set(`${group}:${v}`, 'kr');", "for (const v of index[group]?.krOnly ?? []) clientViews.set(`x:${v}`, 'kr');"],
  ['robe reads the head table', "robe: 'robe' });", "robe: 'head' });"],
  ['headMid reads the robe table', "headMid: 'head', headBottom", "headMid: 'robe', headBottom"],
  ['headBottom reads the robe table', "headBottom: 'head', robe", "headBottom: 'robe', robe"],
  ['headTop reads the robe table', "headTop: 'head', headMid", "headTop: 'robe', headMid"],
  ['client index fallback dropped', 'return clientView ? result(kind, value, { ...base, clientView }) : miss(result(kind, value, base));', 'return miss(result(kind, value, base));'],
  ['client index always found', 'return clientView ? result(kind, value, { ...base, clientView }) : miss(result(kind, value, base));', 'return result(kind, value, { ...base, clientView });'],
  ['client view origin dropped', 'result(kind, value, { ...base, clientView })', 'result(kind, value, { ...base })'],
  ['client index before catalog', 'if (entry) return result(kind, value, base);', 'if (entry && !clientViews.has(`${CLIENT_VIEW_GROUP[kind]}:${value}`)) return result(kind, value, base);'],
  ['catalog hit ignored when index exists', 'if (entry) return result(kind, value, base);', 'if (entry && !clientViews.size) return result(kind, value, base);'],
];

function run([name, from, to]) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [vitest, 'run', '--config', config], {
      cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, RO_LOOK_MUTANT: JSON.stringify({ from, to }) },
    });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('close', (code) => resolve({ name, code, out }));
  });
}

export async function runMutants(concurrency = 4) {
  const results = [];
  const queue = [...mutants];
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (queue.length) results.push(await run(queue.shift()));
  }));
  // exit 1 = tests failed (killed); anything else (0 survived, 2+ tool error, anchor missing) is not a kill.
  const survived = results.filter((r) => r.code !== 1).map((r) => r.name);
  const toolErrors = results.filter((r) => r.code !== 0 && r.code !== 1 || /MUTANT_ANCHOR/u.test(r.out)).map((r) => r.name);
  return { total: results.length, survived, toolErrors, results };
}

if (import.meta.url === `file://${process.argv[1].replaceAll('\\', '/')}` || process.argv[1] === fileURLToPath(import.meta.url)) {
  const { total, survived, toolErrors } = await runMutants();
  console.log(JSON.stringify({ total, killed: total - survived.length, survived, toolErrors }));
  process.exit(survived.length || toolErrors.length ? 1 : 0);
}
