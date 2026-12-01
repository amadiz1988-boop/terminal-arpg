// G8L-211 job-appearance-3rd: body sprite source for every Web job-table key, read straight from the RO client
// extract (ro-client-full MANIFEST.csv) and named by roBrowser DB/Jobs/JobNameTable.js — no local name table.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const BS = '\\';
const BODY_DIR = ['data', 'sprite', '인간족', '몸통'].join(BS);
const SEXES = [['male', '남'], ['female', '여']];

// MANIFEST.csv: cp949_b64,utf8_path,safe_path,source,size,sha256,type,priority,variant,assumed_winner
export function clientBodyIndex(clientRoot, dir = BODY_DIR) {
  const index = new Map();
  for (const line of readFileSync(join(clientRoot, 'MANIFEST.csv'), 'utf8').split(/\r?\n/).slice(1)) {
    const c = line.split(',');
    if (!c[1]?.startsWith(`${dir}${BS}`) || c.length !== 10 || c[9] !== '1') continue;
    if (index.has(c[1])) throw new Error(`MANIFEST 同一路徑兩個 assumed_winner：${c[1]}`);
    index.set(c[1], { path: join(clientRoot, 'extract', 'raw', c[3].replace(/\.grf$/i, ''), c[2]), sha256: c[5], source: c[3], clientPath: c[1] });
  }
  return index;
}

export function readVerified(row) {
  const bytes = readFileSync(row.path);
  if (createHash('sha256').update(bytes).digest('hex') !== row.sha256) throw new Error(`來源雜湊不符：${row.clientPath}`);
  return bytes;
}

// jobs: scripts/data/ro-job-table.json rows. One key = one client sprite; mount ids reuse their base key (not built).
export async function jobBodySources({ clientRoot, robrowserRoot, jobs }) {
  const names = (await import(pathToFileURL(join(robrowserRoot, 'src', 'DB', 'Jobs', 'JobNameTable.js')).href)).default;
  const euckr = new TextDecoder('euc-kr');
  const index = clientBodyIndex(clientRoot);
  const out = new Map();
  for (const job of jobs) {
    if (job.kind === 'mount') continue;
    const raw = names[job.id];
    if (typeof raw !== 'string') throw new Error(`roBrowser JobNameTable 沒有 job ${job.id}`);
    const sprite = euckr.decode(Buffer.from(raw, 'latin1'));
    const known = out.get(job.key);
    if (known) {
      if (known.sprite !== sprite) throw new Error(`鍵 ${job.key} 對到兩個 sprite：${known.sprite}／${sprite}（job ${job.id}）`);
      continue;
    }
    const sexes = {};
    for (const [sex, suffix] of SEXES) {
      const base = `${BODY_DIR}${BS}${suffix}${BS}${sprite}_${suffix}`;
      const act = index.get(`${base}.act`), spr = index.get(`${base}.spr`);
      if (act && spr) sexes[sex] = { act, spr };
    }
    if (!Object.keys(sexes).length) throw new Error(`客戶端沒有 ${job.key}（${sprite}）身體 sprite`);
    out.set(job.key, { sprite, sexes });
  }
  return out;
}

// G8L-211 odin-tiles-weapon: the weapon sprite of one weapon view for every Web job key, as roBrowser DB.getWeaponPath builds it
// (DB/DBManager.js:2494-2532: data/sprite/인간족/<WeaponJobTable[job]>/<that>_<sex><WeaponTable[view]>; DB/Jobs/WeaponJobTable.js
// duplicateEntry gives a third job its base sprite, e.g. 길로틴크로스 → 어세신). Returns Map(sprite → { sexes, keys }): one sheet set per
// sprite and sex, shared by every job key Legacy draws with it. A key whose client has no such sprite is left out (no weapon there in Legacy either).
export async function weaponViewSources({ clientRoot, robrowserRoot, jobs, view }) {
  const load = async (path) => (await import(pathToFileURL(join(robrowserRoot, 'src', 'DB', ...path)).href)).default;
  const weaponJobs = await load(['Jobs', 'WeaponJobTable.js']), weapons = await load(['Items', 'WeaponTable.js']), trails = await load(['Items', 'WeaponTrailTable.js']);
  const euckr = new TextDecoder('euc-kr'), name = (raw) => euckr.decode(Buffer.from(raw, 'latin1'));
  if (typeof weapons[view] !== 'string') throw new Error(`roBrowser WeaponTable 沒有 view ${view}`);
  const index = clientBodyIndex(clientRoot, ['data', 'sprite', '인간족'].join(BS)), byKey = new Map(), out = new Map();
  for (const job of jobs) {
    if (job.kind === 'mount' || typeof weaponJobs[job.id] !== 'string') continue;
    const sprite = name(weaponJobs[job.id]), known = byKey.get(job.key);
    if (known && known !== sprite) throw new Error(`鍵 ${job.key} 對到兩個武器 sprite：${known}／${sprite}（job ${job.id}）`);
    byKey.set(job.key, sprite);
  }
  for (const [key, sprite] of byKey) for (const [sex, suffix] of SEXES) {
    const base = [...['data', 'sprite', '인간족', sprite], `${sprite}_${suffix}${name(weapons[view])}`].join(BS);
    const act = index.get(`${base}.act`), spr = index.get(`${base}.spr`);
    if (!act || !spr) continue;
    // R2: its swing trail, as DB.getWeaponTrail names it (DBManager.js:2542-2560: same folder, <that>_<sex><WeaponTrailTable[type]>), when the client has it.
    const trailBase = typeof trails[view] === 'string' && trails[view] ? [...['data', 'sprite', '인간족', sprite], `${sprite}_${suffix}${name(trails[view])}`].join(BS) : null;
    const trail = trailBase && index.get(`${trailBase}.act`) && index.get(`${trailBase}.spr`) ? { act: index.get(`${trailBase}.act`), spr: index.get(`${trailBase}.spr`) } : null;
    const entry = out.get(sprite) ?? { sexes: {}, keys: {} };
    entry.sexes[sex] = { act, spr, trail }; (entry.keys[sex] ??= []).push(key);
    out.set(sprite, entry);
  }
  return out;
}
