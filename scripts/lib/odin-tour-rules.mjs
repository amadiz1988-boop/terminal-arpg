// G8L-211 城鎮導覽（ops/ro-stack/dashboard/odin-tour-director.mjs＋odin-tour-cities.mjs）的規則表。test-g211-odin-tour-director.mjs 跑它，
// test-g211-odin-tour-mutations.mjs 用同一張表殺變異體。每條 [名稱, (導演模組, 資料模組) => void]；斷言的期望出處寫在名稱或註解裡。
// 出處：CITY-prontera.md §4（防暈上限）、§5.2（對焦四欄表）、§8（現場人數）；FOCUS-RULES.md R0～R14；COMMON-RULES「★實作時的對焦」；REVIEW-r2 N1～N3；DESIGN-CINEMA §5.1。
import assert from 'node:assert/strict';

const flat = () => 0;
// 三種現場：主角在南門（只推卡普拉與嚮導，規劃 tools/crowd-gate.json）、全空城（主角在噴水池）、各鏡的人都在。
const ALL = [[151, 29, 0], [160, 29, 0], [73, 140, 0], [137, 223, 0], [140, 304, 0], [260, 354, 0], [152, 326, 0], [154, 200, 0]];
export const SCENES = Object.freeze({ gate: { hero: [156, 26, 0], people: ALL.slice(0, 2) }, empty: { hero: [156, 200, 0], people: [] }, people: { hero: [156, 200, 0], people: ALL } });
// 整支片展開成鏡頭（照導演的順序：每一鏡開始時才決定變體，連續鏡從上一鏡的終點接）。
export function unroll(D, tour, scene) {
  const out = []; let prev = null, at = 0;
  for (const raw of tour.shots) { const s = D.resolveShot(raw, { ground: flat, people: scene.people, hero: scene.hero, prev, home: D.homeOf }); out.push({ ...s, start: at }); at += s.len; prev = s.end; }
  return out;
}
const dirOf = v => { const d = v.aim.map((x, i) => x - v.eye[i]), l = Math.hypot(...d); return d.map(x => x / l); };
const angle = (a, b) => Math.acos(Math.min(1, a.reduce((s, v, i) => s + v * b[i], 0))) * 180 / Math.PI;
const DT = 0.02;
function* samples(shot) { for (let t = DT; t <= shot.len + 1e-9; t += DT) yield [t, shot.at(t - DT), shot.at(t)]; }
const each = (D, C, fn) => { for (const [name, scene] of Object.entries(SCENES)) for (const shot of unroll(D, C.TOURS.prontera, scene)) fn(shot, name, scene); };

export const RULES = [
  ['速度曲線：S／T／L 從 0 到 1、單調；T 的峰值速度＝1÷(長度−0.8)（§4 梯形前後各 0.8 s）；H 不動', D => {
    for (const c of ['S', 'T', 'L']) { let p = -1; for (let x = 0; x <= 1.0001; x += 0.01) { const v = D.ease(c, x, 5); assert.ok(v >= p - 1e-12, c); p = v; } assert.equal(D.ease(c, 0, 5), 0); assert.ok(Math.abs(D.ease(c, 1, 5) - 1) < 1e-9, c); }
    const peak = (D.ease('T', 0.5 + 0.001, 5) - D.ease('T', 0.5 - 0.001, 5)) / (0.002 * 5); assert.ok(Math.abs(peak - 1 / 4.2) < 1e-3, `T 峰值 ${peak}`);
    const lpeak = (D.ease('L', 0.5 + 0.001, 5) - D.ease('L', 0.5 - 0.001, 5)) / (0.002 * 5); assert.ok(Math.abs(lpeak - 1 / 4.6) < 1e-3, `L 峰值 ${lpeak}`);
    assert.equal(D.ease('H', 0.7, 3), 0);
    assert.ok(D.ease('S', 0.01, 5) < 0.001 && D.ease('S', 0.99, 5) > 0.999, 'S 緩入緩出：頭尾速度為 0');
  }],
  ['鏡位換算：空拍鏡眼距＝zoom÷2、俯仰 180＋俯角、轉角 0 看北／−90 看東（Camera.js:531、legacyCamera 同式）；地面鏡高度＝地面＋eh，ez／tz 絕對', D => {
    const a = D.place({ aim: [100, 100], pitch: 270, yaw: 0, zoom: 200, fov: 15 }, () => 3);
    assert.deepEqual(a.aim, [100, 100, 3]); assert.ok(Math.abs(a.eye[2] - 103) < 1e-9 && Math.abs(a.eye[0] - 100) < 1e-9 && Math.abs(a.eye[1] - 100) < 1e-9);
    const e = D.place({ aim: [0, 0], pitch: 180, yaw: -90, zoom: 20, fov: 15 }, flat); assert.ok(Math.abs(e.eye[0] + 10) < 1e-9 && Math.abs(e.eye[1]) < 1e-9, '看東：眼在西邊');
    const n = D.place({ aim: [0, 0], pitch: 180, yaw: 0, zoom: 20, fov: 15 }, flat); assert.ok(Math.abs(n.eye[1] + 10) < 1e-9, '看北：眼在南邊');
    const g = D.place({ eye: [1, 2], eh: 2, at: [3, 4], th: 1.5, fov: 30 }, () => 5); assert.deepEqual([g.eye, g.aim, g.fov], [[1, 2, 7], [3, 4, 6.5], 30]);
    const b = D.place({ eye: [1, 2], ez: -3.2, at: [3, 4], tz: -2.6, fov: 40 }, () => 0.4); assert.deepEqual([b.eye[2], b.aim[2]], [-3.2, -2.6]);
  }],
  ['防暈：每一鏡、三種現場，畫面轉向 ≤20°/s（§4；REVIEW-r2 N2 的 P06 包含在內）', (D, C) => each(D, C, (shot, scene) => {
    for (const [t, a, b] of samples(shot)) assert.ok(angle(dirOf(a), dirOf(b)) / DT <= 20 + 1e-6, `${scene} ${shot.id} t=${t.toFixed(2)} ${(angle(dirOf(a), dirOf(b)) / DT).toFixed(1)}°/s`);
  })],
  ['防暈：眼睛離地 8 格內（地面鏡、穿越、降落尾段）水平移動 ≤9 格/s（§4）', (D, C) => each(D, C, (shot, scene) => {
    for (const [t, a, b] of samples(shot)) if (b.eye[2] < 8) assert.ok(Math.hypot(b.eye[0] - a.eye[0], b.eye[1] - a.eye[1]) / DT <= 9 + 1e-6, `${scene} ${shot.id} t=${t.toFixed(2)}`);
  })],
  ['切點：任何 10 秒窗 ≤3 次自己加的切、最短鏡 ≥1.25 s（§4、§5.3）', (D, C) => {
    for (const [name, scene] of Object.entries(SCENES)) {
      const shots = unroll(D, C.TOURS.prontera, scene), cuts = shots.filter((s, i) => i > 0 && s.cut).map(s => s.start);
      for (let w = 0; w < shots.at(-1).start + 10; w += 0.1) assert.ok(cuts.filter(c => c >= w && c < w + 10).length <= 3, `${name} @${w.toFixed(1)}`);
      for (const s of shots) if (!s.id.startsWith('P23')) assert.ok(s.len >= 1.25, `${name} ${s.id}`);
      assert.ok(cuts.length >= 14, `${name}：切點 ${cuts.length}`); // 規劃 16 個切點；不能因為變連續鏡而少切（拿掉 cut 就失去節奏）
    }
  }],
  ['環繞走近路：轉角 ±170° 互轉只轉 20°（不繞 340°）', D => {
    for (const [y0, y1] of [[170, -170], [-170, 170]]) {
      const s = D.resolveShot({ id: 'O', moves: [{ len: 2, curve: 'S', orbit: true, keys: [{ aim: [0, 0], pitch: 200, yaw: y0, zoom: 100, fov: 30 }, { aim: [0, 0], pitch: 200, yaw: y1, zoom: 100, fov: 30 }] }] }, { ground: flat, people: [], hero: null, prev: null, home: D.homeOf });
      let most = 0; for (const [, a, b] of samples(s)) most = Math.max(most, angle(dirOf(a), dirOf(b))); assert.ok(most < 1, `${y0}→${y1} 一步轉 ${most}°`);
    }
  }],
  ['變體覆寫基本值、全清楚不開景深（即使寫了焦點）', D => {
    const raw = { id: 'V', when: { at: [0, 0], r: 2 }, focus: [{ at: 0, kind: 'far', a: [0, 5, 1], strength: 0.5 }], moves: [{ len: 1, keys: [{ eye: [0, 0], at: [0, 9], fov: 30 }] }],
      people: { focus: [{ at: 0, kind: 'deep', a: [0, 5, 1] }], moves: [{ len: 2, keys: [{ eye: [0, 0], at: [0, 9], fov: 30 }] }] } };
    const s = D.resolveShot(raw, { ground: flat, people: [[0, 1, 0]], hero: null, prev: null, home: D.homeOf });
    assert.equal(s.len, 2); assert.equal(s.focus(0.5, s.at(0.5)).mode, 0);
    const e = D.resolveShot(raw, { ground: flat, people: [], hero: null, prev: null, home: D.homeOf }); assert.equal(e.len, 1); assert.equal(e.focus(0.5, e.at(0.5)).dir, 'far');
  }],
  ['連續鏡（cont）從上一鏡的終點接：第一幀＝上一鏡最後一幀，不跳（REVIEW-r2 另記 P05→P06）', (D, C) => {
    for (const scene of Object.values(SCENES)) { const shots = unroll(D, C.TOURS.prontera, scene); shots.forEach((s, i) => { if (i && !s.cut) { const a = shots[i - 1].end, b = s.at(0); for (const k of ['eye', 'aim']) assert.ok(Math.hypot(...a[k].map((v, j) => v - b[k][j])) < 1e-6, `${s.id} ${k}`); } }); }
  }],
  ['★對焦只有四種：導演每一幀的景深只會是 全清楚（mode 0、強度 0）或 遠焦／近焦（mode 2、dir far|near、焦距 >0、不准降級成移軸）；從不出 mode 1', (D, C) => each(D, C, (shot, scene) => {
    for (const [t, , v] of samples(shot)) {
      const f = shot.focus(t, v);
      assert.ok(f.mode === 0 || f.mode === 2, `${scene} ${shot.id} mode ${f.mode}`);
      if (f.mode === 0) { assert.equal(f.strength, 0); continue; }
      assert.ok(f.dir === 'far' || f.dir === 'near', `${shot.id} dir ${f.dir}`); assert.equal(f.tilt, false, `${shot.id} 降級不准變移軸（R7）`);
      assert.ok(f.dist[0] > 0 && f.dist[1] > 0 && f.strength > 0 && f.strength <= 1, `${shot.id} t=${t}`);
    }
  })],
  ['★推焦＝同一 dir 推一次（R5）：rack 只增不減、0→1、整段 dir 不變；資料裡每一鏡的對焦只用 deep／far／near／rack，推焦最多一次', (D, C) => {
    for (const raw of C.TOURS.prontera.shots) for (const list of [raw.focus, raw.people?.focus, raw.empty?.focus, raw.dodge?.focus].filter(Boolean)) {
      for (const p of list) assert.ok(D.FOCUS_KINDS.includes(p.kind), `${raw.id} ${p.kind}`);
      assert.ok(list.filter(p => p.kind === 'rack').length <= 1, `${raw.id} 推焦超過一次`);
    }
    each(D, C, (shot, scene) => { let r = -1, dir = null, za = null; for (const [t, , v] of samples(shot)) { const f = shot.focus(t, v); if (shot.label(t).kind !== 'rack') { r = -1; continue; }
      if (r >= 0) { assert.ok(f.rack >= r - 1e-9, `${scene} ${shot.id} 往回推 t=${t.toFixed(2)}`); assert.equal(f.dir, dir, `${shot.id} 推焦中換方向`); }
      if (za === null) za = f.dist; r = f.rack; dir = f.dir; }
      // 推焦推完就留在那裡（R5）：下一段遠焦的焦距＝推焦終點（沒有第二次跳焦）
      if (za !== null) { const end = shot.focus(shot.len - 1e-6, shot.at(shot.len - 1e-6)); if (end.mode === 2 && shot.label(shot.len - 1e-6).kind === 'far') { const last = shot.focus(shot.len - 1e-6, shot.at(shot.len - 1e-6)); assert.ok(Math.abs(last.dist[0] - za[1]) < 1e-6 || za[1] !== za[1], `${shot.id} 推焦後又跳焦`); } } });
  }],
  ['★對焦依據（FOCUS-RULES）：近焦不在移動中（眼 >2 格/s，R10）、不在視野 ≥50° 或焦點 ≥20 格（R3、R9）；遠焦在視野 ≥50° 時強度 ≤0.3（R14）', (D, C) => each(D, C, (shot, scene) => {
    for (const [t, a, v] of samples(shot)) {
      const f = shot.focus(t, v); if (f.mode !== 2) continue;
      if (f.dir === 'near') {
        assert.ok(Math.hypot(...v.eye.map((x, i) => x - a.eye[i])) / DT <= 2 + 1e-6, `${scene} ${shot.id} 移動中近焦 t=${t.toFixed(2)}`);
        assert.ok(v.fov < 50 && f.dist[0] < 20, `${shot.id} 近焦視野／距離`);
      } else if (v.fov >= 50) assert.ok(f.strength <= 0.3, `${shot.id} 50° 遠焦強度 ${f.strength}`);
    }
  })],
  ['對焦表（§5.2）落到資料：P09、P19 近焦；P11、P17②～④、P08 有人、P21 有人 遠焦；P02、P06、P16、P17① 推焦；其餘全清楚', (D, C) => {
    const kinds = (scene, id, t) => { const s = unroll(D, C.TOURS.prontera, SCENES[scene]).find(x => x.id === id); return s.label(t ?? s.len - 0.01).kind; };
    for (const id of ['P01', 'P03', 'P04', 'P05', 'P07', 'P10', 'P12', 'P13', 'P14', 'P15', 'P18', 'P20', 'P22', 'P23']) for (const sc of Object.keys(SCENES)) assert.equal(kinds(sc, id), 'deep', `${sc} ${id}`);
    for (const id of ['P09', 'P19']) { assert.equal(kinds('people', id), 'near', id); const s = unroll(D, C.TOURS.prontera, SCENES.people).find(x => x.id === id); assert.equal(s.focus(1, s.at(1)).dir, 'near', `${id} 近焦只糊遠`); }
    // 推焦推到底：每一段推焦結束時 rack＝1（R5：推過去就留在那裡）
    each(D, C, (shot, scene) => { let last = null; for (const [t, , v] of samples(shot)) if (shot.label(t).kind === 'rack') last = shot.focus(t, v); if (last) assert.ok(last.rack > 0.999, `${scene} ${shot.id} 推焦沒推完 ${last.rack}`); });
    for (const id of ['P11', 'P08', 'P21']) assert.equal(kinds('people', id), 'far', id);
    for (const id of ['P08', 'P21']) assert.equal(kinds('empty', id), 'deep', `空城 ${id}`);
    for (const id of ['P02', 'P06', 'P16']) assert.equal(kinds('people', id), 'rack', id);
    assert.equal(kinds('people', 'P17', 1), 'rack'); assert.equal(kinds('people', 'P17', 5), 'far');
    assert.equal(kinds('people', 'P06', 1), 'deep', 'P06 降落中全清楚（R10）');
  }],
  ['現場人數（§8）：when 點 r 格內有已推送的實體＝有人版，沒有＝空城版，長度照表（P03 3／2、P08 3.5／3、P16 4.5／4、P19 4.5／4、P21 4.5／3.5）', (D, C) => {
    const by = scene => Object.fromEntries(unroll(D, C.TOURS.prontera, SCENES[scene]).map(s => [s.id, s]));
    const p = by('people'), e = by('empty');
    for (const [id, a, b] of [['P03', 3, 2], ['P08', 3.5, 3], ['P16', 4.5, 4], ['P19', 4.5, 4], ['P21', 4.5, 3.5]]) { assert.equal(p[id].variant, 'people', id); assert.equal(e[id].variant, 'empty', id); assert.equal(p[id].len, a, id); assert.equal(e[id].len, b, id); }
    assert.equal(by('gate').P03.variant, 'people', '主角在南門：卡普拉被推送');
    assert.equal(by('gate').P21.variant, 'empty', '主角在南門：城堡前沒人');
  }],
  ['避讓（REVIEW-r2 N1）：主角或任何實體在 P02 中線 1.5 格內就不穿過他；不在就照原路徑穿過門洞', (D, C) => {
    const raw = C.TOURS.prontera.shots.find(s => s.id === 'P02'), run = (hero, people) => D.resolveShot(raw, { ground: flat, people, hero, prev: null, home: D.homeOf });
    const hit = run([156, 26, 0], []), miss = run([156, 200, 0], []), byNpc = run([156, 200, 0], [[156.5, 20, 0]]), side = run([156, 200, 0], [[158, 20, 0]]);
    assert.equal(hit.dodged, true); assert.equal(byNpc.dodged, true); assert.equal(miss.dodged, false); assert.equal(side.dodged, false, '2 格外不算');
    for (let t = 0; t <= hit.len; t += 0.05) assert.ok(Math.hypot(hit.at(t).eye[0] - 156, hit.at(t).eye[1] - 26) >= 3, `t=${t} 離主角不到 3 格`);
    assert.ok(miss.end.eye[1] >= 29, '沒人擋：穿過門洞到 y 30');
    const shift = D.resolveShot({ id: 'X', dodge: [2, 0], moves: [{ len: 2, keys: [{ eye: [0, 0], at: [0, 9], fov: 30 }, { eye: [0, 8], at: [0, 9], fov: 30 }] }] }, { ground: flat, people: [[0, 4, 0]], hero: null, prev: null, home: D.homeOf });
    assert.equal(shift.dodged, true); assert.equal(shift.at(1).eye[0], 2, '向量避讓：只移眼'); assert.equal(shift.at(1).aim[0], 0);
  }],
  ['回主角（DESIGN §5.1、§5.3）：P23 離主角 >27 格改 1.2 秒；回主角不轉頭（保留方位）、注視點落在主角', (D, C) => {
    const far = unroll(D, C.TOURS.prontera, SCENES.gate).at(-1), near = unroll(D, C.TOURS.prontera, SCENES.empty).at(-1);
    assert.equal(far.len, D.TOUR.skipS); assert.equal(near.len, 3);
    for (const [s, h] of [[far, SCENES.gate.hero], [near, SCENES.empty.hero]]) { assert.deepEqual(s.end.aim.slice(0, 2), h.slice(0, 2)); }
    const from = { eye: [0, 10, 5], aim: [0, 0, 0], fov: 30 }, home = D.homeOf([50, 50, 0], from), d = dirOf(home), d0 = dirOf(from);
    assert.ok(Math.abs(Math.atan2(d[0], d[1]) - Math.atan2(d0[0], d0[1])) < 1e-9, '方位不變');
  }],
  ['導演：start→逐幀→播完回 null（交回狩獵導演）；切點那一幀 cut；沒有主角不開；stop 立即結束', D => {
    const tour = { shots: [{ id: 'A', moves: [{ len: 1, keys: [{ eye: [0, 0], at: [0, 9], fov: 30 }] }] }, { id: 'B', moves: [{ len: 1, keys: [{ eye: [5, 0], at: [5, 9], fov: 30 }] }] }, { id: 'C', cont: true, moves: [{ len: 1, keys: ['prev', { eye: [6, 0], at: [6, 9], fov: 30 }] }] }] };
    const d = D.createTourDirector({ hero: () => [0, 0, 0] });
    assert.equal(D.createTourDirector({ hero: () => null }).start(tour, 0), false);
    assert.equal(d.start(tour, 1000), true); assert.equal(d.on(), true);
    assert.equal(d.frame(1000).cut, true); assert.equal(d.frame(1500).cut, false);
    assert.equal(d.frame(2000).cut, true, 'B 是切'); assert.equal(d.frame(3000).cut, false, 'C 是連續鏡');
    assert.equal(d.diagnostics(3000).shot, 'C');
    assert.equal(d.frame(4100), null); assert.equal(d.on(), false); assert.equal(d.diagnostics().stopped, 'done');
    d.start(tour, 0); d.stop('fight'); assert.equal(d.on(), false); assert.equal(d.frame(10), null); assert.equal(d.diagnostics().stopped, 'fight');
  }],
  ['跳過（手指，DESIGN §5.1）：1.2 秒內平滑回主角，然後結束；跳過中全清楚', D => {
    const tour = { shots: [{ id: 'A', focus: [{ at: 0, kind: 'near', a: [0, 5, 1], strength: 0.8 }], moves: [{ len: 9, keys: [{ eye: [0, 0], at: [0, 9], fov: 30 }] }] }] };
    const d = D.createTourDirector({ hero: () => [40, 40, 0] });
    d.start(tour, 0); d.frame(100); assert.equal(d.optics().dof.mode, 2);
    d.skip(200); const mid = d.frame(800); assert.ok(mid && !mid.cut); assert.equal(d.optics().dof.mode, 0);
    const end = d.frame(1390); assert.ok(Math.hypot(end.main.aim[0] - 40, end.main.aim[1] - 40) < 0.5, '回到主角');
    assert.equal(d.frame(1401), null); assert.equal(d.on(), false); assert.equal(d.diagnostics().skipped, 1);
  }],
  ['聲音（§5.2 P13）：每個切點只響一次；精煉結果加權抽、不連兩次相同', D => {
    const tour = { shots: [{ id: 'R', sound: [{ at: 0.5, pick: [['ok.wav', 2], ['fail.wav', 1]], volume: 0.35 }], moves: [{ len: 1, keys: [{ eye: [0, 0], at: [0, 9], fov: 30 }] }] }] };
    const heard = [], d = D.createTourDirector({ hero: () => [0, 0, 0], sound: (f, v) => heard.push([f, v]), rnd: () => 0.1 });
    for (let run = 0; run < 3; run++) { d.start(tour, 0); for (let t = 0; t <= 1000; t += 16) d.frame(t); }
    assert.equal(heard.length, 3, '一次播放一聲'); assert.deepEqual(heard.map(h => h[0]), ['ok.wav', 'fail.wav', 'ok.wav']); assert.equal(heard[0][1], 0.35);
    const d2 = D.createTourDirector({ hero: () => [0, 0, 0], sound: f => heard.push([f]), rnd: () => 0.9 }); d2.start(tour, 0); for (let t = 0; t <= 1000; t += 16) d2.frame(t); assert.equal(heard.at(-1)[0], 'fail.wav');
  }],
  ['減少動態（DESIGN §5.1）：每一鏡只停在終點，不飛', D => {
    const tour = { shots: [{ id: 'A', moves: [{ len: 2, keys: [{ eye: [0, 0], at: [0, 9], fov: 30 }, { eye: [0, 5], at: [0, 9], fov: 30 }] }] }] };
    const d = D.createTourDirector({ hero: () => [0, 0, 0], reduced: () => true }); d.start(tour, 0);
    assert.deepEqual(d.frame(100).main.eye, d.frame(1500).main.eye); assert.equal(d.frame(100).main.eye[1], 5);
  }],
  ['資料：普隆德拉 23 鏡、P01 起 P23 收（回主角）、聲音只用私有資產內的原廠 wav；沒有資料的城不在 TOURS', (D, C) => {
    const ids = C.TOURS.prontera.shots.map(s => s.id); assert.equal(ids.length, 23); assert.equal(ids[0], 'P01'); assert.equal(ids.at(-1), 'P23'); assert.equal(C.TOURS.prontera.shots.at(-1).home, true);
    const wavs = C.TOURS.prontera.shots.flatMap(s => (s.sound ?? []).flatMap(c => (c.pick ? c.pick.map(p => p[0]) : [c.file])));
    assert.deepEqual(wavs.sort(), ['effect/bs_refinefailed.wav', 'effect/bs_refinesuccess.wav', 'se_prtchbell_03.wav', 'se_prtthewaterofabrook.wav']);
    assert.deepEqual(Object.keys(C.TOURS), ['prontera']);
  }],
];
