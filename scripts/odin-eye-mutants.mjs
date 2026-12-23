// G8L-211 奧丁之眼 MVP mutation check for ops/ro-stack/dashboard/odin-eye.js (not a test-* file: run by
// tests/ops/odin-eye-mutants.test.ts). Each mutant rewrites the module in memory through a vite transform
// (nothing is written to the product tree) and re-runs tests/ops/odin-eye.test.ts, which must fail.
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { freemem } from 'node:os';
import { watchMemory } from './lib/odin-fx-hook-mutants.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const config = fileURLToPath(new URL('./odin-eye-mutant.vitest.config.mjs', import.meta.url));
const vitest = fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url));

export const mutants = [
  ['open does not remember', 'st.wanted = true; // 按鈕狀態立即反映；LOG 還沒排版時，畫面等尺寸出現才開始\n      remember(st.full ? 2 : 1);', 'st.wanted = true;'],
  ['close does not remember', 'st.wanted = false;\n      remember(0);', 'st.wanted = false;'],
  ['read storage throws through', "try { const v = storage?.getItem(STORAGE_KEY); return v === '2' ? 2 : v === '1' ? 1 : 0; } catch { return 0; }", "const v = storage?.getItem(STORAGE_KEY); return v === '2' ? 2 : v === '1' ? 1 : 0;"],
  ['write storage throws through', "try { storage?.setItem(STORAGE_KEY, String(level)); } catch { /* 無痕或停用儲存：只影響下次開頁是否記得 */ }", "storage?.setItem(STORAGE_KEY, String(level));"],
  ['closed page still runs rAF', '    if (readStored(storage)) restore(readStored(storage));', '    schedule();\n    if (readStored(storage)) restore(readStored(storage));'],
  ['remembered open replays the shockwave', '      st.full = level === 2;\n      open(false);', '      st.full = level === 2;\n      open(true);'],
  ['close keeps the open class', "      win.classList.remove('odin-eye-open');", ''],
  ['close keeps the mask', "      setMask('');\n      win.classList.remove", '      win.classList.remove'],
  ['restore never stops the loop', 'if (st.closeAt !== null && t - st.closeAt > 900) { finishClose(); return; }', 'if (st.closeAt !== null && t - st.closeAt > 900) finishClose();'],
  ['close keeps the observers', '        st.observer?.disconnect(); st.observer = null;', ''],
  ['close keeps the canvases', 'for (const c of [st.under, st.over]) if (c) { c.hidden = true;', 'for (const c of [st.under, st.over]) if (c) { c.hidden = false;'],
  ['restore runs too long', 'if (st.closeAt !== null && t - st.closeAt > 900) { finishClose(); return; }', 'if (st.closeAt !== null && t - st.closeAt > 9000) { finishClose(); return; }'],
  ['close is a toggle no-op', 'function toggle() { if (st.opened || st.wanted) close(); else open(true); }', 'function toggle() { open(true); }'],
  ['button not pressed', "button.setAttribute('aria-pressed', on ? 'true' : 'false');", "button.setAttribute('aria-pressed', 'false');"],
  ['under layer above the log', "if (cls === 'odin-eye-under') log.before?.(c); else log.after?.(c);", 'log.after?.(c);'],
  ['boundary reveals about half', 'P2 = { x: W, y: H * 0.9 }', 'P2 = { x: W, y: H * 1.4 }', 'odin-eye-post.js'],
  ['boundary reveals too little', 'P2 = { x: W, y: H * 0.9 }', 'P2 = { x: W, y: H * 0.5 }', 'odin-eye-post.js'],
  ['collapse starts at the wrong corner', 'const SGN = rawSd(corner.x, corner.y) < 0 ? 1 : -1;', 'const SGN = rawSd(corner.x, corner.y) < 0 ? -1 : 1;', 'odin-eye-post.js'],
  ['wave front collapses inward', 'const R = ((shardTime(t) - st.t0 - 80) / 1000) * f.speed;', 'const R = f.maxDist - ((shardTime(t) - st.t0 - 80) / 1000) * f.speed;'],
  ['restore wave never shrinks', 'motionRate = opening ? 1 : -motionValue / 900;', 'motionRate = opening ? 1 : 0;'],
  ['pending open never starts', '            if (st.wanted && !st.opened) { start(false); return; }\n', ''],
  ['kill on history replay', "if (!node.classList?.contains('event') || node.classList.contains('combat-replay')) continue;", "if (!node.classList?.contains('event')) continue;"],
  ['kill on any line', 'const KILL_LINE = /^\\[擊倒\\]/;', 'const KILL_LINE = /./;'],
  ['kill does not pulse a beam', 'if (st.field.beams.length) pick(st.field.beams).kick = t;', ''],
  ['missing data throws', "    function safe(fn) { try { return typeof fn === 'function' ? fn() : null; } catch { return null; } }", "    function safe(fn) { return typeof fn === 'function' ? fn() : null; }"],
  // R5（12/05 裁定 1b＋B）：每個判斷點各一個（odin-eye.test.ts「R5 連按不換段」殺）
  ['rapid taps change segment', 'if (!quiet || busy()) return;', 'if (busy()) return;'],
  ['quiet boundary exclusive', 'quiet = t - lastTap >= QUIET_MS;', 'quiet = t - lastTap > QUIET_MS;'],
  ['quiet window shorter', 'const QUIET_MS = 400;', 'const QUIET_MS = 300;'],
  ['quiet window longer', 'const QUIET_MS = 400;', 'const QUIET_MS = 500;'],
  ['ignored tap not remembered', 'lastTap = t; if (!quiet || busy()) return;', 'if (!quiet || busy()) return; lastTap = t;'],
  ['locked taps not heard', "for (const k of ['pointerdown', 'mousedown']) bar?.addEventListener(k, tapped, true);", ''],
  ['unlocked press counted twice', 'if (!button.disabled) return; // 沒鎖', '// 沒鎖'],
  ['press left of button counts', 'e.clientX >= r.left && ', ''],
  ['press right of button counts', 'e.clientX <= r.right && ', ''],
  ['press above button counts', 'e.clientY >= r.top && ', ''],
  ['press below button counts', ' && e.clientY <= r.bottom', ''],
  ['pending open not locked', 'st.hold === null && (pending() || Boolean(raf)', 'st.hold === null && (Boolean(raf)'],
  ['pending locks while hidden', 'st.wanted && !st.opened && visible();', 'st.wanted && !st.opened;'],
  ['pending locks while open', 'st.wanted && !st.opened && visible();', 'st.wanted && visible();'],
  ['pending locks without a request', 'st.wanted && !st.opened && visible();', '!st.opened && visible();'],
  // g211-fps-main：按鈕、數字層遮罩沒變就不重寫（odin-eye.test.ts「每幀都問，但……」殺）
  ['button rewritten every frame', 'if (!th || on !== painted.on || lock !== painted.lock || title !== painted.title) {', 'if (true) {'],
  ['button locked for good', ' || lock !== painted.lock', ''],
  ['damage mask rewritten every frame', '      if (masked === value) return;\n', '', 'odin-eye-damage.js'],
  ['damage mask stuck', 'if (masked === value) return;', 'if (masked !== null) return;', 'odin-eye-damage.js'],
  ['no canvas context throws', "const c = st.under, ctx = c?.getContext?.('2d'), f = st.field;", "const c = st.under, ctx = c.getContext('2d'), f = st.field; ctx.save();"],
];

function run([name, from, to, file]) {
  if (freemem() < 4 * 2 ** 30) throw new Error('LOW_MEMORY: a batch needs 4 GiB available');
  return new Promise((resolve) => {
    const env = { ...process.env, ODIN_EYE_MUTANT: JSON.stringify({ from, to, file }), NODE_OPTIONS: '--max-old-space-size=1024' };
    delete env.NODE_TEST_CONTEXT;
    const child = spawn(process.execPath, [vitest, 'run', '--config', config], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env });
    let out = '', invalid = '', stopping = false;
    const stop = reason => {
      if (stopping) return;
      stopping = true; invalid = reason;
      // This handle/PID is the Node executable just spawned above, not a discovered runner or a name match.
      if (process.platform === 'win32') execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
      else child.kill('SIGKILL');
    };
    const watch = watchMemory(child, stop), timer = setTimeout(() => stop('TIMEOUT'), 120000);
    const collect = d => { if (out.length < 4 * 2 ** 20) out += d; };
    child.stdout.on('data', collect); child.stderr.on('data', collect);
    child.on('error', error => { invalid = 'SPAWN_ERROR'; out += String(error); });
    child.on('close', (code, signal) => { clearTimeout(timer); watch.stop(); resolve({ name, code, out, invalid: invalid || (signal ? 'SIGNAL ' + signal : '') }); });
  });
}

export async function runMutants(concurrency = 2) {
  const results = [];
  const queue = [...mutants];
  await Promise.all(Array.from({ length: Math.max(1, Math.min(2, concurrency)) }, async () => {
    while (queue.length) results.push(await run(queue.shift()));
  }));
  // exit 1 = tests failed (killed); anything else (0 survived, 2+ tool error, anchor missing) is not a kill.
  const survived = results.filter((r) => r.code !== 1 || r.invalid).map((r) => r.name);
  const toolErrors = results.filter((r) => r.invalid || r.code !== 0 && r.code !== 1 || /MUTANT_ANCHOR|MEMHOG|out of memory/u.test(r.out)).map((r) => r.name);
  return { total: results.length, survived, toolErrors, results };
}

if (import.meta.url === `file://${process.argv[1].replaceAll('\\', '/')}` || process.argv[1] === fileURLToPath(import.meta.url)) {
  const { total, survived, toolErrors } = await runMutants();
  console.log(JSON.stringify({ total, killed: total - survived.length, survived, toolErrors }));
  process.exit(survived.length || toolErrors.length ? 1 : 0);
}
