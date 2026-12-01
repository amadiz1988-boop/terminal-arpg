// G8L-211 gap 20: the roster's 66 specs against the client, found / missing, and the ids Legacy names them by. Usage: RO_CLIENT_FULL=<client> node scripts/report-odin-rbl-guardians.mjs
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readClientManifest } from './lib/odin-rbl-assets.mjs';
import { SPECS_PATH, legacyIds, pathIndex, resolveSpec } from './lib/odin-rbl-guardians.mjs';

const repo = join(import.meta.dirname, '..');
const specs = JSON.parse(readFileSync(join(repo, SPECS_PATH), 'utf8'));
const index = pathIndex(readClientManifest(process.env.RO_CLIENT_FULL));
const ids = legacyIds();
const inLobby = new Set(Object.values(specs.versions));
console.log('| key | 名稱 | job(id) | 頭飾 view id（空＝以檔名載入） | 披風 | 檔案 | 進素材樹 |\n|---|---|---|---|---|---|---|');
for (const [key, spec] of Object.entries(specs.specs)) {
  const r = resolveSpec(spec, { index, ids });
  console.log(`| ${key} | ${spec.zh} | ${spec.job}(${r.jobId ?? '無 id，以檔名載入'}) | ${r.hatRows.map(h => h.id ?? '-').join(',')} | ${r.robeRows.map(x => x.id ?? '-').join(',') || '無'} | ${r.missing.length ? `缺 ${r.missing.join(' ')}` : '找到'} | ${inLobby.has(key) ? '是' : '否（大廳無此版本）'} |`);
}
