#!/usr/bin/env node
// 素材共用守門（11/29 使用者：素材共用、不准重複新增）。
// 掃 docs/project-control/*-private-assets.json 裡所有帶 sha256 的檔案項目；
// 同一個 sha256 出現在兩份以上紀錄＝重複放了第二份。現有重複記在基準檔，只准變少；新增的重複直接失敗。
// 用法：node scripts/check-private-assets-shared.mjs [--write-baseline]
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const dir = join(root, 'docs/project-control');
const baselinePath = join(root, 'scripts/fixtures/private-assets-shared-baseline.json');
const HEX = /^[0-9a-f]{64}$/;
const SOURCE_KEYS = new Set(['inputs', 'textureSources', 'sources']);

export function collect(records) {
  const owners = new Map(); // sha -> Set(record)
  for (const [name, json] of records) {
    const walk = (v) => {
      if (Array.isArray(v)) return v.forEach(walk);
      if (!v || typeof v !== 'object') return;
      // 標 excluded:true 的列＝沒放上正式機（例：odin-a0v3 deferred 的 2308／2309 頭飾），同來源檔紀錄，不算第二份（G8L-211 A1）。
      if (v.excluded === true) return;
      if (typeof v.sha256 === 'string' && HEX.test(v.sha256)) {
        if (!owners.has(v.sha256)) owners.set(v.sha256, new Set());
        owners.get(v.sha256).add(name);
      }
      // 來源檔紀錄（轉檔前的原始檔雜湊）不是正式機上的檔，不算重複。
      for (const k of Object.keys(v)) if (!SOURCE_KEYS.has(k)) walk(v[k]);
    };
    walk(json);
  }
  return [...owners].filter(([, s]) => s.size > 1).map(([sha, s]) => ({ sha, records: [...s].sort() }))
    .sort((a, b) => a.sha.localeCompare(b.sha));
}

export function compare(dups, baseline) {
  const allowed = new Set(baseline);
  return dups.filter((d) => !allowed.has(d.sha));
}

if (process.argv[1]?.endsWith('check-private-assets-shared.mjs')) {
  const files = readdirSync(dir).filter((f) => f.endsWith('-private-assets.json')).sort();
  const dups = collect(files.map((f) => [f, JSON.parse(readFileSync(join(dir, f), 'utf8'))]));
  if (process.argv.includes('--write-baseline')) {
    writeFileSync(baselinePath, JSON.stringify(dups.map((d) => d.sha), null, 1) + '\n');
    console.log(`PRIVATE_ASSETS_SHARED baseline written: ${dups.length}`);
    process.exit(0);
  }
  const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
  const fresh = compare(dups, baseline);
  if (fresh.length) {
    console.error(`PRIVATE_ASSETS_SHARED FAIL: ${fresh.length} 個檔案在兩份以上素材紀錄重複（請改成引用已部署的那份，不要再放一份）：`);
    for (const d of fresh.slice(0, 20)) console.error(`  ${d.sha}  ${d.records.join(' , ')}`);
    process.exit(1);
  }
  const fixed = baseline.length - dups.length;
  console.log(`PRIVATE_ASSETS_SHARED PASS: 重複 ${dups.length}（基準 ${baseline.length}${fixed > 0 ? `，已減少 ${fixed}，請用 --write-baseline 下修` : ''}）`);
}
