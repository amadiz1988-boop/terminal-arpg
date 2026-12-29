// 用法：node run-each.mjs <wt> <list.txt> <outDir> [budgetSec=540]
// 一次一支跑測試（NODE_OPTIONS=--max-old-space-size=1024），每支一個 log＋rc；已有結果就跳過（檢查點，可續跑）。
// 單支上限預設 600 秒；RUN_EACH_TIMEOUT_MS 可改（base 本來就 500 秒以上的瀏覽器測試，機器忙時用 1500000 重跑，並在報告寫明）。
import fs from 'node:fs'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
const [wt, listFile, outDir, budget = '540'] = process.argv.slice(2);
const files = fs.readFileSync(listFile, 'utf8').trim().split(/\r?\n/).filter(Boolean);
fs.mkdirSync(outDir, { recursive: true });
const t0 = Date.now();
let ran = 0;
for (const f of files) {
  const key = f.replace(/[\\/]/g, '__');
  const rcFile = path.join(outDir, key + '.rc');
  if (fs.existsSync(rcFile)) continue;
  if ((Date.now() - t0) / 1000 > Number(budget)) { console.log(`BUDGET left=${files.filter(x => !fs.existsSync(path.join(outDir, x.replace(/[\\/]/g, '__') + '.rc'))).length}`); process.exit(3); }
  const isTs = f.endsWith('.ts');
  const args = f.startsWith('ops/ro-stack/tests/player-tooling/') && isTs
    ? ['node_modules/vitest/vitest.mjs', 'run', '--config', 'ops/ro-stack/tests/player-tooling/vitest.config.mjs', f]
    : isTs ? ['node_modules/vitest/vitest.mjs', 'run', '--project', 'unit', f]
    : ['--test', '--test-concurrency=1', '--test-timeout=300000', f];
  const s = Date.now();
  const r = spawnSync(process.execPath, args, { cwd: wt, encoding: 'utf8', timeout: Number(process.env.RUN_EACH_TIMEOUT_MS ?? 600000), maxBuffer: 64 << 20,
    env: { ...process.env, NODE_OPTIONS: ('--max-old-space-size=1024 ' + (process.env.EXTRA_NODE_OPTIONS ?? '')).trim(), READ_TRACE_OUT: path.resolve(outDir, key + '.trace'), CI: '1', FORCE_COLOR: '0', NO_COLOR: '1' } });
  const rc = r.status ?? (r.signal ? 'SIG' + r.signal : 'ERR');
  fs.writeFileSync(path.join(outDir, key + '.log'), (r.stdout ?? '') + '\n----STDERR----\n' + (r.stderr ?? '') + (r.error ? '\n' + r.error : ''));
  fs.writeFileSync(rcFile, `${rc}\t${((Date.now() - s) / 1000).toFixed(1)}s\n`);
  ran++;
  console.log(`${rc}\t${((Date.now() - s) / 1000).toFixed(1)}s\t${f}`);
}
console.log(`DONE ran=${ran}`);
