// G8L-211 狩獵沉浸：仰角環繞（N8，odin-hunt-director.mjs n8）的規則表（test-g211-odin-hunt-upshot.mjs 跑真程式與變異體，傳入模組）。
// 出處：使用者 12/17 22:15「從玩家第三人稱角度、從地面向上 45 度那種鏡頭環繞，可以看到天空、人物、戰鬥」、22:20「野外應該也可以有」；
// 工作單 A（眼睛離地 0.5～1 格、主角側後 4～6 格、仰角目標 45° 下限 25°、一次 60～100°／4～6 秒、主角與怪在安全框內）、
// B（why()、安全框、被擋不排、只在戰鬥中、不連續兩次、洞穴約 15～20%、野外約 10～15%、建築室內不排、不穿地）、C（減少動態不環繞）。期望值取自工作單，不取自實作。
import assert from 'node:assert/strict';
import { world, hunt } from './odin-hunt-rules.mjs';
import { caveRun } from './odin-hunt-cave-rules.mjs';

const DEG = Math.PI / 180;
const bear = v => { const dx = v.aim[0] - v.eye[0], dy = v.aim[1] - v.eye[1], dz = v.aim[2] - v.eye[2]; return [Math.atan2(dx, dy) / DEG, Math.atan2(dz, Math.hypot(dx, dy)) / DEG]; }; // [方位, 仰角（往上為正）]
// 獨立的針孔投影（同 heroSeen 的寫法）：p 在畫面上的 sx、sy（−1～1 是邊緣）
function onScreen(view, p, aspect) {
  const yaw = bear(view)[0] * DEG, pitch = -bear(view)[1] * DEG, f = [Math.sin(yaw) * Math.cos(pitch), Math.cos(yaw) * Math.cos(pitch), -Math.sin(pitch)], r = [Math.cos(yaw), -Math.sin(yaw), 0], u = [Math.sin(yaw) * Math.sin(pitch), Math.cos(yaw) * Math.sin(pitch), Math.cos(pitch)];
  const d = p.map((x, i) => x - view.eye[i]), z = d[0] * f[0] + d[1] * f[1] + d[2] * f[2], k = Math.tan((view.fov / 2) * DEG);
  return z <= 0.5 ? { sx: 9, sy: 9 } : { sx: (d[0] * r[0] + d[1] * r[1]) / (z * k * aspect), sy: (d[0] * u[0] + d[1] * u[1] + d[2] * u[2]) / (z * k) };
}
const SAFE = { x: 0.8, up: 0.5, down: -0.62 }; // 入鏡安全框（DESIGN-B §7.2，同 HUNT.safe）
const inSafe = (a, slack = 1e-6) => Math.abs(a.sx) <= SAFE.x + slack && a.sy <= SAFE.up + slack && a.sy >= SAFE.down - slack;
// 一段 N8：連續、同一個 take（中間沒有切）的幀
function takes(w, id = 'N8') { const out = []; let cur = null, prev = null; for (const f of w.frames) { if (f.out && f.d.shot === id && !(prev?.d.shot === id && !f.out.cut)) out.push(cur = []); if (f.out && f.d.shot === id) cur.push(f); else cur = null; prev = f; } return out; }
const field = (mod, o = {}, ms = 240000) => { o = { smooth: true, ...o }; // 12/22：主角用走的（真遊戲的樣子）；瞬到的假主角會讓滑軌鏡頭落在半路
  const w = world(mod, o); if (o.aspect) w.aspect = o.aspect; if (o.indoor) w.indoor = true; if (o.reduced) w.reduced = true; w.director.set(true, w.tick); w.run(ms, hunt(w, o)); return w; };
const share = w => { const fr = w.frames.filter(f => f.out && !f.d.departing); return fr.filter(f => f.d.shot === 'N8').length / fr.length; };
const sequence = w => { const s = []; let p = null; for (const f of w.frames) { if (f.d.shot !== p) s.push(f.d.shot); p = f.d.shot; } return s; };

export const UPSHOT_RULES = [
  ['洞穴與野外都排：洞穴佔非離場畫面 12～22%（約 15～20%）、野外 8～17%（約 10～15%）；不連續兩次；只在交手後', mod => {
    const cave = caveRun(mod, 480000, false, {}, 12).w, opens = [3900, 5200, 6500].map(killMs => field(mod, { killMs }, 480000)), open = opens[0]; // camera-polish：4 分鐘只有五、六段，差一段佔比就跳 2%；各看 8 分鐘。野外看三種節奏的平均（一隻打越久越排得進去：3.9 秒 8%、9 秒 17%）
    const c = share(cave), f = opens.reduce((s, w) => s + share(w), 0) / opens.length;
    assert.ok(c >= 0.12 && c <= 0.22, `洞穴佔比 ${c.toFixed(3)}`); assert.ok(f >= 0.08 && f <= 0.17, `野外佔比 ${f.toFixed(3)}`);
    for (const [name, w] of [['洞穴', cave], ['野外', open]]) {
      const s = sequence(w); for (let i = 1; i < s.length; i++) assert.ok(!(s[i] === 'N8' && s[i - 1] === 'N8'), `${name}連續兩段 N8`);
      assert.ok((w.frames.at(-1).d.rejected['N8:again'] ?? 0) > 0, `${name}：N8 剛播完的那次選鏡有擋下（診斷 N8:again）`);
      for (const t of takes(w)) assert.ok(t[0].d.foe !== null, `${name}：${t[0].at} 沒有交手對象就排了 N8`);
    }
    // 洞穴的目標比野外高（0.20 對 0.16）：同一片空地只差 cave 旗標，洞穴要明顯多排（測試洞穴受地形所限約 14%，看不出目標的差別）
    const flat = cave => { const w = world(mod); w.cave = cave; w.director.set(true, w.tick); w.run(240000, hunt(w, { smooth: true })); return share(w); }, fc = flat(true), ff = flat(false);
    assert.ok(fc >= ff + 0.03, `空地：洞穴 ${fc.toFixed(3)} 要比野外 ${ff.toFixed(3)} 多排`);
    assert.equal(share(field(mod, { upshot: false })), 0, 'upshot 關掉不排');
    assert.equal(share(field(mod, { indoor: true })), 0, '建築室內不排');
  }],
  ['構圖：眼睛離地 0.5～1 格、到主角 4～6 格；仰角 25～45°；整段主角與怪都在安全框內、視線不穿地；開鏡那一刻再抬 2.5° 就會出框（取的是最大角）', mod => {
    const hills = { ground: (x, y) => 6 * Math.sin(x / 23) + 5 * Math.cos(y / 17), smooth: true };
    for (const [name, w, g] of [['平地', field(mod, {}, 480000), () => 0], ['起伏', field(mod, hills, 600000), hills.ground], ['洞穴', caveRun(mod, 480000, true, {}, 7).w, null]]) {
      const ground = g ?? w.ground, list = takes(w).map(t => t.slice(0, 375)); // 前 6 秒＝弧；轉完之後是慢慢推近的定住鏡頭（camera-polish），由「看得懂在打誰」那條管
       assert.ok(list.length >= 3, `${name}：前提 N8 ≥3 段（${list.length}）`);
      for (const t of list) for (const f of t) {
        // 仰角 ±3°：滑軌（12/22）讓換目標時的仰角平滑過渡；他往下坡走時構圖守門把鏡頭往下壓一點留住整個人（camera-polish 3），起伏地上最多差 2.7 度。他站著打的時候胸口在安全框內（容差 0.036＝滑到定位時朝向還差 1.5 度以內，導演自己的到位門檻）；走開之後（滑軌慢半拍，下坡時會往下掉一點）改驗腳到頭頂都在畫面裡
        const v = f.out.main, h = f.hero, foe = f.d.foe === t[0].d.foe ? f.d.foe : null, m = foe !== null ? w.mobs.get(foe)?.position : null, lift = v.eye[2] - ground(v.eye[0], v.eye[1]), dist = Math.hypot(v.eye[0] - h[0], v.eye[1] - h[1]), pitch = bear(v)[1];
        assert.ok(lift >= 0.5 && lift <= 1.0 + 1e-6, `${name} ${f.at}：眼睛離地 ${lift.toFixed(2)}`); const left = Math.hypot(h[0] - t[0].hero[0], h[1] - t[0].hero[1]) > 0.05; assert.ok(dist >= (left ? 3 : 4 - 0.05) && dist <= (left ? 7 : 6 + 0.05), `${name} ${f.at}：到主角 ${dist.toFixed(2)} 格`); // left：他走開了，滑軌慢一點跟上，距離會差到一格
        assert.ok(pitch >= 25 - 3 && pitch <= 45 + 3, `${name} ${f.at}：仰角 ${pitch.toFixed(1)}°`);
        const whole = p => { const a = onScreen(v, p, w.aspect), b = onScreen(v, [p[0], p[1], p[2] + (p === h ? 2.6 : 1.06)], w.aspect); return Math.abs(a.sx) <= 1 && a.sy >= -1 && b.sy <= 1; };
        for (const p of [h, m]) { if (!p) continue; const chest = [p[0], p[1], p[2] + 0.8]; assert.ok(left ? whole(p) : inSafe(onScreen(v, chest, w.aspect), 0.036), `${name} ${f.at}：${p === h ? '主角' : '怪'}${left ? '沒有整個在畫面裡' : '出安全框'} ${JSON.stringify(onScreen(v, chest, w.aspect))}`);
          const n = Math.ceil(Math.hypot(chest[0] - v.eye[0], chest[1] - v.eye[1]) * 4); for (let i = 1; i < n; i++) { const s = i / n, x = v.eye[0] + (chest[0] - v.eye[0]) * s, y = v.eye[1] + (chest[1] - v.eye[1]) * s; assert.ok(v.eye[2] + (chest[2] - v.eye[2]) * s >= ground(x, y), `${name} ${f.at}：視線穿地`); } }
      }
    }
    // 怪中途不見或瞬移到 8 格外（重生、傳送）：注視點只對主角，主角整段留在安全框內（量測台 pay_dun00 曾因注視點被拉走而主角出框 1.8 秒）
    { const w = world(mod); w.mob(101, 203, 201); w.director.set(true, w.tick); let next = 0, jumpAt = null;
      w.run(60000, tick => { if (tick >= next) { w.hit(1, 101); next = tick + 650; } const f = w.frames.at(-1); if (jumpAt === null && f?.d.shot === 'N8') jumpAt = tick + 1500; if (jumpAt !== null && tick >= jumpAt && w.mobs.get(101).position[0] < 220) { w.mobs.get(101).position[0] = 226; w.mobs.get(101).position[1] = 224; } });
      const after = w.frames.filter(f => jumpAt !== null && f.at > jumpAt && f.d.shot === 'N8'); assert.ok(after.length > 10, `前提：怪瞬移之後 N8 還在（${after.length} 幀）`);
      for (const f of after) assert.ok(inSafe(onScreen(f.out.main, [f.hero[0], f.hero[1], f.hero[2] + 0.8], w.aspect)), `怪瞬移之後 ${f.at}：主角出安全框`); }
    // 最大角：排鏡時用當下的位置算整段，所以拿主角與怪都不動的場面驗（一隻打不死的怪、每 650 ms 出手一次）——開鏡那一幀再抬 2.6° 主角或怪就出安全框。
    for (const aspect of [0.46, 2.16]) {
      const w = world(mod); w.aspect = aspect; w.mob(101, 203, 201); w.director.set(true, w.tick); let next = 0;
      w.run(240000, tick => { if (tick >= next) { w.hit(1, 101); next = tick + 650; } });
      const list = takes(w).filter(t => bear(t[0].out.main)[1] < 44); assert.ok(list.length >= 2, `前提：${aspect} 不是 45° 的 N8 ≥2 段（${list.length}）`);
      for (const t of list) { const v = t[0].out.main, [yaw, pitch] = bear(v), D = Math.hypot(v.aim[0] - v.eye[0], v.aim[1] - v.eye[1]), up = { ...v, aim: [v.eye[0] + Math.sin(yaw * DEG) * D, v.eye[1] + Math.cos(yaw * DEG) * D, v.eye[2] + Math.tan((pitch + 2.6) * DEG) * D] };
        assert.ok([t[0].hero, w.mobs.get(101).position].some(p => !inSafe(onScreen(up, [p[0], p[1], p[2] + 0.8], aspect))), `${aspect} ${t[0].at}：仰角 ${pitch.toFixed(1)}° 還能再抬`); }
    }
  }],
  ['環繞：一段 4～6 秒、繞主角轉 60～100°、緩起緩停（頭尾每秒轉得比中段慢）；轉完還沒有滑得過去的路就停著等（慢慢推近），離上一刀滿 24 秒才切；減少動態時不轉', mod => {
    // 主角站著打一隻打不死的（走動時方位會被他的移動抵消，量不準）；切進去、跑完整段的（滑進去的在滑的時候就開始轉）；轉的是前 6 秒
    const w = world(mod); w.pip = false; w.mob(101, 201.2, 200); w.director.set(true, w.tick); let swing = 0; w.run(600000, tick => { if (tick >= swing) { w.hit(1, 101); swing = tick + 650; } });
    const whole = takes(w), list = whole.filter(t => t[0].out.cut && t.length * 16 >= 5900).map(t => t.slice(0, 375));
    for (const t of whole) assert.ok(t.length * 16 <= 25600, `仰角環繞停了 ${((t.length * 16) / 1000).toFixed(1)} 秒`);
    assert.ok(list.length >= 2, `前提：完整的 N8 ≥2 段（${list.length}）`);
    const around = f => Math.atan2(f.out.main.eye[0] - f.hero[0], f.out.main.eye[1] - f.hero[1]) / DEG, turn = (a, b) => ((b - a + 540) % 360) - 180;
    for (const t of list) {
      const ms = t[t.length - 1].at - t[0].at + 16, swept = Math.abs(turn(around(t[0]), around(t[t.length - 1])));
      assert.ok(ms >= 4900 && ms <= 6100, `一段 ${ms} ms`); assert.ok(swept >= 60 && swept <= 100, `轉 ${swept.toFixed(1)}°`);
      const rate = i => Math.abs(turn(around(t[i]), around(t[i + 10]))), mid = t.length >> 1, end = t.length - 12;
      assert.ok(rate(0) < rate(mid) * 0.5 && rate(end) < rate(mid) * 0.5, `緩起緩停 ${rate(0).toFixed(2)} ${rate(mid).toFixed(2)} ${rate(end).toFixed(2)}`);
    }
    const still = field(mod, { reduced: true }), quiet = takes(still).filter(t => t.length > 10);
    assert.ok(quiet.length >= 1, '前提：減少動態也排得到（靜止的仰角鏡）');
    for (const all of quiet) { const t = all.filter(f => Math.hypot(f.hero[0] - all[0].hero[0], f.hero[1] - all[0].hero[1]) < 0.01); assert.ok(Math.abs(turn(around(t[0]), around(t[t.length - 1]))) < 3, '減少動態時不環繞'); } // 他開始走向下一隻之後，鏡頭跟在後面追，方位會變：只量他站著的那幾秒
  }],
  ['被擋不排：主角頭頂有地物（看不到天）、視線被地物擋、四周不可站（眼睛會在岩石裡）都不排；被擋的那幾段之外照排', mod => {
    const roof = field(mod, { tops: () => 9 }); assert.equal(share(roof), 0, '頭頂有樹冠／屋簷');
    const rock = field(mod, { walkable: (x, y) => Math.hypot(x - 200, y - 200) < 3.5 }); assert.equal(share(rock), 0, '主角周圍 3.5 格外都是岩石');
    assert.ok(share(field(mod)) > 0.05, '對照：空地照排');
    // 靜止的場面（一隻打不死的怪在 (203, 201)、每 650 ms 出手）：中間隔著 0.75 格高的土堤（視線離地不到 0.1 格：擦地）、主角前方每格降 0.4 的下坡（怪低 1 格：出安全框下緣）都不排；平地對照會排
    const still = (ground, o = {}) => { const w = world(mod, { ground, ...o }); w.mob(101, 203, 201); w.director.set(true, w.tick); let next = 0; w.run(90000, tick => { if (tick >= next) { w.hit(1, 101); next = tick + 650; } }); return share(w); };
    assert.ok(still(() => 0) > 0.05, '對照：靜止平地照排'); assert.equal(still(() => 0, { tops: (x, y) => ((x + y) % 2 === 0 ? 2 : 0) }), 0, '視線被 2 格高的地物擋（頭頂沒罩住）'); // 站著打才分得出來：走路的時候那片柱子裡本來就幾乎排不進別的機位
    assert.equal(still((x, y) => { const r = Math.hypot(x - 201.5, y - 200.5); return r > 3.2 && r < 4.2 ? 0.75 : 0; }), 0, '隔著土堤（視線擦地）');
    // 天空：鏡頭朝向的正前方遠處（主角前 7 格起）是 30 格高的岩壁＝畫面上方看不到天，不排；兩側 5 格外有 9 格高的牆（上方仍看得到天）照排
    assert.equal(still(() => 0, { tops: x => (x >= 207 ? 30 : 0) }), 0, '正前方遠處是高牆（看不到天）');
    assert.ok(still(() => 0, { tops: (x, y) => (Math.abs(y - 200) >= 5 ? 9 : 0) }) > 0.05, '兩側有牆、上方看得到天：照排');
    assert.ok(still(() => 0, { tops: x => (x >= 207 ? 15 : 0) }) > 0.05, '正前方 15 格高的牆：下排的線被擋、上方仍看得到天：照排');
    assert.ok(still(x => -0.38 * Math.max(0, x - 200.5)) > 0.05, '下坡每格 0.38：5 格處怪出框時改 6／4 格照排');
    assert.equal(still(x => -0.4 * Math.max(0, x - 200.5)), 0, '主角前方下坡、怪站得低（排得進主角卻排不進怪：出安全框下緣）');
  }],
];
