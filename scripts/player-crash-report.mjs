#!/usr/bin/env node
// G8L-211 crash-report（使用者 12/17）：中控的本機指令，讀 dashboard 既有滾動檔 web-experience-telemetry-*.ndjson 裡的疑似當機（immersive_hunt_diag，
// 只有上一頁在可見中沒有正常離開才會送來，odin-hunt-diary.mjs），不連線、不對外發送。
//   node scripts/player-crash-report.mjs --new --state <檔> [--dir <runtime>/dashboard]：只列上次之後新增的真人疑似當機，同類（裝置＋模式＋地圖）一行附次數；沒有就不輸出、exit 0。
//   node scripts/player-crash-report.mjs --days N [--dir ...]：最近 N 天的真人疑似當機，同樣分組（滾動檔只保留約一天，見 production-telemetry.mjs hotWindowMs）。
//   node scripts/player-crash-report.mjs --strike --days N [--dir ...]：諸神黃昏斷界每一刀的聲音有沒有響、抓節奏每一下早或晚幾毫秒，最後一段是各速度的平均（R42；真機日記的 strike 那幾筆，玩家下次開頁才送來；測試帳號也列、標出來）。
//   node scripts/player-crash-report.mjs --level --days N [--dir ...]：畫質平衡器每次升降（使用者 12/23：待機也收到最低）：哪級到哪級、原因、當時一秒平均幾毫秒、是否還在載圖、怪數、全螢幕、抬頭；玩家下次開頁才送來，測試帳號也列、標出來。
//   node scripts/player-crash-report.mjs --fxprobe --days N [--dir ...]：手機一鍵實測（?fxprobe=1）的結果：快測、細測、耐熱；免登入測試頁（phone-lab.html）送來的也列在這裡。
//   node scripts/player-crash-report.mjs --skip --days N [--dir ...]：奧丁之眼跳過的事件（單一事件丟錯，舞台沒退出；odin-event-guard.mjs）：事件種類、技能或狀態編號、錯誤訊息、在哪張圖。同一種錯每次開頁一筆。
//   node scripts/player-crash-report.mjs --warm --days N [--dir ...]：開頁後每 3 分鐘的平均（同一頁一行，從早到晚；越後面越久＝手機降速）。
//   node scripts/player-crash-report.mjs --pace --days N [--dir ...]：平常每格隔多久（同一種情況一段一筆：60／30／20 格與更慢各幾成、主程式毫秒、最慢那格在做什麼）。
// 其他報表測試帳號（is_test、UA 含 G211TEST）一律不列。對照同一時間的伺服器重啟（含部署換版：每次都重開 dashboard），來源是 dashboard 每次啟動的 *.out.log 第一行 at。
import { readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { causeText, decode, explain } from '../ops/ro-stack/dashboard/odin-fxprobe.mjs';
import { harmless } from '../ops/ro-stack/dashboard/odin-hunt-diary.mjs';
import { decode as decodeLab, explain as explainLab } from '../ops/ro-stack/dashboard/phone-lab-result.mjs';

const OS = { ios: 'iOS', android: 'Android', desktop: '桌機' }, MODE = { hunt: '狩獵', immersive: '沉浸', explore: '探索', full: '全開' };
const WHY = { slow: '一秒平均太慢', long: '單獨卡住一格（毫秒＝那一格）', heat: '同樣畫面慢慢變慢（發燙）', crowd: '怪群先讓', storm: '暴雨先讓', enter: '第一次沉浸先讓', back: '忙完還原', try: '試著升一級', retry: '試升失敗退回' };
const NEAR_MS = 2 * 60 * 1000; // 重啟在當機最後一筆前後 2 分鐘內＝重疊
const ticks = rows => rows.filter(r => r.kind === 'tick');
// 可能原因：規則只寫在這裡，每條回依據字串或 null；都不中＝原因不明（不猜）。
export const CAUSES = [
  ['資源沒清', rows => { // 貼圖／緩衝存活數最後 3 筆以上一路上升
    const t = ticks(rows).slice(-4).filter(r => Number.isFinite(r.tex) || Number.isFinite(r.buf));
    const up = k => t.length >= 3 && t.every((r, i) => !i || r[k] >= t[i - 1][k]) && t.at(-1)[k] > t[0][k];
    return up('tex') || up('buf') ? `貼圖 ${t[0].tex}→${t.at(-1).tex}、緩衝 ${t[0].buf}→${t.at(-1).buf}（連續 ${t.length} 筆上升）` : null;
  }],
  ['顯示記憶體不足', rows => (rows.some(r => r.kind === 'lost') ? '畫面的 WebGL context lost' : null)],
  ['畫面太重', rows => { // 最後 3 筆幀率掉到前面最好的一半以下，且最長一幀 ≥1 秒
    const t = ticks(rows), last = t.slice(-3), best = Math.max(...t.slice(0, -3).map(r => r.fps ?? 0), 0); // 前面沒有可比的：best 0，不成立
    const low = Math.min(...last.map(r => r.fps ?? Infinity)), worst = Math.max(...last.map(r => r.worstMs ?? 0));
    return low < best / 2 && worst >= 1000 ? `幀率 ${best}→${low}、最長一幀 ${worst} ms` : null;
  }],
  ['程式錯誤', rows => { const e = rows.filter(r => r.kind === 'error' && !harmless(r.msg)).at(-1); return e ? `${e.msg ?? ''}（${e.file || '檔名不明'}）` : null; }],
];
export const causesOf = rows => CAUSES.map(([name, rule]) => [name, rule(rows)]).filter(([, why]) => why);
const diary = line => line.actionId === 'immersive_hunt_diag' && Array.isArray(line.rows), real = line => diary(line) && line.unclean === true && line.isTest !== true && line.testUa !== true;
const timeOf = line => (Number.isFinite(line.at) ? line.at : line.timestamp);
export function readCrashes(dir, keep = real) {
  const out = [];
  for (const name of readdirSync(dir).filter(n => /^web-experience-telemetry-.*\.ndjson(?:\.\d+)?$/.test(n)).sort())
    for (const text of readFileSync(join(dir, name), 'utf8').split('\n')) { try { const l = JSON.parse(text); if (keep(l)) out.push(l); } catch { /* partial line */ } }
  return out.sort((a, b) => timeOf(a) - timeOf(b));
}
export function readRestarts(dir) {
  return readdirSync(dir).filter(n => n.endsWith('.out.log')).map(n => {
    try { return Date.parse(JSON.parse(readFileSync(join(dir, n), 'utf8').split('\n')[0]).at); } catch { return NaN; }
  }).filter(Number.isFinite);
}
const hhmm = ms => new Date(ms).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
// 同類（裝置＋模式＋地圖）一行：次數、時間、可能原因與依據、重啟重疊。
export function report(crashes, restarts) {
  const groups = new Map();
  for (const c of crashes) {
    const last = ticks(c.rows).at(-1) ?? c.rows.at(-1), key = `${OS[c.dev?.os] ?? '裝置不明'}・${MODE[last.mode] ?? '模式不明'}・${last.map ?? '地圖不明'}`;
    const g = groups.get(key) ?? { n: 0, at: [], why: new Map(), restart: [], browsers: new Set() }; groups.set(key, g);
    const end = c.rows.at(-1).t ?? timeOf(c);
    g.n++; g.at.push(hhmm(end)); g.browsers.add(`${c.dev?.browser ?? '?'} ${c.dev?.ver ?? ''}${c.dev?.home ? ' 主畫面' : ''}`.trim());
    for (const [name, why] of causesOf(c.rows)) g.why.set(name, why);
    for (const r of restarts) if (Math.abs(r - end) <= NEAR_MS) g.restart.push(hhmm(r));
  }
  return [...groups].map(([key, g]) => `[疑似當機] ${key} ×${g.n}（${[...g.browsers].join('、')}；${g.at.join('、')}）｜可能原因：${
    g.why.size ? [...g.why].map(([n, w]) => `${n}：${w}`).join('；') : '原因不明（沒有資源上升、context lost、幀率急降或錯誤的紀錄）'}${
    g.restart.length ? `｜同時段伺服器重啟／部署：${[...new Set(g.restart)].join('、')}` : ''}`);
}
// 抓節奏：真人每一下差幾毫秒（日記 tap 欄）→ 各玩法、樣式、速度的次數、命中幾成、平均與中位數（只算 ±250 毫秒以內：亂按的不拉歪）。調 odin-strike-ready.mjs RHYTHM.lag 用
export function tapReport(texts) {
  const groups = new Map(); for (const text of texts) { const [style, list = ''] = String(text ?? '').split(':'), [gesture, kind, pace] = style.split('-'); if (!gesture) continue; for (const [, grade, ms] of list.matchAll(/(perfect|great|good|miss)(-?\d+)?/g)) for (const key of ['全部', `玩法 ${gesture}`, ...(gesture === 'ring' ? [`速度 ${pace}`, `樣式 ${kind}`] : [])]) { const g = groups.get(key) ?? { n: 0, hit: 0, dt: [] }; g.n++; if (grade !== 'miss') g.hit++; if (ms !== undefined && Math.abs(ms) <= 250) g.dt.push(Number(ms)); groups.set(key, g); } }
  return [...groups].sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, { n, hit, dt }]) => { dt.sort((a, b) => a - b); return `抓節奏 ${key}：${n} 下、命中 ${Math.round(hit / n * 100)}%${dt.length ? `、平均 ${Math.round(dt.reduce((s, v) => s + v, 0) / dt.length)}、中位 ${dt[dt.length >> 1]} 毫秒（負＝早）` : ''}`; });
}

export function main(argv, { print = console.log, now = Date.now() } = {}) {
  const arg = name => { const i = argv.indexOf(name); return i < 0 ? undefined : argv[i + 1]; };
  const dir = resolve(arg('--dir') ?? join(process.env.RO_RUNTIME_ROOT ?? join(fileURLToPath(new URL('..', import.meta.url)), '.local', 'ro-stack'), 'dashboard'));
  const crashes = readCrashes(dir);
  if (argv.includes('--new')) {
    const state = arg('--state'); if (!state) throw new Error('--new 要 --state <檔>');
    let seen = -Infinity; try { seen = JSON.parse(readFileSync(state, 'utf8')).at; } catch { /* first run: everything is new */ }
    const fresh = crashes.filter(c => timeOf(c) > seen); // shortcut: 同一毫秒收到、跨兩次執行的兩筆會漏後一筆；at 是伺服器時間，實際不會撞
    if (!fresh.length) return 0;
    for (const line of report(fresh, readRestarts(dir))) print(line);
    writeFileSync(`${state}.tmp`, JSON.stringify({ at: timeOf(fresh.at(-1)) })); renameSync(`${state}.tmp`, state);
    return 0;
  }
  const days = Number(arg('--days'));
  if (!(days > 0)) throw new Error('用法：--new --state <檔>、--days N、--strike --days N、--level --days N、--skip --days N、--pace --days N、--warm --days N 或 --fxprobe --days N');
  const each = (kind, say) => { for (const l of readCrashes(dir, diary)) for (const r of l.rows) { const text = r.kind === kind && (r.t ?? timeOf(l)) >= now - days * 86400000 ? say(r, l) : null; if (text !== null) print(`${hhmm(r.t ?? timeOf(l))} 角色 ${l.charId ?? '不明'}${l.isTest === true || l.testUa === true ? '（測試）' : ''} ${OS[l.dev?.os] ?? '裝置不明'} ${l.dev?.browser ?? '?'} ${l.dev?.ver ?? ''}｜${text}`); } return 0; };
  if (argv.includes('--strike')) {
    const taps = []; each('strike', (r, l) => { if (l.isTest !== true && l.testUa !== true) taps.push(r.tap); return `${r.snd ?? '沒有內容'}${r.tap ? `｜${r.tap}` : ''}`; });
    for (const line of tapReport(taps)) print(line); return 0;
  }
  const heat = r => (r.cut === undefined ? '' : `${r.full === 0 ? '' : `、圓鈕${r.keys ? '新' : '舊'}`}、玻璃${r.dry ? '新' : '舊'}、地圖 ${r.cut} 刀`); // 12/25 變熱三樣，真的用到哪一種
  const pack = r => (r.bake === undefined && r.astc === undefined ? '' : `、光影${r.bake ? '新' : '舊'}、貼圖${r.astc ? '新' : '舊'}`) + heat(r); // R120 起才有
  if (argv.includes('--level')) return each('level', r => `開頁後 ${r.up ?? '?'} 秒 ${r.map ?? '地圖不明'}（${MODE[r.mode] ?? '模式不明'}${r.full ? '、全螢幕' : ''}${r.look ? '、抬頭' : ''}）第 ${r.was ?? '?'} → ${r.lv ?? '?'} 級：${WHY[r.step] ?? r.step ?? '原因不明'}，平均 ${r.avgMs ?? '?'} 毫秒${r.main ? `（主程式 ${r.main}）` : ''}，${r.load ? '還在載圖' : '沒在載圖'}，怪 ${r.mobs ?? '?'} 隻${pack(r)}`);
  if (argv.includes('--fxprobe')) return each('fxprobe', r => { const lab = decodeLab(r.fx); return (lab ? explainLab(lab) : explain(decode(r.fx))).join('\n   '); });
  if (argv.includes('--skip')) return each('skip', r => `${r.map ?? '地圖不明'}：跳過 ${r.msg ?? '內容不明'}`);
  if (argv.includes('--warm')) return each('warm', (r, l) => { const all = l.rows.filter(x => x.kind === 'warm'); return all[0] === r ? all.map(x => `第 ${Math.round((x.up ?? 0) / 60)} 分鐘止 ${x.map ?? '地圖不明'}${heat(x)}：平均 ${x.avgMs ?? '?'} 毫秒、60 格 ${x.d16 ?? 0}%、主程式 ${x.main ?? '?'}`).join('｜') : null; });
  if (argv.includes('--pace')) return each('pace', r => `${r.map ?? '地圖不明'}（${MODE[r.mode] ?? '模式不明'}${r.full ? '、全螢幕' : ''}${r.look ? '、抬頭' : ''}，怪 ${r.mobs ?? '?'} 隻、第 ${r.lv ?? '?'} 級${pack(r)}）${r.n ?? '?'} 格：60 格 ${r.d16 ?? 0}%、30 格 ${r.d33 ?? 0}%、20 格 ${r.d50 ?? 0}%、更慢 ${r.d99 ?? 0}%；平均 ${r.avgMs ?? '?'} 毫秒、主程式 ${r.main ?? '?'}；最慢 ${r.worstMs ?? '?'}（${causeText(r.why)}${r.wMain === undefined ? '' : `；那格主程式 ${r.wMain}`}）`);
  const recent = crashes.filter(c => timeOf(c) >= now - days * 86400000), lines = report(recent, readRestarts(dir));
  print(lines.length ? `最近 ${days} 天真人疑似當機 ${recent.length} 次：` : `最近 ${days} 天沒有真人疑似當機`);
  for (const line of lines) print(line);
  return 0;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
