#!/usr/bin/env node
// G8L-211 事件亂餵：真的舞台打包檔、真的技能表與特效表，把每一種事件 × 誰對誰（在、不在畫面裡）× 帶獵鷹／狼 × 全部技能、狀態、特效編號餵一遍，看有沒有哪一個會讓原廠丟錯。
//   12/24 就是這樣找到大地尖刺那批的（一個事件讓奧丁之眼整個退回「地圖準備中」）。改了 vendor、打包替換、事件路由之後跑一次；合併、上線前的自動檢查跑精簡版。
//   node scripts/g211-event-fuzz.mjs [--full [--from <第幾段開始>]] [--dir <工作樹>] [--browser chromium|webkit]
//     精簡（約 4 萬個事件，1 分鐘左右）：四種誰對誰、兩個對象；--full：三十六種誰對誰（約 35 萬個），分 15 段，每段重開一次瀏覽器，最高約 1.4 GB；中斷了用 --from 接著跑。編號一個都不跳。
//   離線：伺服器與測試頁用 phone-lab（scripts/phone-lab-estimate.mjs），不登入、不連遊戲伺服器。要先有打包檔（node scripts/gen-odin-rbl-bundle.mjs）與素材。
//   舞台遇到丟錯會跳過並在主控台印一行（odin-event-guard.mjs），這裡收那些行：一種都沒有＝結束碼 0；有＝列出來、結束碼 1。
import { resolve } from 'node:path';
import { browser, page, serve, tap } from './phone-lab-estimate.mjs';

const arg = name => { const i = process.argv.indexOf(name); return i < 0 ? undefined : process.argv[i + 1]; }, full = process.argv.includes('--full'), dir = resolve(arg('--dir') ?? new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
// 編號範圍照伺服器（rAthena）：skill_db、EFST 最大 1688、EF_MAX 1243、UNT_MAX 400、HAT_EF 267、ET_MAX 88
const RANGE = { sk: [[1, 800], [1001, 1020], [2001, 2620], [3001, 3050], [5001, 5080], [5201, 5510], [6001, 6010], [6501, 6525], [8001, 8060], [8201, 8245], [8401, 8460], [8601, 8605], [10000, 10020]], sc: 1700, ef: 1250, unit: 400, hat: 270, emo: 90 };
// 一段＝開一次瀏覽器。pairs：[誰, 對誰]，編號是 feed 裡 who 的第幾個；ids：對誰餵特效、狀態、表情那些；rest：地面技能、掉落物、離場
const PAIRS = Array.from({ length: 36 }, (_, i) => [Math.floor(i / 6), i % 6]), PARTS = full ? [...Array.from({ length: 12 }, (_, k) => ({ pairs: PAIRS.slice(k * 3, k * 3 + 3), ids: [] })), { pairs: [], ids: [5], rest: true }, { pairs: [], ids: [1] }, { pairs: [], ids: [3] }] : [{ pairs: [[1, 3], [1, 5], [2, 5], [5, 3]], ids: [5, 1], rest: true }];

// 在頁面裡餵
async function feed([all, R, part]) {
  const L = globalThis.phoneLab, wait = () => new Promise(ok => setTimeout(ok, 0)); globalThis.__tap.mute = 'all'; await L.open(); await L.setup({ map: 'prt_fild08', weather: 'clear', hour: 15, calm: true });
  const me = L.hero(), look = job => [job, 1, 11, 0, 0, 0, 0, 0, 0, 0, 1, 0], step = async n => { for (let i = 0; i < n; i++) L.step(); await wait(); }; let n = 0;
  const rest = async i => { if (!all || i % 200 !== 199) return; for (let k = 0; k < 33; k++) await step(60); globalThis.__tap.mute = false; for (let k = 0; k < 4; k++) { await new Promise(ok => setTimeout(ok, 150)); L.step(); } globalThis.__tap.mute = 'all'; }; // 全掃：每 200 個讓遊戲時鐘走 33 秒，原廠把 30 秒沒人用的圖清掉（瀏覽器空檔才清，要給它真的時間；真的畫幾格，顯示卡才會還）；不然上千招的特效圖全疊在記憶體裡
  const give = e => { n++; try { L.local({ at: Date.now(), ...e }); } catch (error) { console.warn('Odin event skipped', `${e.e} ${e.sk ?? e.type ?? e.ef ?? e.kind ?? ''}`, error); } }; // 沒有守衛的舊版會直接丟出來
  const born = (id, kd, cls, more = {}) => give({ e: 'in', id, kd, cls, x: me.x + 2, y: me.y + 1, dir: 4, st: 0, spd: 150, opt: 0, lv: 50, nm: '', src: 'sight', ...(kd === 'pc' && { look: look(cls) }), ...more });
  const HAWK = 60001, WOLF = 60002, MOB = 60003, CART = 60004, GONE = 69999, now = Date.now(); born(HAWK, 'pc', 4012, { opt: 0x10 }); born(WOLF, 'pc', 4056, { opt: 0x100000 }); born(MOB, 'mob', 1002, { src: 'spawn' }); born(CART, 'pc', 4011, { opt: 0x8, w: { t0: now, tx: me.x + 3, ty: me.y + 1 } }); born(60005, 'npc', 45, { sz: 1 }); await step(30);
  const who = [me.id, HAWK, WOLF, MOB, CART, GONE], skills = R.sk.flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, k) => a + k));
  for (const [s, t] of part.pairs.map(p => p.map(i => who[i]))) {
    for (const [i, sk] of skills.entries()) { await rest(i); give({ e: 'skl', s, t, sk, lv: 5, amo: 300, dmo: 200, dmg: 100, div: 2, ty: 8 }); if (all) give({ e: 'skl', s, t, sk, lv: 5, amo: 300, dmo: 200, dmg: 0, div: 1, ty: 6 }); give({ e: 'use', s, t, sk, val: 5, ok: 1 }); give({ e: 'cast', s, t, x: 0, y: 0, sk, ms: 500, el: 1 }); if (t === GONE || !all) give({ e: 'gnd', s, sk, lv: 5, x: me.x, y: me.y }); if (sk % 60 === 0) await step(2); }
    for (let ty = 0; ty < 14; ty++) { const hit = ty < 1 || ty > 3; give({ e: 'act', s, t, amo: 300, dmo: 200, dmg: hit ? 50 : 0, div: 1, ty, dmg2: hit ? 10 : 0 }); } await step(30); // 1～3：撿、坐、站，沒有傷害
  }
  for (const id of part.ids.map(i => who[i])) {
    for (const [e, more] of Object.entries({ mv: { fx: me.x, fy: me.y, tx: me.x + 1, ty: me.y + 1, t0: now, spd: 150 }, stop: { x: me.x, y: me.y }, slide: { x: me.x, y: me.y }, hp: { hp: 1, mhp: 2 }, cancel: {}, mvp: {}, look: { look: look(7) } })) give({ e, id, ...more });
    for (let ty = 0; ty < 12; ty++) { give({ e: 'misc', id, ty }); give({ e: 'petstate', id, ty, v: 1 }); } for (let emo = 0; emo < R.emo; emo++) { give({ e: 'emo', id, emo }); give({ e: 'petact', id, v: emo * 10 }); } for (let k = 0; k < R.hat; k++) for (const on of [1, 0]) give({ e: 'hat', id, on, ids: [k] });
    for (const effect of [1, 2, 4, 16, 64, 0x100000, 0x8000, 0]) for (const body of [0, 1, 2, 3, 4, 6]) give({ e: 'opt', id, body, health: 1, effect });
    for (let ef = 0; ef < R.ef; ef++) { await rest(ef); give({ e: 'fx', id, ef }); if (ef % 60 === 0) await step(2); } for (let type = 0; type < R.sc; type++) { await rest(type); for (const on of [1, 0]) for (const ms of all ? [undefined, 1000] : [undefined]) give({ e: 'sc', id, type, on, ...(ms && { ms, v1: 1, v2: 1, v3: 1 }) }); if (type % 60 === 0) await step(2); } await step(30);
  }
  if (!part.rest) return { n, stage: L.look().feed };
  for (let kind = 126; kind <= R.unit; kind++) for (const src of [GONE, HAWK]) give({ e: 'unit', id: 70000 + kind + (src === GONE ? 0 : 500), src, x: me.x, y: me.y, kind, range: 1, lv: 5 }); await step(30);
  for (const src of ['fall', 'sight']) for (let eff = 0; eff < 7; eff++) give({ e: 'item', id: 71000 + eff, nid: 501, idf: 1, x: me.x, y: me.y, sx: 3, sy: 3, n: 1, src, eff, mode: eff }); for (const kind of [5, 7]) give({ e: 'rec', kind, amt: 10 });
  for (let why = 0; why < 5; why++) { give({ e: 'out', id: GONE, why }); born(61000 + why, 'pc', 4012, { opt: 0x10 }); give({ e: 'out', id: 61000 + why, why }); } for (const id of [71000, 71099]) give({ e: 'itemdel', id }); for (const id of [70126, 79000]) give({ e: 'unitdel', id }); await step(120);
  return { n, stage: L.look().feed };
}

const srv = await serve(dir), holes = new Set(), note = text => holes.add(text.replace(/https?:\S+?\.js[^\s:]*/g, '').split('\n').slice(0, 3).map(l => l.trim()).join(' ← ').slice(0, 240)); let open = null, code = 1, n = 0, out = null; const t0 = Date.now();
try {
  for (const [k, part] of PARTS.entries()) {
    if (k + 1 < Number(arg('--from') ?? 1)) continue; open = await browser(arg('--browser') ?? 'chromium'); const { pg } = await page(open.b, srv.url, tap); pg.setDefaultTimeout(0); pg.on('console', m => { if (/^Odin (?:event skipped|Legacy stage failed)/.test(m.text())) note(m.text()); }); pg.on('pageerror', e => note(`畫的時候 ${e.stack ?? e.message}`));
    const r = await pg.evaluate(feed, [full, RANGE, part]); n += r.n; out ??= r.stage?.failed; await open.close(); open = null; if (full) console.log(`第 ${k + 1}/${PARTS.length} 段：${r.n} 個事件，到這裡丟錯 ${holes.size} 種`);
  }
  console.log(`餵了 ${n} 個事件，${Math.round((Date.now() - t0) / 1000)} 秒；丟錯 ${holes.size} 種${out ? `；★舞台退出：${out}` : ''}`); for (const line of holes) console.log(`★ ${line}`); code = holes.size || out ? 1 : 0;
} finally { await open?.close(); await srv.close(); }
process.exitCode = code;
