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
export function clientBodyIndex(clientRoot) {
  const index = new Map();
  for (const line of readFileSync(join(clientRoot, 'MANIFEST.csv'), 'utf8').split(/\r?\n/).slice(1)) {
    const c = line.split(',');
    if (!c[1]?.startsWith(`${BODY_DIR}${BS}`) || c.length !== 10 || c[9] !== '1') continue;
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
