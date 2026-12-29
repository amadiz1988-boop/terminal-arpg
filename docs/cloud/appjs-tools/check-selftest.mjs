// 用法：node check-selftest.mjs <worktree> [baseRef=origin/main]  → 把 head 的頁面檔複製到暫存目錄，逐一套變異跑 check.mjs：控制組要 PASS，每個變異要 FAIL。
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
const wt = path.resolve(process.argv[2]), baseRef = process.argv[3] ?? 'origin/main';
const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1'));
const D = 'ops/ro-stack/dashboard';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'm-check-'));
const { PLAYER_PAGE_FILES: files } = await import(new URL(`file:///${wt.replace(/\\/g, '/')}/scripts/lib/player-page-source.mjs`).href);
// base＝base 版本上、head 清單裡已存在的頁面檔（check.mjs 的 dir: 形式）
const base = path.join(tmp, 'base'); fs.mkdirSync(base);
for (const f of files) { try { fs.writeFileSync(path.join(base, f), execFileSync('git', ['-C', wt, 'show', `${baseRef}:ops/ro-stack/dashboard/${f}`], { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] })); } catch { /* base 沒有的新檔 */ } }
const reset = () => {
  fs.mkdirSync(path.join(tmp, D), { recursive: true }); fs.mkdirSync(path.join(tmp, 'scripts/lib'), { recursive: true });
  for (const f of files) fs.copyFileSync(path.join(wt, D, f), path.join(tmp, D, f));
  fs.copyFileSync(path.join(wt, 'scripts/lib/player-page-source.mjs'), path.join(tmp, 'scripts/lib/player-page-source.mjs'));
};
const edit = (f, fn) => { const p = path.join(tmp, D, f); fs.writeFileSync(p, fn(fs.readFileSync(p, 'utf8'))); };
const run = () => spawnSync(process.execPath, [path.join(here, 'check.mjs'), tmp, `dir:${base}`], { encoding: 'utf8' });
const cases = [
  ['control', () => {}, 0, /CHECK PASS/],
  ['one byte changed in a moved declaration', () => edit('player-tables.js', t => t.replace("prontera: '普隆德拉'", "prontera: '普隆德拉 '")), 1, /VERBATIM/],
  ['two moved declarations swapped', () => edit('player-tables.js', t => { const l = t.split('\n'); const a = l.findIndex(x => x.startsWith('const gfxSetting =')), b = l.findIndex(x => x.startsWith('const glassSetting =')); [l[a], l[b]] = [l[b], l[a]]; return l.join('\n'); }), 1, /ORDER/],
  ['a top-level statement moved into a new file', () => { let s; edit('app.js', t => { const l = t.split('\n'); const i = l.findIndex(x => x.startsWith('globalThis.minimapRUM =')); s = l.splice(i, 1)[0]; return l.join('\n'); }); edit('player-telemetry.js', t => t + s + '\n'); }, 1, /STATEMENT/],
  ['a declaration dropped', () => edit('player-tables.js', t => t.replace(/^const glassSetting = .*\n/m, '')), 1, /DECLS/],
  ['a declaration reading the DOM at load moved early', () => { let s; edit('app.js', t => { const l = t.split('\n'); const i = l.findIndex(x => x.startsWith('const petsEnabled =')); s = l.splice(i, 1)[0]; return l.join('\n'); }); edit('player-tables.js', t => t.replace(/^(const mapNames = \{)$/m, `${s}\n$1`)); }, 1, /LOAD-TIME document|ORDER/],
  // combatAudio（player-tables.js）載入當下讀 combatSounds；把 combatSounds 整段（逐字）挪到 app.js 尾端＝比 combatAudio 晚宣告
  ['a moved initializer reads a later-loaded file at load (TDZ)', () => { let cut; edit('player-tables.js', t => { const l = t.split('\n'); const a = l.findIndex(x => x.startsWith('const combatSounds =')); const b = l.findIndex((x, i) => i > a && x.startsWith('}')); cut = l.splice(a, b - a + 1).join('\n'); return l.join('\n'); }); edit('app.js', t => t + '\n' + cut); }, 1, /TDZ player-tables\.js:combatAudio -> combatSounds/],
  // 既有檔前 3 行只准多一行帶 PLAYER_PAGE_MARKER 的註解（M8 chat-channels.js）；多出程式行要擋
  ['a code line added to the header of an existing page file', () => edit('player-tables.js', t => 'void 0; // player-page-source.mjs' + String.fromCharCode(10) + t), 1, /LINES|STATEMENT|VERBATIM/],
];
let bad = 0;
for (const [name, mutate, want, re] of cases) {
  fs.rmSync(path.join(tmp, D), { recursive: true, force: true }); reset(); mutate();
  const r = run(); const out = r.stdout + r.stderr;
  const ok = (r.status === want) && re.test(out);
  if (!ok) bad++;
  console.log(`${ok ? 'OK  ' : 'BAD '} ${name}: rc=${r.status} ${(out.match(/^(VERBATIM|LINES|DECLS|STATEMENT|ORDER|TDZ|LOAD-TIME|CHECK)[^\n]*/m) ?? [''])[0].slice(0, 120)}`);
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(bad ? `SELFTEST FAIL ${bad}` : `SELFTEST PASS ${cases.length}`);
process.exit(bad ? 1 : 0);
