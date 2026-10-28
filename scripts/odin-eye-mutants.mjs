// G8L-211 奧丁之眼 MVP mutation check for ops/ro-stack/dashboard/odin-eye.js (not a test-* file: run by
// tests/ops/odin-eye-mutants.test.ts). Each mutant rewrites the module in memory through a vite transform
// (nothing is written to the product tree) and re-runs tests/ops/odin-eye.test.ts, which must fail.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const config = fileURLToPath(new URL('./odin-eye-mutant.vitest.config.mjs', import.meta.url));
const vitest = fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url));

export const mutants = [
  ['open does not remember', 'st.wanted = true; // 按鈕狀態立即反映；LOG 還沒排版時，畫面等尺寸出現才開始\n      writeStored(storage, true);', 'st.wanted = true;'],
  ['close does not remember', 'st.wanted = false;\n      writeStored(storage, false);', 'st.wanted = false;'],
  ['read storage throws through', "try { return storage?.getItem(STORAGE_KEY) === '1'; } catch { return false; }", "return storage?.getItem(STORAGE_KEY) === '1';"],
  ['write storage throws through', "try { storage?.setItem(STORAGE_KEY, on ? '1' : '0'); } catch { /* 無痕或停用儲存：只影響下次開頁是否記得 */ }", "storage?.setItem(STORAGE_KEY, on ? '1' : '0');"],
  ['closed page still runs rAF', '    if (readStored(storage)) open(false);', '    schedule();\n    if (readStored(storage)) open(false);'],
  ['remembered open replays the shockwave', '    if (readStored(storage)) open(false);', '    if (readStored(storage)) open(true);'],
  ['close keeps the open class', "      win.classList.remove('odin-eye-open');", ''],
  ['close keeps the mask', "      setMask('');\n      win.classList.remove", '      win.classList.remove'],
  ['restore never stops the loop', 'if (st.closeAt !== null && t - st.closeAt > 900) { finishClose(); return; }', 'if (st.closeAt !== null && t - st.closeAt > 900) finishClose();'],
  ['close keeps the observers', '        st.observer?.disconnect(); st.observer = null;', ''],
  ['close keeps the canvases', 'for (const c of [st.under, st.over]) if (c) { c.hidden = true;', 'for (const c of [st.under, st.over]) if (c) { c.hidden = false;'],
  ['restore runs too long', 'if (st.closeAt !== null && t - st.closeAt > 900) { finishClose(); return; }', 'if (st.closeAt !== null && t - st.closeAt > 9000) { finishClose(); return; }'],
  ['close is a toggle no-op', 'function toggle() { if (st.opened || st.wanted) close(); else open(true); }', 'function toggle() { open(true); }'],
  ['button not pressed', "button.setAttribute('aria-pressed', on ? 'true' : 'false');", "button.setAttribute('aria-pressed', 'false');"],
  ['under layer above the log', "if (cls === 'odin-eye-under') log.before?.(c); else log.after?.(c);", 'log.after?.(c);'],
  ['boundary reveals about half', 'P2 = { x: W, y: H * 0.9 }', 'P2 = { x: W, y: H * 1.4 }'],
  ['boundary reveals too little', 'P2 = { x: W, y: H * 0.9 }', 'P2 = { x: W, y: H * 0.5 }'],
  ['collapse starts at the wrong corner', 'const SGN = rawSd(corner.x, corner.y) < 0 ? 1 : -1;', 'const SGN = rawSd(corner.x, corner.y) < 0 ? -1 : 1;'],
  ['wave front collapses inward', 'let R = st.opened ? ((t - st.t0 - 80) / 1000) * f.speed : f.maxDist + 60;', 'let R = st.opened ? f.maxDist - ((t - st.t0 - 80) / 1000) * f.speed : f.maxDist + 60;'],
  ['restore wave never shrinks', 'if (st.closeAt !== null) R = Math.min(R, f.maxDist * (1 - (t - st.closeAt - 200) / 450));\n      const base', 'const base'],
  ['pending open never starts', '            if (st.wanted && !st.opened) { start(false); return; }\n', ''],
  ['kill on history replay', "if (!node.classList?.contains('event') || node.classList.contains('combat-replay')) continue;", "if (!node.classList?.contains('event')) continue;"],
  ['kill on any line', 'const KILL_LINE = /^\\[擊倒\\]/;', 'const KILL_LINE = /./;'],
  ['kill does not pulse a beam', 'if (st.field.beams.length) pick(st.field.beams).kick = t;', ''],
  ['missing data throws', "    function safe(fn) { try { return typeof fn === 'function' ? fn() : null; } catch { return null; } }", "    function safe(fn) { return typeof fn === 'function' ? fn() : null; }"],
  ['no canvas context throws', "const c = st.under, ctx = c?.getContext?.('2d'), f = st.field;\n      if (!ctx) return;", "const c = st.under, ctx = c.getContext('2d'), f = st.field;\n      ctx.save();"],
];

function run([name, from, to]) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [vitest, 'run', '--config', config], {
      cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ODIN_EYE_MUTANT: JSON.stringify({ from, to }) },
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
