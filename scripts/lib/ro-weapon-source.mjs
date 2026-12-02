import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sha256 } from './ro-weapon-sprite.mjs';

// 客戶端素材樹：raw/<grf>/…（檔名非 [A-Za-z0-9_.-] 的字元存成 `_uXXXX`，見 MANIFEST safe_path），另有 kRO 根（原字元）。
// 同路徑的優先序＝MANIFEST priority（小者先）：event 1 > data0 2 > data 3（DATA.INI 同樣是小者先、先到先用，ro-appearance-source.mjs）；
// kRO 根只補主根沒有的路徑。
export const GRF_ORDER = Object.freeze(['event', 'data0', 'data']);
const safe = (text) => [...text].map(ch => (/[A-Za-z0-9_.-]/.test(ch) ? ch : `_u${ch.codePointAt(0).toString(16).padStart(4, '0')}`)).join('');
export function candidateFiles(roots, rel) {
  const files = [];
  for (const grf of GRF_ORDER) if (roots.raw) files.push({ origin: grf, file: join(roots.raw, grf, ...rel.split('/').map(safe)) });
  if (roots.rawKr) files.push({ origin: 'kr', file: join(roots.rawKr, ...rel.split('/')) });
  return files;
}
// SPR 與 ACT 必須來自同一個來源（同一 GRF）：兩個都在的第一個來源勝出。
export function locatePair(roots, rel) {
  const spr = candidateFiles(roots, `${rel}.spr`), act = candidateFiles(roots, `${rel}.act`);
  for (let i = 0; i < spr.length; i++) if (existsSync(spr[i].file) && existsSync(act[i].file)) return { origin: spr[i].origin, spr: spr[i].file, act: act[i].file };
  return null;
}
export function readPair(pair) {
  const spr = readFileSync(pair.spr), act = readFileSync(pair.act);
  return { spr, act, sprSha256: sha256(spr), actSha256: sha256(act) };
}
