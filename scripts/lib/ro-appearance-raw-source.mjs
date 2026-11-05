// Reuse G1 source precedence; supplement ONLY accepted equipment paths from the pinned client manifest.
import { readFileSync, realpathSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { sha256 } from './ro-appearance-pack.mjs';
import { chooseVariant, variantFile, sourceRecord } from './ro-appearance-source.mjs';
import { jobKey } from './ro-appearance-inventory.mjs';
import { cp949, createRblRuntime, gitBlobSha, PINNED_FILES } from './ro-rbl-source.mjs';
import { runLuaTables, numericEntries, isLuaTable } from './ro-lua51.mjs';
import { rawCheck } from '../../ops/ro-stack/dashboard/appearance-raw-schema.mjs';
const safeDecode = path => path.replace(/_u([0-9a-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
const normalize = path => path.replaceAll('\\', '/').toLowerCase();
function within(file, root) { return normalize(resolve(file)).startsWith(normalize(resolve(root)) + '/'); }
function checkedBytes(file, hash) {
  const bytes = readFileSync(file); rawCheck(sha256(bytes) === hash, `source SHA256 mismatch ${file}`); return bytes;
}

/** Select by DBManager's WeaponJobTable directory AND stem, never by job/name suffix alone.
 * DBManager.js:2093-2108,2123-2148,2163-2174. Wrong directories (e.g. priest under acolyte) are not aliases.
 */
export function equipmentMatches(asset, task, weaponClass) {
  const dir = weaponClass[asset.job]; rawCheck(typeof dir === 'string', `missing upstream weapon class ${asset.job}`);
  const prefix = asset.kind === 'shield' ? '방패' : '인간족';
  const stem = `${dir}_${asset.sex === 'male' ? '남' : '여'}_${asset.name}`;
  return ['spr', 'act'].every(type => {
    const path = normalize(safeDecode(task[type].file));
    return path.endsWith(`/data/sprite/${prefix}/${dir}/${stem}.${type}`.toLowerCase());
  });
}
export function prepareRawAssets({ plan, capacity, inventory, raw, rawKr, weaponClass, manifestBytes, topLayer = new Set() }) {
  const tasks = new Map(plan.tasks.map(t => [t.key, t]));
  const approved = new Map(capacity.rawManifest.map(r => [r.sha256, r]));
  const sources = new Map(), logical = new Map(), equipmentPaths = new Set();
  const locate = ref => {
    const file = resolve(ref.file); let path;
    if (within(file, raw)) {
      const parts = file.slice(resolve(raw).length + 1).split(/[\\/]/); parts.shift(); path = safeDecode(parts.join('/'));
    } else { rawCheck(rawKr && within(file, rawKr), 'source outside approved roots'); path = safeDecode(file.slice(resolve(rawKr).length + 1)); }
    return normalize(path);
  };
  let omittedEquipment = 0;
  const candidates = plan.assets.flatMap(a => {
    if (!['weapon', 'shield', 'trail'].includes(a.kind)) return [a];
    const task = tasks.get(a.baseKey ?? a.key); rawCheck(task, 'missing equipment task');
    // WeaponJobTable inheritance applies to the requested job, not the directory discovered by the scan.
    const jobs = Object.keys(weaponClass).filter(job => equipmentMatches({ ...a, job }, task, weaponClass));
    if (!jobs.length) omittedEquipment++;
    return jobs.map(job => ({ ...a, job }));
  });
  for (const a of candidates) {
    const task = tasks.get(a.baseKey ?? a.key); rawCheck(task, 'missing source task');
    for (const ref of [task.spr, task.act, a.palFile].filter(Boolean)) {
      const path = locate(ref); logical.set(normalize(resolve(ref.file)), path);
      if (['weapon', 'shield', 'trail'].includes(a.kind)) equipmentPaths.add(path);
    }
  }
  const rows = new Map(Object.entries(inventory.files).map(([path, row]) => [normalize(path), row]));
  // Same CSV columns as generate-ro-act-sounds.mjs:33-36; retained manifest order is G1 variants[0] order.
  for (const line of manifestBytes.toString('utf8').split(/\r?\n/).slice(1)) {
    const c = line.split(','); if (c.length !== 10 || !equipmentPaths.has(normalize(c[1]))) continue;
    const path = normalize(c[1]); if (rows.has(path) && inventory.files[path]) continue;
    const row = sources.get(path) ?? { variants: [] }; sources.set(path, row);
    row.variants.push({ source: c[3], safePath: c[2], sha256: c[5], origin: 'primary' });
  }
  for (const [path, row] of sources) if (!rows.has(path)) rows.set(path, row);
  const provenance = new Map(), selected = new Map(), winners = new Map(), corrections = [];
  const winner = ref => {
    const path = logical.get(normalize(resolve(ref.file))), row = rows.get(path);
    rawCheck(row, `source not in inventory/manifest ${path}`);
    if (winners.has(path)) return winners.get(path);
    const variant = chooseVariant(path, row), file = variantFile({ raw, rawKr }, path, variant);
    const approvedRow = approved.get(variant.sha256);
    const accepted = approvedRow && approvedRow.paths.some(p => normalize(resolve(p)) === normalize(resolve(file)));
    // DESIGN §5 explicitly marks scan-only equipment provenance incomplete. The pinned G1 manifest wins;
    // corrections are surfaced, not hidden behind the preliminary capacity count or last-write-wins.
    rawCheck(accepted || equipmentPaths.has(path), `capacity/source precedence drift ${path}`);
    if (!accepted) corrections.push({ path, source: variant.source, sha256: variant.sha256, preliminarySha256: ref.sha });
    const result = { path, variant, file }; winners.set(path, result); return result;
  };
  const source = ref => {
    const { path, variant, file } = winner(ref);
    // Resolve physical parents to reject a provenance path redirected outside its source root.
    const real = realpathSync.native(file); rawCheck(within(real, realpathSync.native(variant.origin === 'kr' ? rawKr : raw)), 'physical source escapes root');
    provenance.set(path, sourceRecord(path, variant)); return checkedBytes(file, variant.sha256);
  };
  for (const a of candidates) {
    const task = tasks.get(a.baseKey ?? a.key), kind = a.kind;
    const family = ['body', 'robe'].includes(kind) ? `js-${a.job}-${a.sex}` : ['hair', 'head'].includes(kind) ? kind : `${kind}-${a.job}-${a.sex}`;
    const key = kind === 'body' ? 'body' : kind === 'robe' ? `r${a.id}` : ['hair', 'head'].includes(kind) ? `${a.id}-${a.sex}` : a.name;
    if (!key) continue; // DB getWeaponPath(0) is null: no empty-name equipment entry.
    const winningSpr = winner(task.spr).variant.sha256;
    if (capacity.deferredOver512KiB.some(r => r.sha256 === winningSpr)) continue;
    winner(task.act); if (a.palFile) winner(a.palFile);
    const sort = kind === 'body' ? -1 : kind === 'robe' ? 1000 + a.id : kind === 'hair' ? a.id * 100 + (a.sex === 'male' ? 0 : 50) : kind === 'head' ? a.id * 2 + (a.sex === 'male' ? 0 : 1) : a.name;
    const identity = `${family}:${key}:${a.color ?? 0}`;
    const value = { family, key, color: a.color, sort, sprKind: a.sprKind, topLayer: topLayer.has(a.id) ? 1 : 0,
      load: () => ({ spr: source(task.spr), act: source(task.act), palette: a.palFile ? source(a.palFile) : undefined }) };
    // Multiple aliases of identical source content are harmless; conflicting winners are NOT last-write-wins.
    const signature = JSON.stringify([winningSpr, winner(task.act).variant.sha256, a.palFile ? winner(a.palFile).variant.sha256 : null]);
    rawCheck(!selected.has(identity) || selected.get(identity).signature === signature, `conflicting source identity ${identity}`);
    selected.set(identity, { signature, value });
  }
  return { assets: [...selected.values()].map(r => r.value), provenance, corrections, omittedEquipment };
}
export function loadRawWeaponJobs(root) {
  const files = {};
  for (const name of ['JobConst', 'JobNameTable', 'WeaponJobTable']) {
    const path = `src/DB/Jobs/${name}.js`;
    // Some read-only Windows snapshots have CRLF; verify the original LF git blob, never rewrite the snapshot.
    const bytes = Buffer.from(readFileSync(join(root, path)).toString('latin1').replaceAll('\r\n', '\n'), 'latin1');
    rawCheck(gitBlobSha(bytes) === PINNED_FILES[path], `upstream fingerprint ${path}`); files[path] = bytes;
  }
  return createRblRuntime(files).run('src/DB/Jobs/WeaponJobTable.js');
}
export async function runRawBuild(args) {
  for (const key of ['store', 'base-root', 'out', 'inventory', 'raw', 'plan', 'capacity', 'upstream']) rawCheck(args[key], `--${key} required`);
  const capacity = JSON.parse(readFileSync(args.capacity)), planBytes = readFileSync(args.plan), plan = JSON.parse(planBytes);
  rawCheck(args['base-root'] === `root.${capacity.baseline.root.jsonSha256.slice(0, 16)}.json`, 'base root differs from capacity baseline');
  rawCheck(sha256(readFileSync(join(args.store, `${args['base-root']}.br`))) === capacity.baseline.root.compressedSha256, 'base root Brotli fingerprint');
  rawCheck(capacity.inputs.some(r => r.sha256 === sha256(planBytes) && r.path.endsWith('plan.json')), 'unapproved source plan');
  const inventoryBytes = readFileSync(args.inventory); rawCheck(sha256(inventoryBytes) === plan.inventorySha256, 'inventory fingerprint');
  const inventory = JSON.parse(inventoryBytes), manifest = inventory.inputs.manifest;
  const manifestBytes = checkedBytes(manifest.path, manifest.sha256);
  const weaponJobs = loadRawWeaponJobs(args.upstream), weaponClass = {};
  for (const body of inventory.categories.body.records) {
    const key = jobKey(body.jobKey), value = cp949(weaponJobs[body.jobId] ?? weaponJobs[0]);
    rawCheck(!weaponClass[key] || weaponClass[key] === value, 'ambiguous upstream weapon class'); weaponClass[key] = value;
  }
  const lubs = ['spriterobeid.lub', 'spriterobename.lub'].map(name => {
    const ref = inventory.inputs.lub.find(r => r.name === name); rawCheck(ref && within(ref.file, args.raw), 'robe table provenance'); return checkedBytes(ref.file, ref.sha256);
  });
  const table = runLuaTables(lubs).get('RobeTopLayer'); rawCheck(isLuaTable(table), 'missing RobeTopLayer');
  const prepared = prepareRawAssets({ plan, capacity, inventory, raw: args.raw, rawKr: args['raw-kr'], weaponClass, manifestBytes, topLayer: new Set(numericEntries(table).map(([, view]) => view)) });
  const { buildRawAppearance } = await import('./ro-appearance-raw-build.mjs');
  const built = await buildRawAppearance({ store: args.store, baseRoot: args['base-root'], out: args.out, assets: prepared.assets });
  const result = { ...built, deferred: [...capacity.deferredOver512KiB, ...built.deferred],
    sourceProvenance: [...prepared.provenance.values()], corrections: prepared.corrections, omittedEquipment: prepared.omittedEquipment };
  console.log(JSON.stringify(result)); return result;
}
