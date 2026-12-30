// G8L-211 crash-report 變異表（M36）：本包新增／改動的每個判斷各一個「刪掉」或「改條件」，在記憶體套用（Node registerHooks 換掉載入的原始碼，
// 不寫任何檔），子程序跑真的測試（公開入口：createHuntDiary／takeHuntDiary／pauseDiary／deviceOf／countGl／normalizeHuntDiag、production-telemetry record、
// player-crash-report main／causesOf）；每個變異都要讓測試失敗（殺掉）。錨點先在父程序核對恰好出現一次，錨點失效算這張表壞，不算殺掉。
import assert from 'node:assert/strict';
import test from 'node:test';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const D = 'ops/ro-stack/dashboard/odin-hunt-diary.mjs', P = 'ops/ro-stack/web-experience/production-telemetry.mjs', C = 'scripts/player-crash-report.mjs';
const DIARY_TEST = path.join(root, 'scripts/test-g211-odin-hunt-diary.mjs'), CLI_TEST = path.join(root, 'scripts/test-g211-player-crash-report.mjs');
const MUTANTS = [
  // ---- odin-hunt-diary.mjs: kinds and words
  ['hide-not-a-kind', D, "'show', 'hide', 'enterPress',", "'show', 'enterPress',"], // iphone-hang：KINDS 後面多了 enterPress／step／restored
  ['mode-any-word', D, 'mode: /^(?:hunt|immersive|explore|full)$/', 'mode: /^\\w+$/'],
  ['map-any-text', D, 'map: /^[A-Za-z0-9@._-]{1,24}$/', 'map: /^.{1,24}$/'],
  ['msg-any-text', D, 'msg: /^[^<>\\n]{1,120}$/', 'msg: /^[^]{1,999}$/'],
  ['dev-dropped', D, ', ...(dev && { dev }), ...reopen }', ', ...reopen }'], // iphone-hang 18:00：後面多了 nav／gapS（reopen）
  ['home-truthy', D, "input.home === true && { home: true }", "input.home && { home: true }"],
  // ---- deviceOf
  ['ipad-desktop-site-missed', D, " || (/Macintosh/.test(ua) && nav?.maxTouchPoints > 1)", ''],
  ['browser-last-match', D, 'browser = name; ver = Number(m[1]); break; }', 'browser = name; ver = Number(m[1]); }'],
  ['safari-not-recognised', D, "if (safari) { browser = 'Safari'; ver = Number(safari[1]); }", ''],
  ['home-screen-ignored', D, "let home = nav?.standalone === true;", 'let home = false;'],
  ['display-mode-ignored', D, "try { home ||= win.matchMedia?.('(display-mode: standalone)').matches === true; } catch { /* no media query */ }", ''],
  ['web-version-dropped', D, 'web: globalThis.__webExperienceTelemetryConfig?.web ?? undefined', 'web: undefined'],
  // ---- countGl
  ['gl-null-counted', D, 'if (o) live[key]++; return o;', 'live[key]++; return o;'],
  ['gl-double-delete', D, "if (o && typeof o === 'object' && !o.diaryGone) {", "if (o && typeof o === 'object') {"],
  // ---- carry / take
  ['carry-every-time', D, 'if (!storage || carried.has(storage)) return;', 'if (!storage) return;'],
  ['carry-not-cleared', D, "try { storage.removeItem(DIARY.key); storage.removeItem(`${DIARY.key}.dev`); } catch { /* storage refused */ }", ''],
  ['take-twice', D, "carried.set(storage, { rows: [], dev: null });", ''],
  ['clean-end-reported', D, "unclean = rows.at(-1)?.kind !== 'hide'", 'unclean = true'], // 原文改寫過（斷界聲音那次），錨點跟上；意思不變：正常離開也被當成當機回報
  // ---- pause (takeover)
  ['paused-notes-kept', D, "if (page.paused && kind !== 'hide') return;", ''],
  ['no-hide-on-takeover', D, "if (on) page.current?.note('hide');", ''],
  // ---- note / frame / listeners
  ['dev-not-written', D, "if (kind === 'tick') storage?.setItem(`${DIARY.key}.dev`, JSON.stringify(deviceOf(win.navigator, win)));", ''],
  ['error-every-time', D, 'if (!msg || msg === lastMsg || harmless(msg)) return;', 'if (!msg || harmless(msg)) return;'],
  ['harmless-kept', D, ' || harmless(msg)) return;', ') return;'], ['cli-harmless-is-cause', C, ' && !harmless(r.msg)', ''],
  ['msg-not-cleaned', D, ".replace(/[<>\\n]/g, ' ')", ''],
  ['file-full-url', D, ".split(/[?#]/)[0].split('/').pop()", ''],
  ['pagehide-ignored', D, "on(win, 'pagehide', () => { flush(); note('hide'); });", ''],
  ['hidden-inverted', D, "win.document.visibilityState === 'hidden'", "win.document.visibilityState !== 'hidden'"],
  ['show-keeps-window', D, 'else { from = null; note(\'show\'); }', "else { note('show'); }"],
  ['error-ignored', D, "on(win, 'error', e => fault(e?.message, e?.filename));", ''],
  ['rejection-ignored', D, "on(win, 'unhandledrejection', e => fault(e?.reason?.message ?? e?.reason));", ''],
  ['first-frame-counted', D, 'comicMax = 0; bit = fresh(); return; }', 'comicMax = 0; bit = fresh(); }'],
  ['live-not-recorded', D, '...s, tex: live.tex, buf: live.buf,', '...s,'], // iphone-hang：live 多了 texBytes，改成逐欄寫
  ['up-not-recorded', D, "note('tick', { up, ...s,", "note('tick', { ...s,"],
  // ---- production-telemetry.mjs: the crash line
  ['server-no-time', P, 'at: now(), charId', 'charId'],
  ['server-no-character', P, 'charId: Number(identity.characterId) || null', 'charId: null'],
  ['server-unknown-is-real', P, "isTest: typeof identity.isTest === 'boolean' ? identity.isTest : null", 'isTest: identity.isTest === true'],
  ['server-no-test-ua', P, 'testUa: identity.testUa === true', 'testUa: false'],
  // ---- player-crash-report.mjs
  ['cli-tests-listed', C, 'line.isTest !== true && ', ''],
  ['cli-test-ua-listed', C, ' && line.testUa !== true', ''],
  ['cli-clean-listed', C, ' && line.unclean === true', ''],
  ['cli-seen-again', C, 'timeOf(c) > seen', 'timeOf(c) >= seen'],
  ['cli-state-not-saved', C, 'renameSync(`${state}.tmp`, state);', ''],
  ['cli-mode-not-grouped', C, "・${MODE[last.mode] ?? '模式不明'}", ''],
  ['cli-map-not-grouped', C, "・${last.map ?? '地圖不明'}", ''],
  ['cli-leak-two-rows', C, 't.length >= 3 &&', 't.length >= 2 &&'],
  ['cli-leak-any-order', C, 't.every((r, i) => !i || r[k] >= t[i - 1][k]) && ', ''],
  ['cli-lost-ignored', C, "rows.some(r => r.kind === 'lost')", 'false'],
  ['cli-heavy-any-fall', C, 'low < best / 2', 'low < best'],
  ['cli-heavy-no-long-frame', C, '&& worst >= 1000', ''],
  ['cli-error-ignored', C, "rows.filter(r => r.kind === 'error' && !harmless(r.msg)).at(-1)", 'null'],
  ['cli-restart-far', C, 'const NEAR_MS = 2 * 60 * 1000;', 'const NEAR_MS = 20 * 60 * 1000;'],
  ['cli-days-all', C, 'timeOf(c) >= now - days * 86400000', 'true'],
  ['cli-days-unchecked', C, 'if (!(days > 0)) throw', 'if (false) throw'],
  ['level-lost-on-clean-end', D, "SENT = new Set(['strike', 'level', 'fxprobe', 'pace', 'warm', 'skip', 'film', 'voice', 'art', 'rec', 'hero'])", "SENT = new Set(['strike', 'fxprobe', 'pace', 'warm', 'skip', 'film', 'voice', 'art', 'rec', 'hero'])"],
  ['pace-not-sent', D, "SENT = new Set(['strike', 'level', 'fxprobe', 'pace', 'warm', 'skip', 'film', 'voice', 'art', 'rec', 'hero'])", "SENT = new Set(['strike', 'level', 'fxprobe', 'warm', 'skip', 'film', 'voice', 'art', 'rec', 'hero'])"], // 中控 12/23：平常的格距分布，正常離開也要送
  ['pace-any-length', D, 'if (!p || p.n < PACE.least) return;', 'if (!p) return;'],
  ['pace-one-situation', D, "key = [map, mode, full, look, mobs >= PACE.crowd, bake, astc, keys, dry, cut].join()", "key = [map, mode, full].join()"],
  ['pace-no-cause', D, 'bit.why = causeOf(was, { prog: live.prog, tex: live.tex, bytes: live.texBytes }, loading());', ''],
  ['pace-probe-counted', D, 'rest() { from = null; }', 'rest() {}'],
  ['report-too-big', D, "if (!out || JSON.stringify(out).length <= MOST) break;", 'break;'], // 使用者 12/23：正常離開也要拿得到平衡器的升降
  ['level-washed-away', D, '[...own.slice(0, first), ...own.slice(first).slice(-late)]', '[]'],
  ['level-no-place', D, 'load: s.load, mobs: s.mobs, full: s.full, look: s.look, bake: s.bake, astc: s.astc, keys: s.keys, dry: s.dry, cut: s.cut, sizeBad: s.sizeBad, gone: s.gone, ...step', '...step'],
  ['cli-new-needs-state', C, "if (!state) throw new Error('--new 要 --state <檔>');", ''],
];
const HOOK = `import { registerHooks } from 'node:module';
const m = JSON.parse(process.env.G211_CRASH_MUTANT);
registerHooks({ load(url, context, next) { const r = next(url, context); if (decodeURIComponent(url.split('?')[0]).endsWith('/' + m.file)) return { ...r, source: String(r.source).replace(m.from, m.to) }; return r; } });`;
// NODE_TEST_CONTEXT 清掉：外層 node --test 設的，留著子程序就不印 TAP、改走內部協定。
// 子程序在暫存目錄跑：變異（例如拿掉 --state 檢查）寫出的檔不會落進工作樹。
const scratch = mkdtempSync(path.join(tmpdir(), 'crash-mutants-'));
test.after(() => rmSync(scratch, { recursive: true, force: true }));
const ENV = { ...process.env }; delete ENV.NODE_TEST_CONTEXT;
const run = ([name, file, from, to]) => new Promise(done => execFile(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(HOOK)}`, '--test', '--test-reporter=tap', '--test-timeout=60000', DIARY_TEST, CLI_TEST],
  { cwd: scratch, timeout: 120000, env: { ...ENV, NODE_OPTIONS: '--max-old-space-size=512', G211_CRASH_MUTANT: JSON.stringify({ file, from, to }) } },
  (error, stdout) => done({ name, killed: Boolean(error) && /^# fail [1-9]/m.test(stdout), passed: !error && /^# pass [1-9]/m.test(stdout), timedOut: error?.killed === true, tail: String(stdout).slice(-300) })));

void test('every anchor is in its file exactly once', () => {
  for (const [name, file, from] of MUTANTS) assert.equal(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').split(from).length, 2, `${name}: anchor`);
});
void test('the unmutated tree passes (the control)', { timeout: 120000 }, async () => {
  const control = await run(['control', D, 'export const DIARY', 'export const DIARY']);
  assert.equal(control.passed, true, `control must pass: ${control.tail}`);
});
void test('every mutant is killed', { timeout: 900000 }, async () => {
  const results = [];
  for (let i = 0; i < MUTANTS.length; i += 2) results.push(...await Promise.all(MUTANTS.slice(i, i + 2).map(run)));
  for (const r of results) console.log(`${r.killed ? 'KILLED  ' : r.timedOut ? 'TIMEOUT ' : 'SURVIVED'} ${r.name}`);
  assert.deepEqual(results.filter(r => !r.killed).map(r => r.name), []);
});
