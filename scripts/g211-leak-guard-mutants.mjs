// G8L-211 leak-guard：已知壞樣本必須讓守門測試紅。scripts/lib/leak-guard-mutants.mjs 的 MUTANTS 每一個帶 LEAK_GUARD_MUTANT=<名> 跑該段測試，
// 退出碼不是 0、而且紅在「漏／建立數上限」的斷言上才算殺掉。用法：node scripts/g211-leak-guard-mutants.mjs [名稱片段]
// 每個約 20～40 秒（A 段要播完整張特效表），不進 CI；改到 odin-rbl-effect-free.mjs／odin-rbl-textures.mjs／odin-gfx-light.mjs／odin-tw-damage.mjs 時跑。
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { MUTANTS } from './lib/leak-guard-mutants.mjs';

const only = process.argv[2] ?? '', file = join(import.meta.dirname, 'test-g211-leak-guard.mjs'), rows = [];
for (const [name, [, , , part]] of Object.entries(MUTANTS)) {
  if (!name.includes(only)) continue;
  const t0 = Date.now();
  const run = spawnSync(process.execPath, ['--test', `--test-name-pattern=^${part}\\.`, file], {
    env: { ...process.env, LEAK_GUARD_MUTANT: name, NODE_OPTIONS: '--max-old-space-size=1024' }, encoding: 'utf8', timeout: 180000 });
  const text = `${run.stdout}${run.stderr}`, why = /逐輪增加（漏）[^\n]*\n[^\n]*|每輪建立數超過上限[^\n]*/.exec(text)?.[0]?.replace(/\s+/g, ' ').slice(0, 220) ?? '';
  const killed = run.status !== 0 && Boolean(why);
  rows.push({ name, killed, why: why || text.split('\n').find(l => /Error|✖/.test(l))?.slice(0, 160) || `rc ${run.status}`, sec: Math.round((Date.now() - t0) / 1000) });
  console.log(`${killed ? '殺掉' : '存活'}｜${name}｜${rows.at(-1).why}｜${rows.at(-1).sec}s`);
}
const alive = rows.filter(r => !r.killed);
console.log(`變異 ${rows.length} 個，殺掉 ${rows.length - alive.length}，存活 ${alive.length}`);
process.exitCode = alive.length ? 1 : 0;
