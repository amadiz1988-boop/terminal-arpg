// G8L-211 氣象藝術之二 天空奇觀（odin-sky-wonders.mjs）：強度 0 零動作、角度正確、時間久了不抖、著色器在真的 WebGL2 裡編得過也畫得對。
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { sunVector, timeOfDay } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import { LOOP, NEUTRAL, BEND, RADIANT, WONDERS, activeMeteors, bloodState, createWonders, discInView, eclipseState, obscured, skyDirection, skyRows, wonderGate, wonderLight, wonderPlan } from '../ops/ro-stack/dashboard/odin-sky-wonders.mjs';
import { METEOR_MAX } from '../ops/ro-stack/dashboard/odin-sky-wonders-glsl.mjs';
import { serve } from './sky-wonders-demo/serve.mjs';

const RAD = Math.PI / 180, W = 160, H = 320;
// Legacy 的鏡頭（上方＝-y、北＝+z、東＝+x）；fov：直向視角（度）
function camera(yaw, pitch, fov = 60) {
  const a = yaw * RAD, b = pitch * RAD, f = [Math.sin(a) * Math.cos(b), -Math.sin(b), Math.cos(a) * Math.cos(b)], r = [Math.cos(a), 0, -Math.sin(a)], u = [-Math.sin(a) * Math.sin(b), -Math.cos(b), -Math.cos(a) * Math.sin(b)], F = 1 / Math.tan(fov * RAD / 2);
  return { mv: [r[0], u[0], -f[0], 0, r[1], u[1], -f[1], 0, r[2], u[2], -f[2], 0, 3, -7, 11, 1], proj: [F * H / W, 0, 0, 0, 0, F, 0, 0, 0, 0, -1.002, -1, 0, 0, -2, 0] };
}
// 畫面第 x、y 點（y 從下往上）看的方向
const rayOf = ({ mv, proj }, x, y) => { const e = [((x + 0.5) / W * 2 - 1) / proj[0], ((y + 0.5) / H * 2 - 1) / proj[5], -1], d = [0, 1, 2].map(i => mv[i * 4] * e[0] + mv[i * 4 + 1] * e[1] + mv[i * 4 + 2] * e[2]), n = Math.hypot(...d); return d.map(v => v / n); };
const angle = (a, b) => Math.acos(Math.min(1, a.reduce((s, x, i) => s + x * b[i], 0))) / RAD;
const NIGHT = { night: 1, cover: 0 }, LOW_SUN = skyDirection(12, 270), SUN = skyDirection(45, 180), MOON = skyDirection(35, 140);
const GOOD = { rainbow: { sun: LOW_SUN, night: 0 }, aurora: NIGHT, meteors: { ...NIGHT, time: 129.9 }, eclipse: { sun: SUN, night: 0 }, bloodmoon: { ...NIGHT, moon: MOON } };
const VIEW = { rainbow: camera(90, 25), aurora: camera(0, 28), meteors: camera(0, 30), eclipse: camera(180, 40), bloodmoon: camera(140, 32) };
const untouchable = new Proxy({}, { get(_, key) { throw new Error(`碰了 gl.${String(key)}`); } });

void test('方向和遊戲同一套：skyDirection＝sunVector', () => {
  for (const [e, a] of [[10, 0], [35, 140], [62, 300]]) skyDirection(e, a).forEach((v, i) => assert.ok(Math.abs(v - sunVector(e, a)[i]) < 1e-12));
});

void test('零動作：強度 0／不是數字／條件不合／俯視看不到天空，一個 GL 呼叫都沒有、著色器不編、光照建議是同一份全 1', () => {
  const wonders = createWonders();
  for (const kind of WONDERS) {
    const { mv, proj } = VIEW[kind], base = { kind, time: 100, ...GOOD[kind] };
    for (const strength of [0, -1, NaN, undefined, null]) { assert.equal(wonders.draw(untouchable, mv, proj, { ...base, strength }), false, `${kind} ${strength}`); assert.equal(wonderLight({ ...base, strength }), NEUTRAL); }
    const down = camera(20, -60, 50); assert.equal(skyRows(down.mv, down.proj), null); assert.equal(wonders.draw(untouchable, down.mv, down.proj, { ...base, strength: 1 }), false, `${kind} 俯視`);
    assert.ok(wonderPlan({ ...base, strength: 1 }, mv, proj), `${kind} 對照：條件對、看得到天空就會畫`);
  }
  const { mv, proj } = camera(0, 30);
  for (const o of [null, undefined, {}, { kind: 'nope', strength: 1 }, { kind: 'aurora', strength: 1, night: 0 }, { kind: 'meteors', strength: 1, night: 0 }, { kind: 'aurora', strength: 1, night: 1, cover: 1 }, { kind: 'bloodmoon', strength: 1, night: 0, moon: MOON }, { kind: 'eclipse', strength: 1, night: 1, sun: SUN },
    { kind: 'rainbow', strength: 1, sun: skyDirection(50, 180) }, { kind: 'rainbow', strength: 1, sun: LOW_SUN, night: 1 }]) assert.equal(wonders.draw(untouchable, mv, proj, o), false, JSON.stringify(o));
  assert.deepEqual(wonders.diagnostics(), { compiled: 0, draws: 0, programs: [], failed: false });
});

void test('看不看得到天空：低頭 30 度以上（直向 60 度視角）才整片沒有；from＝地平線在畫面哪一列', () => {
  for (const [pitch, sees] of [[-20, true], [-29, true], [-31, false], [-89, false], [0, true], [80, true]]) { const c = camera(33, pitch); assert.equal(skyRows(c.mv, c.proj) !== null, sees, `${pitch}`); }
  const c = camera(33, 0); assert.ok(Math.abs(skyRows(c.mv, c.proj)) < 1e-6, '平視：正中間');
  for (const [d, seen] of [[skyDirection(40, 180), true], [skyDirection(40, 0), false], [skyDirection(-40, 180), false], [skyDirection(40, 230), false]]) assert.equal(discInView(VIEW.eclipse.mv, VIEW.eclipse.proj, d, 12), seen);
  assert.ok(wonderGate('rainbow', { sun: skyDirection(30, 90) }) > 0.9 && wonderGate('rainbow', { sun: skyDirection(43, 90) }) === 0, '太陽超過 42 度沒有虹');
  assert.equal(wonderGate('aurora', { night: timeOfDay(26).night }), 0); assert.equal(wonderGate('aurora', { night: timeOfDay(-14).night }), 1);
});

void test('日蝕、血月：遮住的比例、光照只往暗處走、全食與血月的界線', () => {
  assert.equal(obscured(3), 0); assert.equal(obscured(0), 1); assert.ok(Math.abs(obscured(1, 1) - 0.391) < 0.001, '同樣大、圓心差一個半徑＝39.1%');
  let last = 2, light = 2; for (let s = 0; s <= 1.0001; s += 0.02) { const e = eclipseState(s), l = wonderLight({ kind: 'eclipse', strength: s, sun: SUN, night: 0 }); assert.ok(e.sky <= last && l.tint[0] <= light, `${s}`); last = e.sky; light = l.tint[0]; }
  assert.ok(eclipseState(0.5).sky > 0.75, '遮一半時眼睛幾乎不覺得暗'); assert.ok(eclipseState(1).sky <= 0.1 && eclipseState(1).total === 1); assert.equal(eclipseState(0.8).total, 0);
  assert.deepEqual(eclipseState(0.6, true).moon, eclipseState(0.6).moon.map(x => -x), '離開時從另一邊走');
  assert.ok(bloodState(1).total > 0.95 && bloodState(0).covered === 0 && bloodState(0.03).covered < 0.05 && bloodState(1).covered === obscured(0, 2.65));
  const e = wonderLight({ kind: 'eclipse', strength: 1, sun: SUN, night: 0 }); assert.ok(e.night > 0.7 && e.stars === 1 && e.sunVisible === 0 && e.tint[2] > e.tint[0], '全食：偏藍的暗、燈亮、有星星'); const part = wonderLight({ kind: 'eclipse', strength: 0.6, sun: SUN, night: 0 }); assert.ok(eclipseState(0.6).covered > 0.5 && eclipseState(0.6).covered < 0.9 && part.stars === 0 && part.sunVisible === 0, '偏蝕過半：沒有星星，玻璃上的白點也不亮');
  for (const kind of ['rainbow', 'meteors']) assert.equal(wonderLight({ kind, strength: 1, ...GOOD[kind] }), NEUTRAL);
});

void test('日蝕、血月過最高點（leaving 換邊）那一刻影子不跳', () => {
  for (const s of [1, 0.999]) { const jump = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]); assert.ok(jump(bloodState(s).shadow, bloodState(s, true).shadow) < 0.01, `血月 ${s}`); assert.ok(jump(eclipseState(s).moon, eclipseState(s, true).moon) < 0.01, `日蝕 ${s}`); }
  assert.ok(bloodState(0.3).shadow[0] > 1 && bloodState(0.3, true).shadow[0] < -1, '還是從一邊進、另一邊出');
});

void test('流星：同一刻每個人同一批、都從同一個輻射點筆直出來再微彎、一輪有明顯更亮的火流星、數量有上限、強度小顆數少', () => {
  const out = new Float32Array(METEOR_MAX * 12), again = new Float32Array(METEOR_MAX * 12), radiant = skyDirection(RADIANT.elev, RADIANT.turn); let most = 0, big = 0, full = 0, half = 0, seen = 0;
  for (let t = 0; t < LOOP; t += 0.25) {
    const n = activeMeteors(t, 1, 0, out); most = Math.max(most, n); full += n; half += activeMeteors(t, 0.4, 0, again);
    assert.equal(activeMeteors(t + LOOP * 1e6, 1, 0, again), n);
    for (let i = 0; i < n; i++) { const a = [...out.subarray(i * 12, i * 12 + 3)], b = [...out.subarray(i * 12 + 4, i * 12 + 7)]; if (out[i * 12 + 7] > 1.1) big++; if (angle(a, b) < 0.5) continue; seen++;
      assert.ok(angle(b, radiant) > angle(a, radiant), `${t} 往輻射點跑`); const n = [radiant[1] * a[2] - radiant[2] * a[1], radiant[2] * a[0] - radiant[0] * a[2], radiant[0] * a[1] - radiant[1] * a[0]], sag = Math.asin((b[0] * n[0] + b[1] * n[1] + b[2] * n[2]) / Math.hypot(...n) * Math.sign(n[1])) / RAD, bow = Math.abs(out[i * 12 + 11]); assert.ok(sag > -0.01 && Math.abs(sag - 4 * bow * angle(a, b)) < 0.02 && bow <= BEND / 4 + 1e-6, `${t} 離開輻射點那條大圓的量要剛好是淺弧：${sag} ${bow}`); }
  }
  assert.ok(seen > 500 && most <= METEOR_MAX && big > 40 && big < full / 5 && half < full * 0.7, JSON.stringify({ seen, most, big, full, half }));
  activeMeteors(129.9, 1, 0, out); activeMeteors(129.9 + LOOP * 1e6, 1, 0, again); out.forEach((v, i) => assert.ok(Math.abs(v - again[i]) < 1e-4, '跑很久以後同一個位置'));
});

// ---- 真的 WebGL2 ----
let site, browser, page;
before(async () => {
  const { chromium } = await import('playwright');
  site = await serve(); browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  page = await browser.newPage(); await page.route('**/blank', r => r.fulfill({ contentType: 'text/html', body: '<!doctype html>' })); await page.goto(new URL('/blank', site.url).href);
});
after(async () => { await browser?.close(); await site?.close(); });
// 在一片單色（back）上畫一次，回傳像素、狀態、畫了幾筆。wall：先在畫面左半放一面近的牆（寫深度）
const run = async shots => (await page.evaluate(async ({ shots, W, H }) => {
  const { createWonders } = await import('/ops/ro-stack/dashboard/odin-sky-wonders.mjs'), cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const gl = cv.getContext('webgl2', { antialias: false }), wonders = createWonders(), out = []; let calls = 0; const real = gl.drawArraysInstanced.bind(gl); gl.drawArraysInstanced = (...a) => { calls++; return real(...a); };
  gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  for (const { o, cam, back = [0, 0, 0], wall } of shots) {
    gl.clearColor(...back, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (wall) { gl.enable(gl.SCISSOR_TEST); gl.scissor(0, 0, W / 2, H); gl.clearDepth(0.99); gl.clear(gl.DEPTH_BUFFER_BIT); gl.clearDepth(1); gl.disable(gl.SCISSOR_TEST); }
    calls = 0; let drew = false; for (let i = 0; i < 400 && !drew && !wonders.diagnostics().failed; i++) { drew = wonders.draw(gl, new Float32Array(cam.mv), new Float32Array(cam.proj), o); if (!drew) await new Promise(r => setTimeout(r, 5)); }
    const px = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let text = ''; for (let i = 0; i < px.length; i += 8192) text += String.fromCharCode(...px.subarray(i, i + 8192));
    out.push({ px: btoa(text), drew, calls, error: gl.getError(), diag: wonders.diagnostics(), state: [gl.getParameter(gl.BLEND_SRC_RGB) === gl.SRC_ALPHA, gl.getParameter(gl.BLEND_DST_RGB) === gl.ONE_MINUS_SRC_ALPHA, gl.getParameter(gl.BLEND_SRC_ALPHA) === gl.SRC_ALPHA, gl.getParameter(gl.DEPTH_WRITEMASK), gl.isEnabled(gl.BLEND), gl.isEnabled(gl.DEPTH_TEST), gl.getParameter(gl.VERTEX_ARRAY_BINDING) === null] });
  }
  wonders.free(gl); gl.getExtension('WEBGL_lose_context')?.loseContext(); return out;
}, { shots, W, H })).map(r => ({ ...r, px: Buffer.from(r.px, 'base64') }));
const at = (r, x, y) => { const k = (y * W + x) * 4; return [r.px[k], r.px[k + 1], r.px[k + 2]]; }, sum = c => c[0] + c[1] + c[2];
const of = (kind, extra = {}) => ({ kind, strength: 1, time: 212, airTop: 0.02, ...GOOD[kind], ...extra });

void test('WebGL2：五種都編得過、畫得出來，每格 1～2 筆；Legacy 的狀態原樣還回去；近的東西擋得住；地平線以下一點都沒動', { timeout: 60000 }, async () => {
  const back = [0.3, 0.32, 0.36], cams = { ...VIEW, rainbow: camera(90, 12), eclipse: camera(180, 22), bloodmoon: camera(140, 20) };
  const shots = WONDERS.flatMap(kind => [{ o: of(kind), cam: cams[kind], back }, { o: of(kind), cam: cams[kind], back, wall: true }]), rs = await run(shots), base = back.map(v => Math.round(v * 255));
  rs.forEach((r, i) => {
    const kind = WONDERS[i >> 1], cam = cams[kind]; assert.ok(r.drew && r.error === 0, `${kind} ${JSON.stringify(r.diag)} ${r.error}`); assert.deepEqual(r.state, Array(7).fill(true), kind); assert.ok(r.calls >= 1 && r.calls <= 2, `${kind} ${r.calls} 筆`);
    let changed = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const moved = at(r, x, y).some((v, c) => Math.abs(v - base[c]) > 1); if (moved) changed++; if (moved && (rayOf(cam, x, y)[1] > 0.004 || (i & 1 && x < W / 2))) assert.fail(`${kind} 第 ${x}、${y} 點不該動 ${at(r, x, y).join()}`); }
    assert.ok(changed > (kind === 'meteors' ? 8 : 200) || i & 1, `${kind} 只動了 ${changed} 點`); assert.ok(r.px.every((v, k) => k % 4 !== 3 || v === 255), '畫布的透明度不動');
  });
  assert.equal(rs.at(-1).diag.compiled, 6, '用到才編，每支只編一次');
});

void test('不和地平線、霧打架：貼著地平線幾乎不動，跟著空氣的高度慢慢浮出來', { timeout: 60000 }, async () => {
  const low = { rainbow: {}, aurora: { time: 40 }, eclipse: {}, bloodmoon: { moon: skyDirection(3, 140) } }, cams = { rainbow: camera(125, 12), aurora: camera(0, 12), eclipse: camera(180, 12), bloodmoon: camera(140, 12) }, kinds = Object.keys(low), gray = 90;
  const rs = await run(kinds.map(kind => ({ o: of(kind, { ...low[kind], airTop: 0.4 }), cam: cams[kind], back: Array(3).fill(gray / 255) })));
  rs.forEach((r, i) => { let foot = 0, high = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const h = -rayOf(cams[kinds[i]], x, y)[1], moved = Math.max(...at(r, x, y).map(v => Math.abs(v - gray))); if (h > 0 && h < 0.03) foot = Math.max(foot, moved); else if (h > 0) high = Math.max(high, moved); }
    assert.ok(foot <= 4 && high > foot + 3, `${kinds[i]} 地平線邊 ${foot}、上面 ${high}`); });
});

void test('流星落到地平線：光暈不溢到地平線以下，貼著地平線跟著空氣淡掉', { timeout: 60000 }, async () => {
  const out = new Float32Array(METEOR_MAX * 12); let hit = null; // 找一顆很亮、頭正好在地平線邊的
  for (let t = 0; t < LOOP && !hit; t += 0.01) { const n = activeMeteors(t, 1, 0, out); for (let i = 0; i < n; i++) if (out[i * 12 + 7] > 1 && Math.abs(out[i * 12 + 5]) < 0.004) hit = { time: t, az: Math.atan2(out[i * 12 + 4], out[i * 12 + 6]) / RAD }; }
  assert.ok(hit); const cam = camera(hit.az, 2, 14), [r] = await run([{ o: of('meteors', { time: hit.time, airTop: 0.156 }), cam }]); let below = 0, foot = 0, high = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const h = -rayOf(cam, x, y)[1], v = Math.max(...at(r, x, y)); if (h < -0.001) below = Math.max(below, v); else if (h < 0.01) foot = Math.max(foot, v); else high = Math.max(high, v); }
  assert.ok(below === 0 && foot < 12 && high > foot, JSON.stringify({ hit, below, foot, high }));
});

void test('彩虹：以反太陽點為中心，主虹約 42 度紅外紫內、副虹約 51 度順序相反較淡、兩虹之間比外面暗', { timeout: 60000 }, async () => {
  const anti = LOW_SUN.map(v => -v), cams = [camera(90, 30, 44), camera(60, 14, 50), camera(118, 14, 50)], gray = 110, rs = await run(cams.map(cam => ({ o: of('rainbow'), cam, back: Array(3).fill(gray / 255) })));
  const bins = Array.from({ length: 300 }, () => [0, 0, 0, 0]); // 每 0.2 度一格
  rs.forEach((r, i) => { for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const d = rayOf(cams[i], x, y); if (d[1] > -0.06) continue; const b = bins[Math.floor(angle(d, anti) * 5)], c = at(r, x, y); if (b) { b[3]++; for (let k = 0; k < 3; k++) b[k] += c[k] - gray; } } });
  const mean = (from, to, c) => { let s = 0, n = 0; for (let i = Math.round(from * 5); i < to * 5; i++) if (bins[i][3]) { s += bins[i][c] / bins[i][3]; n++; } return s / n; }, peak = (from, to, c) => { let best = -1e9, w = 0; for (let i = Math.round(from * 5); i < to * 5; i++) { const v = bins[i][3] ? bins[i][c] / bins[i][3] : -1e9; if (v > best) { best = v; w = i / 5 + 0.1; } } return [w, best]; };
  const [r1, R1] = peak(41.3, 44, 0), [g1] = peak(39, 44, 1), [b1] = peak(39, 44, 2), [r2, R2] = peak(48.5, 51.8, 0), [g2] = peak(48.5, 55, 1), [b2] = peak(48.5, 55, 2);
  assert.ok(Math.abs(r1 - 42.2) < 0.5 && r1 > g1 && g1 > b1 && b1 > 40 && b1 < 41.4, `主虹 紅 ${r1} 綠 ${g1} 藍 ${b1}`); assert.ok(Math.abs(r2 - 50.8) < 0.8 && r2 < g2 && g2 < b2 && b2 < 54, `副虹 紅 ${r2} 綠 ${g2} 藍 ${b2}`);
  assert.ok(R2 < R1 * 0.5, `副虹較淡 ${R1} ${R2}`);
  const dark = mean(44.5, 48, 1), out = mean(55.6, 56, 1), inside = mean(37, 39, 1); assert.ok(dark < out - 6 && inside > out + 2, `暗帶 ${dark}、虹外 ${out}、虹內 ${inside}`);
});

void test('極光：下緣銳利、上緣慢慢散；綠為主，高處才偏紅紫；連兩格只動一點點', { timeout: 60000 }, async () => {
  const times = [40, 212, 640], cam = camera(0, 34, 66), rs = await run(times.flatMap(time => [{ o: of('aurora', { time }), cam }, { o: of('aurora', { time: time + 1 / 60 }), cam }]));
  const rise = [], fall = []; let total = [0, 0, 0], violet = 0;
  for (let i = 0; i < rs.length; i += 2) {
    const r = rs[i]; let move = 0; for (let k = 0; k < r.px.length; k++) move = Math.max(move, Math.abs(r.px[k] - rs[i + 1].px[k])); assert.ok(move > 0 && move < 24, `一格最多差 ${move}`);
    for (let x = 0; x < W; x += 2) { const g = Array.from({ length: H }, (_, y) => at(r, x, y)); g.forEach(c => { total = total.map((v, k) => v + c[k]); if (c[0] > c[1] + 4 && sum(c) > 40) violet++; });
      const top = g.reduce((m, c, y) => (c[1] > g[m][1] ? y : m), 0), v = g[top][1]; if (v < 70 || top < 20 || top > H - 90) continue; // 這一欄最亮的地方：往下掉到三成要幾列、往上掉到三成要幾列
      let a = 1, b = 1; while (a < top && g[top - a][1] > v * 0.35) a++; while (top + b < H - 1 && g[top + b][1] > v * 0.35) b++; rise.push(a); fall.push(b); } }
  const mid = a => a.sort((p, q) => p - q)[a.length >> 1]; assert.ok(rise.length > 20, `${rise.length}`); assert.ok(mid(fall) > mid(rise) * 3, `下緣 ${mid(rise)} 列、上緣 ${mid(fall)} 列`);
  assert.ok(total[1] > total[0] * 1.6 && total[1] > total[2] * 1.3, `綠為主 ${total.join()}`); assert.ok(violet > 20, `有少許紅紫 ${violet}`);
});

void test('時間久了不抖：伺服器時刻那麼大的秒數，畫面和同一相位的小秒數逐點相同；繞回的那一刻接得起來', { timeout: 60000 }, async () => {
  const far = LOOP * 1.5e6, kinds = [['aurora', 212.4], ['meteors', 129.9]]; // 18 億秒＝Unix 時刻的大小
  const rs = await run(kinds.flatMap(([kind, time]) => [{ o: of(kind, { time }), cam: VIEW[kind] }, { o: of(kind, { time: time + far }), cam: VIEW[kind] }]).concat([{ o: of('aurora', { time: far - 0.004 }), cam: VIEW.aurora }, { o: of('aurora', { time: far + 0.004 }), cam: VIEW.aurora }]));
  const worst = (a, b) => a.px.reduce((m, v, i) => Math.max(m, Math.abs(v - b.px[i])), 0);
  for (let i = 0; i < 2; i++) assert.ok(worst(rs[i * 2], rs[i * 2 + 1]) <= 1, `${kinds[i][0]} 差 ${worst(rs[i * 2], rs[i * 2 + 1])}`);
  assert.ok(worst(rs[4], rs[5]) < 12, `繞回時跳了 ${worst(rs[4], rs[5])}`);
});

void test('日蝕：全食時太陽是黑的、旁邊有白的日冕、天頂比地平線暗；血月：暗紅，不是鮮紅', { timeout: 60000 }, async () => {
  const day = [0.35, 0.52, 0.80], cam = camera(180, 45, 30), wide = camera(180, 28, 60), moon = camera(140, 35, 16);
  const [half, total, sky, blood, bite] = await run([{ o: of('eclipse', { strength: 0.55 }), cam, back: day }, { o: of('eclipse'), cam, back: day }, { o: of('eclipse'), cam: wide, back: day }, { o: of('bloodmoon'), cam: moon, back: [0.03, 0.05, 0.12] }, { o: of('bloodmoon', { strength: 0.35 }), cam: moon, back: [0.03, 0.05, 0.12] }]);
  const px = Math.tan(1.5 * RAD) * cam.proj[5] * H / 2, C = [W / 2, H / 2]; assert.ok(sum(at(total, ...C)) < 40, `月亮擋住 ${at(total, ...C).join()}`);
  const ring = Array.from({ length: 24 }, (_, i) => at(total, Math.round(C[0] + Math.cos(i * 15 * RAD) * px * 1.18), Math.round(C[1] + Math.sin(i * 15 * RAD) * px * 1.18))), bright = ring.reduce((s, c) => s + sum(c), 0) / 24; assert.ok(bright > 250, `日冕 ${bright}`); assert.ok(ring.every(c => Math.abs(c[0] - c[2]) < 70), '日冕是白的');
  let lit = 0, dark = 0; for (let y = -px | 0; y <= px; y++) for (let x = -px | 0; x <= px; x++) if (Math.hypot(x, y) < px * 0.95) { if (sum(at(half, C[0] + x, C[1] + y)) > 620) lit++; else dark++; } assert.ok(lit > dark * 0.3 && dark > lit * 0.3, `偏食缺一塊 ${lit} ${dark}`);
  const row = pitch => Math.round((Math.tan((pitch - 28) * RAD) * wide.proj[5] + 1) / 2 * H); assert.ok(sum(at(sky, 20, row(5))) > sum(at(sky, 20, row(54))) + 40, '四周地平線像日落'); assert.ok(sum(at(sky, 20, row(54))) < 0.25 * 255 * (0.35 + 0.52 + 0.8), '天頂很暗'); assert.ok(at(sky, 20, row(5))[0] > at(sky, 20, row(5))[2], '地平線偏橘');
  const R = Math.tan(1.8 * RAD) * moon.proj[5] * H / 2; let c = [0, 0, 0], n = 0; for (let y = -R * 0.9 | 0; y <= R * 0.9; y++) for (let x = -R * 0.9 | 0; x <= R * 0.9; x++) if (Math.hypot(x, y) < R * 0.9) { c = c.map((v, k) => v + at(blood, Math.round(C[0] + x), Math.round(C[1] + y))[k]); n++; }
  c = c.map(v => v / n); assert.ok(c[0] > 60 && c[0] < 150 && c[1] > c[0] * 0.2 && c[1] < c[0] * 0.5 && c[2] < c[1], `暗紅 ${c.map(Math.round).join()}`);
  const line = Array.from({ length: Math.round(R * 1.8) }, (_, i) => sum(at(bite, Math.round(C[0] - R * 0.9 + i), C[1]))); assert.ok(Math.max(...line) > 480 && Math.min(...line) < 200, '月偏食：一邊亮、一邊在影子裡');
});
