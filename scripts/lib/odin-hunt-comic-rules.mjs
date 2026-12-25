// G8L-211 狩獵沉浸正式版 第 2 包：漫畫分格（odin-hunt-comic.mjs＋導演的接法）與第 1 包三項遺留的規則表。
// test-g211-odin-hunt-director.mjs 跑它、test-g211-odin-hunt-mutations.mjs 用它殺變異體；rule(director, comic) 兩個模組都從公開匯出驗。
// 期望值出處：B-MODE-SPEC 第 11 條與「漫畫分鏡版型」節（2～5 格、直橫、主角格最大、擊殺合一）；使用者 12/08 23:20「分格不准等大」；
// DESIGN-B §5.6.3（拍子與縮短表）、§5.6.5（面積、頻率 30 秒／15%、轉向回單格、中斷回主機、減少動態硬換）、§5.6.6（效能分級 5／3／0 格）；
// FOCUS-RULES #11／R11（小格全清楚、大格照原鏡型）、COMMON-RULES「★實作時的對焦」（導演輸出的景深模式只准三種）；
// 第 1 包遺留（g211-hunt-b-impl1/REPORT.md §14、§15）：高位鏡用真樹冠、貼地弧次數、近物流速（≤ 每秒 3 弧度）。
import assert from 'node:assert/strict';
import { world, hunt, melee, assertRation, assertMotion } from './odin-hunt-rules.mjs';

const ROLE_SUBJ = new Set(['hero', 'foe', 'next', 'by1', 'by2']);
const inside = (poly, [x, y]) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; };
// 長戰鬥（綠棉蟲級，8 秒一隻）＋旁邊一直有別的怪：分格才排得進來（預估還要打 ≥2 秒）。
function comicHunt(mod, ms, o = {}) {
  const w = world(mod, o); w.panels = o.panels ?? 5; if (o.aspect) w.aspect = o.aspect; w.director.set(true, w.tick); if (o.kinds) { const mob = w.mob; w.mob = (id, x, y) => mob(id, x, y, o.kinds[id % o.kinds.length]); }
  const fight = hunt(w, { killMs: o.killMs ?? 8000, smooth: o.smooth, gap: o.gap }), extra = o.extra ?? 2; let id = 900;
  w.run(ms, tick => { fight(tick); while ([...w.mobs.keys()].filter(k => k >= 900).length < extra) { const h = w.hero.position, a = id * 1.7; w.mob(++id, h[0] + Math.cos(a) * 7, h[1] + Math.sin(a) * 7); } o.each?.(w, tick); });
  return w;
}
const runs = frames => { const list = []; let cur = null; for (const f of frames) { if (f.out?.comic) { if (!cur) list.push(cur = []); cur.push(f); } else cur = null; } return list; };

export const COMIC_RULES = [
  ['分格照身高拍臉（中控 12/25：拍主角會拍到腳）：圖高 1.6 格以上的，拍單隻的小格對準身高四分之三、鏡頭同步抬高；矮怪、過肩、仰看不變；導演給的是那一隻自己的身高', (director, comic) => {
    const cast = tall => ({ hero: [0, 0, 5], foe: [0, 3, 5], next: [3, 3, 5], by1: [-3, 3, 5], by2: [-3, 0, 5], tall }), old = Object.keys(comic.ROLES).map(r => [r, comic.roleView(r, cast(undefined))]);
    for (const [role, was] of old) {
      assert.deepEqual(comic.roleView(role, cast(() => 1.1)), was, `${role} 矮怪不變`); const now = comic.roleView(role, cast(k => (k === comic.ROLES[role].at ? 2.6 : 1.1)));
      if (!['preyEyes', 'preyFace', 'nextFace', 'by1', 'by2'].includes(role)) { assert.deepEqual(now, was, `${role} 不變`); continue; }
      assert.ok(Math.abs(now.aim[2] - 5 - 1.95) < 1e-9, `${role} 看的高度 ${now.aim[2] - 5}`); assert.ok(Math.abs((now.eye[2] - now.aim[2]) - (was.eye[2] - was.aim[2])) < 1e-9, `${role} 鏡頭沒有跟著抬`);
    }
    const TALL = 2.4, w = comicHunt(director, 240000, { smooth: true, kinds: [2, 1], body: j => (j === 'hero' ? [0.7, 2.6] : j === 1 ? [0.7, TALL] : [0.5, 1]) }), n = { high: 0, low: 0, by: 0 }; // 單號高、雙號矮
    for (const f of w.frames) for (const p of f.out?.comic?.panels ?? []) {
      if (!p.view || f.out.comic.beat === 'merge') continue; const z = p.view.aim[2], high = Math.abs(z - TALL * 0.75) < 0.01; // 合回時導演已經換下一隻
      if (p.role.startsWith('prey')) { n[f.d.foe % 2 ? 'high' : 'low']++; assert.equal(high, f.d.foe % 2 === 1, `${p.role} 第 ${f.d.foe} 隻看 ${z}`); } else if (/^by/.test(p.role) && high) n.by++;
    }
    assert.ok(n.high > 20 && n.low > 20 && n.by > 20, JSON.stringify(n));
  }],
  ['分格版型（使用者 12/08 23:20 不准等大）：直橫各 2～5 格都有；每個版型主角格是第 0 格、最大、≥45%、含左上角；第二大 ≤ 主角格 0.85 倍；格鋪滿整個畫面；角色都有機位', (director, comic) => {
    const L = comic.LAYOUTS;
    for (const land of [false, true]) for (const n of [2, 3, 4, 5]) assert.ok(Object.values(L).some(x => x.land === land && x.n === n), `${land ? '橫' : '直'}式缺 ${n} 格`);
    for (const [id, x] of Object.entries(L)) {
      assert.equal(x.panels.length, x.n, `${id} 格數`);
      const areas = x.panels.map(p => comic.area(p.poly)), sorted = [...areas].sort((a, b) => b - a);
      assert.ok(Math.abs(areas.reduce((a, b) => a + b, 0) - 1) < 0.012, `${id} 沒鋪滿：${areas.reduce((a, b) => a + b, 0).toFixed(3)}`);
      assert.equal(areas[0], sorted[0], `${id} 主角格不是最大`); assert.ok(areas[0] >= 0.45, `${id} 主角格只有 ${areas[0].toFixed(2)}`);
      assert.ok(sorted[1] <= areas[0] * 0.85 + 1e-9, `${id} 第二大 ${sorted[1].toFixed(2)} > 主角格 ${areas[0].toFixed(2)} × 0.85`);
      assert.ok(inside(x.panels[0].poly, [0.02, 0.02]), `${id} 主角格不在左上`);
      for (const p of x.panels.slice(1)) { assert.ok(comic.ROLES[p.role], `${id} 的 ${p.role} 沒有機位`); assert.ok(comic.ROLES[p.role].subj.every(k => ROLE_SUBJ.has(k))); }
      assert.equal(x.panels[0].role, 'main', `${id} 主角格不是裂開之前那顆鏡頭`);
    }
  }],
  ['分格拍子（DESIGN-B §5.6.3）：裂開 2 格 300 ms → 預估 ≥4 秒才展開 n 格 → 擊殺前 1.2 秒碎裂（b 版）→ 擊殺合一 120 ms；預估 2～4 秒只裂開；3 格沒有 b 版改 2a；減少動態硬換；最長 10 秒', (director, comic) => {
    const land = false, c = comic.createComic({ now: 0, left: 6000, n: 5, land });
    let f = c.frame(0); assert.equal(f.panels.length, 2); assert.equal(comic.LAYOUTS[f.id].kind, 'a'); assert.ok(comic.area(f.panels[0].poly) > 0.99, '裂開從單格開始長');
    f = c.frame(150); assert.ok(comic.area(f.panels[1].poly) > 0.01 && comic.area(f.panels[1].poly) < comic.area(comic.LAYOUTS[f.id].panels[1].poly) - 0.01, '150 ms 時縫還在長');
    f = c.frame(300); assert.ok(Math.abs(comic.area(f.panels[1].poly) - comic.area(comic.LAYOUTS[f.id].panels[1].poly)) < 1e-9, '300 ms 長完');
    f = c.frame(1199); assert.equal(f.panels.length, 2, '停 1.2 秒才展開');
    f = c.frame(1200 + 400); assert.equal(f.panels.length, 5); assert.equal(f.beat, 'expand'); assert.equal(comic.LAYOUTS[f.id].kind, 'a');
    f = c.frame(4700); assert.equal(f.beat, 'expand', '碎裂不早於擊殺前 1.2 秒'); f = c.frame(4810); assert.equal(f.beat, 'shatter'); assert.equal(comic.LAYOUTS[f.id].kind, 'b');
    c.kill(5000); f = c.frame(5060); assert.equal(f.beat, 'merge'); assert.equal(f.done, false); f = c.frame(5120); assert.equal(f.done, true); assert.equal(f.panels.length, 1); assert.ok(comic.area(f.panels[0].poly) > 0.99);
    const short = comic.createComic({ now: 0, left: 3000, n: 5, land }); for (const t of [0, 1500, 2500, 3500]) assert.equal(short.frame(t).panels.length, 2, `預估 3 秒：${t} ms 仍只有裂開`);
    assert.equal(short.frame(4500).beat, 'merge', '估錯（怪活得比預估久）：預估 + 1.5 秒合回');
    const three = comic.createComic({ now: 0, left: 8000, n: 3, land }); assert.equal(three.frame(2000).id, 'p3a'); assert.equal(three.frame(7000).id, 'p2a', '3 格的碎裂用 2a 斬');
    const cutShort = comic.createComic({ now: 0, left: 8000, n: 3, land }); cutShort.frame(2000); cutShort.frame(6850); cutShort.kill(6900); assert.ok(cutShort.frame(6950).panels.length === 3 && cutShort.frame(6950).panels.every(p => p.role), '三格碎裂成兩格的途中擊殺：正在收回去的那格沒有角色（畫面會丟例外）');
    const calm = comic.createComic({ now: 0, left: 8000, n: 4, land, reduced: true }); assert.ok(Math.abs(comic.area(calm.frame(1).panels[0].poly) - comic.area(comic.LAYOUTS.p2b.panels[0].poly)) < 1e-9, '減少動態：硬換');
    const grown = calm.frame(1201); assert.equal(grown.panels.length, 4); assert.ok(grown.panels.every((p, i) => Math.abs(comic.area(p.poly) - comic.area(comic.LAYOUTS[grown.id].panels[i].poly)) < 1e-9), '減少動態：展開也硬換');
    const early = comic.createComic({ now: 0, left: 8000, n: 5, land }); early.kill(500); assert.equal(early.frame(1300).beat, 'merge', '擊殺之後不再展開'); assert.equal(early.frame(1300).done, true);
    assert.equal(comic.pick(3, 'b', false), 'p3a', '3 格沒有 b 版：換 a 版，不降格數'); assert.equal(comic.pick(3, 'b', true), 'l3a');
    const long = comic.createComic({ now: 0, left: 60000, n: 4, land }); assert.equal(long.frame(9990).beat !== 'merge', true); assert.equal(long.frame(10000).beat, 'merge', '一段最長 10 秒');
    const wide = comic.createComic({ now: 0, left: 8000, n: 5, land: true }); assert.ok(comic.LAYOUTS[wide.frame(0).id].land && comic.LAYOUTS[wide.frame(2000).id].land, '橫式用橫式版型');
    const few = comic.createComic({ now: 0, left: 8000, n: 5, land, can: r => !r.startsWith('by') }); assert.ok(few.frame(2000).panels.every(p => !p.role.startsWith('by')), '排不出的角色不放');
    assert.equal(comic.createComic({ now: 0, left: 8000, n: 5, land, can: () => false }), null, '連裂開都排不出＝不出分格');
  }],
  ['導演出分格：長戰鬥、旁邊有怪時出現；兩段至少隔 30 秒、120 秒內 ≤15%、一段 ≤10 秒；不在離場中；格數 ≤ 效能上限；主角格最大、在左上；每個小格有自己的鏡頭；配額與防暈照守', (director, comic) => {
    for (const cap of [5, 3]) {
      const w = comicHunt(director, 300000, { panels: cap }), list = runs(w.frames);
      assert.ok(list.length >= 4, `上限 ${cap} 格：300 秒只出了 ${list.length} 段`);
      assert.ok(Math.max(...list.map(r => Math.max(...r.map(f => f.out.comic.panels.length)))) >= Math.min(cap, 4), `上限 ${cap}：沒有展開成多格`);
      for (let i = 0; i < list.length; i++) {
        const r = list[i], ms = r.at(-1).at - r[0].at; assert.ok(ms <= 10200, `一段 ${ms} ms`);
        if (i) assert.ok(r[0].at - list[i - 1].at(-1).at >= 30000 - 200, `兩段只隔 ${r[0].at - list[i - 1].at(-1).at} ms`);
        for (const f of r) {
          const ps = f.out.comic.panels; assert.ok(ps.length <= cap, `${ps.length} 格 > 上限 ${cap}`); assert.equal(f.d.departing, false, '離場中出分格');
          assert.ok(inside(ps[0].poly, [0.02, 0.02]), '主角格不在左上'); assert.ok(ps.every((p, k) => !k || comic.area(p.poly) <= comic.area(ps[0].poly) + 1e-9), '小格比主角格大');
          for (const p of ps.slice(1)) if (comic.area(p.poly) > 0.02) { assert.ok(p.view && p.view.fov >= 8 && p.view.fov <= 70, `${p.role} 沒有鏡頭`); assert.notDeepEqual(p.view.eye, f.out.main.eye, `${p.role} 拿主畫面的鏡頭來裁`); }
        }
      }
      for (let t = w.frames[0].at + 120000; t <= w.tick; t += 10000) { const n = w.frames.filter(f => f.at > t - 120000 && f.at <= t && f.out?.comic).length; assert.ok(n * 16 <= 0.15 * 120000 + 400, `120 秒內分格 ${(n * 16 / 1200).toFixed(1)}%`); }
      assertRation(w.frames, `分格 ${cap}`); assertMotion(w.frames, `分格 ${cap}`);
    }
    // 怪很耐打（每段都撐到 10 秒上限）：30 秒間隔本身擋不住 15%（10÷40＝25%），要靠佔比。
    const tough = comicHunt(director, 300000, { killMs: 40000 }), tl = runs(tough.frames); assert.ok(tl.length >= 2, `耐打的怪：${tl.length} 段`);
    for (let t = tough.frames[0].at + 120000; t <= tough.tick; t += 5000) { const n = tough.frames.filter(f => f.at > t - 120000 && f.at <= t && f.out?.comic).length; assert.ok(n * 16 <= 0.15 * 120000 + 400, `耐打：120 秒內分格 ${(n * 16 / 1200).toFixed(1)}%`); }
    // 每 5 格一顆石頭（不可走）：主格與小格的機位都不站在石頭上。
    const rocks = (x, y) => !(((x % 5) + 5) % 5 === 2 && ((y % 5) + 5) % 5 === 2), rw = comicHunt(director, 200000, { walkable: rocks, killMs: 14000 }); let cams = 0;
    for (const f of rw.frames) if (f.out?.comic) for (const [i, p] of f.out.comic.panels.entries()) { const e = i ? p.view?.eye : f.out.main.eye; if (e && e[2] < 6) { cams++; assert.ok(rocks(Math.round(e[0]), Math.round(e[1])), `分格 ${p.role} 的機位站在石頭上`); } }
    assert.ok(cams > 500, `前提：石頭地有分格（${cams}）`);
    // 起伏的地（每 3 格一道 0.8 格高的埂）：小格的眼睛高過周圍 3×3 格最高的地面 1 格（Legacy 近裁面 1：太貼地時窄格下緣的地被裁掉）
    const bump = (x, y) => ((Math.round(x) + Math.round(y)) % 3 === 0 ? 0.8 : 0), bw = comicHunt(director, 120000, { ground: bump }); let low = 0;
    for (const f of bw.frames) if (f.out?.comic) for (const p of f.out.comic.panels.slice(1)) if (p.view) { const e = p.view.eye; let g = -Infinity; for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) g = Math.max(g, bump(e[0] + dx, e[1] + dy)); low++; assert.ok(e[2] >= g + 0.99, `${p.role} 的眼睛 ${e[2].toFixed(2)} 低於周圍地面 ${g} + 1（近裁面）`); }
    assert.ok(low > 200, `前提：起伏地有小格（${low}）`);
    const none = comicHunt(director, 120000, { panels: 0 }); assert.equal(runs(none.frames).length, 0, '效能上限 0：不出分格');
    const flat = comicHunt(director, 120000, { killMs: 3900 }); assert.equal(runs(flat.frames).length, 0, '3.9 秒一隻（預估還要打 <2 秒）：不出分格');
  }],
  ['主格不換鏡（camera-polish 4，使用者 12/22 選定）：裂開、展開、碎裂、合回，主畫面一刀都沒有；主格一直是裂開之前那顆鏡頭（滑過去的最後一格半走完就定住）；主角在螢幕上一樣大（格子裝不下兩個人才縮小、最多縮到四成），大小與位置都是連續變的，主角整個人與目標都在主格裡', (director, comic) => {
    let checked = 0; for (const o of [{}, { aspect: 2.16 }, { killMs: 12000 }]) { const w = comicHunt(director, 240000, { smooth: true, ...o }), list = runs(w.frames); assert.ok(list.length >= 2, `前提：${JSON.stringify(o)} 有 ${list.length} 段分格`);
      for (const r of list) { const was = w.frames[w.frames.indexOf(r[0]) - 1], v0 = was.out.main, dir = v => { const d = v.aim.map((x, k) => x - v.eye[k]), l = Math.hypot(...d); return d.map(x => x / l); }, look = dir(v0), shot = f => f.d.shot.replace('G:', ''); // G:＝還在滑的最後一段
        let size0 = 1 / Math.tan((v0.fov * Math.PI) / 360), at0 = [0.5, 0.5], last = null; const born = size0;
        for (const f of r) { const v = f.out.main, main = f.out.comic.panels[0], [x0, y0, x1, y1] = comic.bbox(main.poly), tall = y1 - y0, wide = ((x1 - x0) / tall) * w.aspect, [px, py] = main.place; checked++;
          assert.ok(!f.out.cut && f.d.cuts === was.d.cuts && shot(f) === shot(was), `分格在 ${f.at} 切了一刀（${was.d.shot} → ${f.d.shot}）`);
          assert.ok(Math.hypot(...v.eye.map((x, k) => x - v0.eye[k])) <= 2 && dir(v).reduce((s, x, k) => s + x * look[k], 0) > Math.cos((12 * Math.PI) / 180), `主格的鏡頭動了：${v.eye.map((x, k) => (x - v0.eye[k]).toFixed(2))}`);
          // 螢幕上的大小＝格高 ÷ 鏡片；畫面中心在螢幕的哪裡＝格的左上角＋place。一幀（16 毫秒）最多變 5%、挪 4%（擊殺合一只有 0.12 秒、從格子中間回到畫面中間，那幾幀 8%；跳過去是 13～27%）：整張圖往格子裡滑，不是跳過去
          const size = tall / Math.tan((v.fov * Math.PI) / 360), at = [x0 + (x1 - x0) * px, y0 + tall * py]; assert.ok(size / born <= 1.5 && size / born >= 0.35, `主角在螢幕上變成原來的 ${(size / born).toFixed(2)} 倍`);
          assert.ok(Math.abs(size / size0 - 1) <= 0.05 && Math.hypot(at[0] - at0[0], at[1] - at0[1]) <= (f.out.comic.beat === 'merge' ? 0.08 : 0.04), `${f.out.comic.id} 在 ${f.at}：主格的圖跳了一下（大小 ${(100 * (size / size0 - 1)).toFixed(1)}%、位置 ${(100 * Math.hypot(at[0] - at0[0], at[1] - at0[1])).toFixed(1)}%）`); size0 = size; at0 = at; last = f;
          const see = { x0: -2 * px, x1: 2 * (1 - px), y0: -2 * (1 - py), y1: 2 * py }, has = (p, s) => director.part(director.frameBox(v, p, s, wide), see), h = has(f.hero, director.SIZE.hero); assert.ok(h >= 0.9, `${f.out.comic.id} 在 ${f.at}：主角只有 ${(100 * h).toFixed(0)}% 在主格裡`); }
        for (const f of w.frames.slice(w.frames.indexOf(last) + 1, w.frames.indexOf(last) + 60)) { if (!f.out || f.out.cut) break; const size = 1 / Math.tan((f.out.main.fov * Math.PI) / 360); assert.ok(Math.abs(size / size0 - 1) <= 0.05, `收完在 ${f.at}：畫面一幀放大 ${(100 * (size / size0 - 1)).toFixed(1)}%`); size0 = size; } } }
    assert.ok(checked > 1000, `前提：${checked} 幀`);
    // 隔著打（弓手、法師）的橫式分格：兩個人在畫面裡分得開，主格只露出一塊——整張圖要往格子裡挪，正在打的怪才看得到（大小混雜的怪實量 99%；不挪 67%）
    const S = { 1002: [0.53, 1.06], 1015: [0.6, 2.07], 1076: [0.91, 2.24], 1013: [0.94, 1.5], 1040: [1.02, 3.11] }, far = [];
    const x = comicHunt(director, 480000, { smooth: true, aspect: 2.16, gap: 7, kinds: Object.keys(S), body: j => (j === 'hero' ? [0.7, 2.6] : S[j]), each: (w, t) => { const m = w.mobs.get(w.director.diagnostics(t).foe); far.push(m ? [m.position.slice(), S[m.job]] : null); } }); let both = 0, all = 0;
    x.frames.forEach((f, i) => { const main = f.out?.comic?.panels[0]; if (!main || !far[i]) return; const [x0, y0, x1, y1] = comic.bbox(main.poly), [px, py] = main.place; all++; both += director.part(director.frameBox(f.out.main, far[i][0], [far[i][1][0], Math.min(far[i][1][1], 3)], ((x1 - x0) / (y1 - y0)) * x.aspect), { x0: -2 * px, x1: 2 * (1 - px), y0: -2 * (1 - py), y1: 2 * py }) >= 0.7; });
    assert.ok(all > 1000 && both / all >= 0.93, `隔著打的橫式分格：正在打的怪看得到的時間只有 ${((100 * both) / all).toFixed(0)}%（${all} 幀）`);
  }],
  ['分格的排法（camera-polish 4）：6.5 秒一隻的怪（交手 2～2.5 秒那半秒內裂開才來得及展開）一半以上展開成三格以上——快裂開時先換到能當主格的鏡頭、定住的先別換；小格排不出來的地方（獵物兩側都是牆）不一直抱著同一鏡等，離上一刀滿 24 秒就換', (director, comic) => {
    const w = comicHunt(director, 900000, { smooth: true, killMs: 6500 }), list = runs(w.frames), many = list.filter(r => r.some(f => f.out.comic.panels.length >= 3)).length; assert.ok(list.length >= 12 && many >= list.length * 0.5, `15 分鐘 ${list.length} 段分格，展開成三格以上 ${many} 段`);
    const wall = (x, y) => { const a = Math.abs(Math.round(y) - 200); return a < 3 || a > 5; }, tight = world(director, { walkable: wall }); tight.panels = 5; tight.pip = false; tight.mob(7, 201.2, 200); tight.mob(8, 206, 200); tight.director.set(true, tight.tick); let next = 0, id = 7, from = tight.tick; // 兩側 3～5 格外是牆：小格的機位站不住
    tight.run(240000, t => { if (t >= next) { tight.hit(1, id); next = t + 650; } if (t - from >= 14000) { tight.kill(id); id = 100 + Math.round(t / 14000); tight.mob(id, 201.2, 200); from = t; } });
    assert.equal(runs(tight.frames).length, 0, '前提：這裡排不出分格'); let held = 0, most = 0, was = null; for (const f of tight.frames) { held = f.d.shot === was && !f.out?.cut ? held + 16 : 0; was = f.d.shot; most = Math.max(most, held); } assert.ok(most <= 25600, `同一鏡抱了 ${(most / 1000).toFixed(1)} 秒`);
  }],
  ['分格的收：擊殺那一幀合回一格（120 ms 內收完）、低血同一幀合回、手指碰畫面合回、轉成橫式合回；橫式畫面出橫式版型', (director, comic) => {
    const w = comicHunt(director, 200000), list = runs(w.frames); let kills = 0;
    for (const r of list) { const end = r.at(-1), next = w.frames[w.frames.indexOf(end) + 1]; if (end.out.comic.beat === 'merge') kills++; assert.ok(!next?.out?.comic, '收完那一幀之後還有分格'); }
    assert.ok(kills >= 2, `擊殺合一只看到 ${kills} 次`);
    for (const r of list) { const k = r.findIndex(f => f.out.comic.beat === 'merge'); if (k >= 0) assert.ok(r.at(-1).at - r[k].at <= 136, `合一花了 ${r.at(-1).at - r[k].at} ms`); }
    const hurt = comicHunt(director, 90000, { each: (x, tick) => { if (x.frames.at(-1)?.out?.comic && !x.hurtAt) { x.hurtAt = tick; x.hp = 0.2; } } });
    const at = hurt.frames.findIndex(f => f.at > hurt.hurtAt); assert.ok(hurt.hurtAt && !hurt.frames[at].out.comic, '低血那一幀還在分格');
    assert.ok(hurt.frames.filter(f => f.at > hurt.hurtAt).every(f => !f.out?.comic), '低血（出事）期間又出分格');
    const steady = hp => { const x = world(director); x.panels = 5; x.pip = false; x.hp = hp; x.mob(7, 201.2, 200); x.mob(8, 206, 200); x.director.set(true, x.tick); let next = 0; x.run(90000, t => { if (t >= next) { x.hit(1, 7); next = t + 650; } }); return runs(x.frames).length; }; // 站著打同一隻
    assert.ok(steady(1) >= 1, '前提：血夠的時候這一幕有分格'); assert.equal(steady(0.2), 0, '低血還出分格');
    // 被打斷的那段也記帳：手指放開之後 30 秒內不再出分格（upshot 關：只驗分格自己的記帳，不讓仰角環繞分走時間把這一幕擠掉）。站著打、每 11 秒換一隻：不記帳的話 11 秒後就又裂開
    const back = world(director, { upshot: false }); { back.panels = 5; back.pip = false; back.mob(7, 201.2, 200); back.mob(8, 206, 200); back.director.set(true, back.tick); let next = 0, id = 7, from = back.tick;
      back.run(100000, t => { if (t >= next) { back.hit(1, id); next = t + 650; } if (t - from >= 11000) { back.kill(id); id = 100 + Math.round(t / 11000); back.mob(id, 201.2, 200); from = t; } if (!back.heldAt && back.frames.at(-1)?.out?.comic) { back.heldAt = t; back.director.hold(t); } }); }
    assert.ok(back.frames.some(f => f.at > back.heldAt + 30000 && f.out?.comic), '前提：30 秒之後又有分格');
    assert.ok(back.heldAt && back.frames.filter(f => f.at > back.heldAt && f.at < back.heldAt + 29800).every(f => !f.out?.comic), '被打斷之後不到 30 秒又出分格');
    const touch = comicHunt(director, 90000, { each: (x, tick) => { if (x.frames.at(-1)?.out?.comic && !x.heldAt) { x.heldAt = tick; x.director.hold(tick); } } });
    assert.ok(touch.heldAt && !touch.frames.find(f => f.at > touch.heldAt)?.out, '手指碰畫面：導演放手、分格收掉');
    const turn = comicHunt(director, 90000, { each: (x, tick) => { if (x.frames.at(-1)?.out?.comic && !x.turnAt) { x.turnAt = tick; x.aspect = 2.16; } } });
    const after = turn.frames.filter(f => f.at > turn.turnAt + 200 && f.at < turn.turnAt + 30000); assert.ok(turn.turnAt && after.every(f => !f.out?.comic || comic.LAYOUTS[f.out.comic.id]?.land !== false), '轉向後還留著直式版型');
    // 主格被擋：偶發一幀不收；持續 400 ms 合回（同其他鏡頭換機的門檻）
    const blip = comicHunt(director, 200000, { killMs: 12000, each: (x, tick) => { const on = x.frames.at(-1)?.out?.comic; if (on && !x.blipAt) x.blipAt = tick + 1500; x.blocked = Boolean(x.blipAt) && tick >= x.blipAt && tick < x.blipAt + 40 || Boolean(x.longAt) && tick >= x.longAt; if (x.blipAt && tick > x.blipAt + 600 && !x.longAt && on) x.longAt = tick; } });
    assert.ok(blip.blipAt && blip.frames.some(f => f.at > blip.blipAt + 300 && f.at < blip.blipAt + 600 && f.out?.comic && f.out.comic.beat !== 'merge'), '被擋一幀就合回');
    const shut = blip.frames.find(f => f.at > blip.longAt && f.out?.comic?.beat === 'merge'); assert.ok(blip.longAt && shut && shut.at - blip.longAt <= 450, `一直被擋 ${shut ? shut.at - blip.longAt : '∞'} ms 才合回`);
    const land = comicHunt(director, 200000, { aspect: 2.16 }); const lr = runs(land.frames); assert.ok(lr.length >= 2 && lr.every(r => r.every(f => f.out.comic.id === 'solo' || comic.LAYOUTS[f.out.comic.id].land)), '橫式畫面要出橫式版型');
  }],
  ['對焦（COMMON-RULES ★實作時的對焦、FOCUS-RULES #11）：導演輸出的景深只有全清楚、遠焦（far）、近焦（near）三種，沒有移軸；分格的小格全清楚、主角格照裂開之前那一鏡（camera-polish 4：主格不換鏡，不再有「越過獵物看主角」那格遠焦）', director => {
    for (const o of [{ panels: 4 }, { aspect: 2.16 }]) {
      const w = comicHunt(director, 240000, o); const seen = { deep: 0, near: 0 }; let comics = 0;
      for (const f of w.frames) {
        const d = f.optics.dof; assert.ok(d.mode === 0 || d.mode === 2, `景深模式 ${d.mode}（移軸／帶狀不准）`); assert.ok(d.dir === 'far' || d.dir === 'near', `dir ${d.dir}`);
        seen[d.mode === 0 || d.strength === 0 ? 'deep' : d.dir] = (seen[d.mode === 0 || d.strength === 0 ? 'deep' : d.dir] ?? 0) + 1;
        if (f.out?.comic) { const ps = f.out.comic.panels; comics++; assert.ok(ps.every(p => p.focus === 'deep'), '小格開了景深'); if (!/N7$/.test(f.d.shot)) assert.ok(d.mode === 0 || d.strength === 0, `主格是 ${f.d.shot} 卻開了景深`); }
      }
      assert.ok(seen.deep && seen.near && !seen.far, `只有全清楚與旁觀鏡的近焦：${JSON.stringify(seen)}`); assert.ok(comics > 100, `前提：有分格（${comics} 幀）`);
    }
  }],
  ['遺留 1：高位鏡用真樹冠——可走格看不出來的樹冠（地物頂高 tops）罩著主角時，高遠鏡、吊臂弧、POV 收尾不開鏡；高位鏡的視線穿過樹冠也算擋', director => {
    const crown = (x, y) => (((x % 16) + 16) % 16 < 4 && ((y % 16) + 16) % 16 < 4 ? 9 : 0); // 每 16 格一叢 4×4 的樹冠（9 格高），底下全是可走格：可走格估看不到它
    const under = h => { for (let dx = -3; dx <= 3; dx++) for (let dy = -3; dy <= 3; dy++) if (dx * dx + dy * dy <= 9 && crown(Math.round(h[0]) + dx, Math.round(h[1]) + dy) > 2.5) return true; return false; };
    const w = world(director, { tops: crown, upshot: false }); w.pip = false; w.director.set(true, w.tick); w.run(420000, hunt(w, { killMs: 9000 }));
    let prev = null, high = 0, beneath = 0;
    // 視線：鏡頭到主角胸口的線上，離主角 3 格以外的每一點，樹冠都不高過那一點
    const through = (e, h) => { const n = Math.ceil(Math.hypot(h[0] - e[0], h[1] - e[1]) * 2); for (let i = 1; i < n; i++) { const t = i / n, x = e[0] + (h[0] - e[0]) * t, y = e[1] + (h[1] - e[1]) * t, z = e[2] + (h[2] + 0.8 - e[2]) * t; if (Math.hypot(h[0] - x, h[1] - y) > 3 && crown(Math.round(x), Math.round(y)) > z) return true; } return false; };
    for (const f of w.frames) { const first = f.out && (f.d.shot !== prev?.d.shot || f.out.cut); if (first && ['N5a', 'N2b', 'G:N6c'].includes(f.d.shot)) { high++; assert.ok(!under(f.hero), `${f.d.shot} 在 ${f.at} 開鏡時主角在樹冠下`); } if (first && ['N5a', 'N2b', 'N6c'].includes(f.d.shot)) assert.ok(!through(f.out.main.eye, f.hero), `${f.d.shot} 在 ${f.at} 的視線穿過樹冠`); // 怪物視角的收尾滑到定位才有視線可驗
      if (f.out && under(f.hero)) beneath++; prev = f; }
    assert.ok(high >= 3 && beneath > 2000, `前提：高位鏡 ${high} 次、主角在樹冠下 ${beneath} 幀`);
    const flat = world(director, { upshot: false }); flat.pip = false; flat.director.set(true, flat.tick); flat.run(420000, hunt(flat, { killMs: 9000 }));
    assert.ok(Object.entries(flat.frames.at(-1).d.rejected).filter(([k]) => k.endsWith(':roof')).length === 0, '沒有樹冠的地不否決');
  }],
  ['遺留 2：B2 巡迴弧出現夠多——近戰 3.9 秒一隻（預估擊殺 <6 秒）410 秒內弧（含滑進去的那幾秒）≥ 8%、貼地與高的各 ≥2 段（第 1 包實錄 205 秒共 3 段：貼地 2、高 1；12/22 少切多滑之後一鏡變長，改數時間不數段數）', director => {
    for (const smooth of [false, true]) {
      const w = melee(director, 410000, { smooth, upshot: false }), takes = []; let prev = null, arcs = 0; // 仰角環繞（N8，12/17）關掉：本條量的是弧自己的排程（N8 分走的時間不算弧不夠）
      for (const f of w.frames) { if (/N2[ab]$/.test(f.d.shot ?? '')) arcs++; if (f.out && (f.d.shot === 'N2a' || f.d.shot === 'N2b') && (prev?.d.shot !== f.d.shot || f.out.cut)) takes.push(f.d.shot); prev = f; }
      assert.ok(arcs / w.frames.length >= 0.08 && takes.filter(x => x === 'N2a').length >= 2 && takes.filter(x => x === 'N2b').length >= 2, `${smooth ? '用走的' : '瞬到'}：410 秒的弧 ${(100 * arcs / w.frames.length).toFixed(1)}%：${takes.join(',')}`);
    }
  }],
  ['遺留 3：近物流速——離場鏡頭 5 格內有地物（樹幹、模型）時，速度 ≤ 每秒 3 弧度 × 到它的距離（擦過時在畫面上的角速度），而且是航線本身放慢；沒有近物時照地面流速飛', director => {
    // 一半的樹幹沒有模型頂（只有不可走格）：鏡頭貼地（3 格內）時也算近物
    const trunk = (x, y) => ((x * 7 + y * 13) % 23 + 23) % 23 === 0, tops = (x, y) => (trunk(x, y) && x % 2 === 0 ? 8 : 0), walkable = (x, y) => !trunk(x, y);
    const w = world(director, { tops, walkable, upshot: false }); w.director.set(true, w.tick); w.run(520000, hunt(w, { killMs: 2600 })); // N8 關掉：兩邊排程相同才比得出離場放慢。一條飛行比較長、兩段隔 145 秒上下：跑 520 秒才有三段
    const nearest = e => { let best = Infinity; for (let dx = -5; dx <= 5; dx++) for (let dy = -5; dy <= 5; dy++) { const d = Math.hypot(dx, dy), x = Math.round(e[0]) + dx, y = Math.round(e[1]) + dy; if (d <= 5 && d < best && (tops(x, y) > e[2] - 0.5 || (e[2] < 3 && trunk(x, y)))) best = d; } return best; };
    let prev = null, checked = 0;
    for (const f of w.frames) {
      if (f.out && prev?.out && f.d.departing && prev.d.departing && !f.out.cut) {
        const d = nearest(prev.out.main.eye), v = Math.hypot(...f.out.main.eye.map((x, k) => x - prev.out.main.eye[k])) / ((f.at - prev.at) / 1000);
        if (d < Infinity) { checked++; assert.ok(v <= 3 * Math.max(0.5, d - 0.5) * 1.02 + 0.05, `${f.d.seg} 在 ${f.at}：離樹 ${d.toFixed(1)} 格飛每秒 ${v.toFixed(1)} 格`); }
      }
      prev = f;
    }
    assert.ok(checked > 300, `前提：有貼近地物的離場幀（${checked}）`);
    // 是航線本身放慢（排時間的 pace 也看近物），不是鏡頭被最後一道硬拉住、落後航線：同樣的打法，有樹的前 3 段離場總長要比空地長 10% 以上（實量 107 對 84 秒；不看近物時 81 對 84）。
    const open = world(director, { upshot: false }); open.director.set(true, open.tick); open.run(520000, hunt(open, { killMs: 2600 }));
    const spans = frames => { const out = []; let from = null; for (const f of frames) { if (f.d.departing && from === null) from = f.at; if (!f.d.departing && from !== null) { out.push(f.at - from); from = null; } } return out.slice(0, 3).reduce((a, b) => a + b, 0); };
    const land = w.frames.filter((f, i) => i && f.out && w.frames[i - 1].d.departing && !f.d.departing).map(f => Math.hypot(f.out.main.eye[0] - f.hero[0], f.out.main.eye[1] - f.hero[1])); // 12/22 滑軌自己也守近物上限：航線不放慢的話，鏡頭會落在航線後面、離場結束時還在 29～55 格外
    assert.ok(land.length >= 3 && land.every(d => d <= 20), `離場結束時鏡頭離主角 ${land.map(d => d.toFixed(0))} 格：落在航線後面`);
    assert.ok(spans(w.frames) >= spans(open.frames) * 1.1, `有樹的離場沒有放慢：${spans(w.frames)} 對 ${spans(open.frames)} ms`);
    const free = melee(director, 420000, { smooth: true }); let fast = 0; for (const f of free.frames) if (f.d.seg === 'X8') fast++; assert.ok(fast > 200, '沒有近物時回程照常');
  }],
];
