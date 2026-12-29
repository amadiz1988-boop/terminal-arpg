// G8L-211 洞穴與野外夜空改用 NASA 真實星雲（cave-nebula，使用者 12/17）。
// - 洞穴判斷（中控 12/17 之三）：climateOf 室內且不是建築室內（DB.isIndoor），或 enclosed()。本服有怪的地圖逐張（public/ro/data/map-info/*.json 的
//   spawn 來源：rAthena npc/re/mobs/dungeons＝地下城、npc/re/mobs/fields＝野外）：地下城 100% 是洞穴、野外 0 張。
// - 洞穴：每張固定一張（地圖名；怪物最高等級 ≥120 用 tarantula，其餘三張平均）；野外晴／少雲的夜：地圖名＋nightOf（跨午夜不換），六張各約 1/6×95%、lion 約 5%。
// - 著色器在真的 WebGL2（無頭 Chromium、SwiftShader）裡畫 createSky，讀回像素：洞穴沒有藍天、往下看約一半亮、地平線無接縫、上下不是鏡像、
//   換圖時顯示卡上的藍天照片不出現、黃昏→夜星雲慢慢亮、lion 只佔天上一塊；貼圖建刪平衡。
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { GAME_DAY, GAME_EPOCH, HIGH_CAVES, LION_CHANCE, WILD_NEBULAE, caveNebula, climateOf, environment, isCave, nightOf, setSkyCave, skyCaveOf, wildNebula } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import { CAVE_LOOK, skyLookOf } from '../ops/ro-stack/dashboard/odin-gfx-weather.mjs';
import { NEBULAE, NEBULA_BELOW, PHOTO, SKY_PHOTOS, photoOf, skyPhotoUrl } from '../ops/ro-stack/dashboard/odin-sky.mjs';

// 遊戲時刻（中控 12/17 16:10：一天＝現實 2 小時）：第 day 個遊戲日的 hm → 現實 ms（同 test-g211-odin-gfx-weather.mjs gt）
const gt = (day, hm) => { const [h, m] = hm.split(':').map(Number); return GAME_EPOCH + (day + (h + m / 60) / 24) * GAME_DAY; };
const ODD = [null, undefined, 0, '', false, 'toString', '__proto__', 'constructor', 'hasOwnProperty'];
const INFO = new URL('../public/ro/data/map-info/', import.meta.url);
const SPAWNS = readdirSync(INFO).filter(f => f.endsWith('.json')).map(f => {
  const t = readFileSync(new URL(f, INFO), 'utf8');
  return { map: f.slice(0, -5), kind: /npc\/re\/mobs\/dungeons\//.test(t) ? 'dungeon' : /npc\/re\/mobs\/fields\//.test(t) ? 'field' : 'other' };
});

void test('洞穴判斷：本服有怪的地圖逐張——地下城 100% 是洞穴、野外 0 張；建築室內不是；enclosed 一成立就是', () => {
  const dun = SPAWNS.filter(r => r.kind === 'dungeon'), field = SPAWNS.filter(r => r.kind === 'field');
  assert.ok(dun.length >= 150 && field.length >= 130, `地下城 ${dun.length}、野外 ${field.length}`);
  const isles = ['odin_tem01', 'odin_tem02', 'odin_tem03']; // 奧丁神殿三張：四面是海的露天群島，不是洞穴（使用者 12/30）
  const missed = dun.filter(r => !isCave(r.map) && !isles.includes(r.map)).map(r => r.map), wrong = field.filter(r => isCave(r.map)).map(r => r.map);
  console.log(`地下城 ${dun.length} 張（洞穴 ${dun.length - missed.length}）：${dun.map(r => r.map).join(' ')}`);
  console.log(`野外 ${field.length} 張（誤判 ${wrong.length}）：${field.map(r => r.map).join(' ')}`);
  console.log(`其他有怪的圖（城鎮、室內、活動）洞穴：${SPAWNS.filter(r => r.kind === 'other' && isCave(r.map)).map(r => r.map).join(' ')}`);
  assert.deepEqual(missed, [], '地下城都是洞穴');
  assert.deepEqual(wrong, [], '野外沒有一張是洞穴');
  for (const m of ['gef_dun00', 'pay_dun00', 'prt_sewb1', 'glast_01', 'moro_vol', 'nameless_n', 'gl_chyard']) assert.equal(isCave(m), true, m);
  for (const m of isles) { assert.equal(isCave(m), false, m); assert.equal(climateOf(m), 'temperate', m); }
  assert.equal(isCave('prt_in', { building: true }), false, '建築室內（DB.isIndoor）不是洞穴');
  assert.equal(isCave('prt_in', { building: 1 }), true, 'building 只認 true');
  assert.equal(isCave('prt_fild08', { enclosed: true }), true, 'enclosed 成立就是洞穴');
  assert.equal(isCave('prt_fild08', { enclosed: 1 }), false, 'enclosed 只認 true');
  assert.equal(isCave('prt_in', { building: true, enclosed: true }), true);
  for (const x of ODD) assert.equal(typeof isCave(x), 'boolean', String(x));
  assert.equal(isCave(), true, '沒有地圖名＝climateOf 室內（同原本的室內規則）');
});

void test('洞穴的星雲：只看地圖名、永久固定；怪物 Lv.120 以上的洞穴用 tarantula（map-info.json 逐張比對），其餘三張平均', () => {
  const info = JSON.parse(readFileSync(new URL('../public/ro/data/map-info.json', import.meta.url), 'utf8')).maps;
  const want = Object.values(info).filter(m => climateOf(m.id) === 'indoor' && (m.fullLevelRange?.max ?? 0) >= 120).map(m => m.id).sort();
  assert.deepEqual([...HIGH_CAVES].sort(), want, 'HIGH_CAVES＝map-info.json 裡最高等級 ≥120 的洞穴');
  const caves = SPAWNS.map(r => r.map).filter(m => isCave(m));
  for (const m of caves) assert.equal(caveNebula(m), HIGH_CAVES.has(m) ? 'tarantula' : caveNebula(m.toUpperCase()), m);
  const rest = caves.filter(m => !HIGH_CAVES.has(m)), share = k => rest.filter(m => caveNebula(m) === k).length / rest.length;
  for (const k of ['trifid', 'cathead', 'cliffs']) assert.ok(share(k) > 0.25 && share(k) < 0.42, `${k} ${share(k).toFixed(3)}`);
  assert.equal(share('tarantula'), 0);
  const count = k => caves.filter(m => caveNebula(m) === k).length;
  console.log(`洞穴 ${caves.length} 張：tarantula ${count('tarantula')}、trifid ${count('trifid')}、cathead ${count('cathead')}、cliffs ${count('cliffs')}`);
  for (const x of ODD) assert.ok(['trifid', 'cathead', 'cliffs'].includes(caveNebula(x)), String(x));
});

void test('野外晚上的星雲：地圖名＋nightOf；跨午夜不換、隔晚重算；六張各約 16%、lion 約 5%（每張圖每晚獨立）', () => {
  const eve = gt(0, '18:00');
  assert.equal(nightOf(gt(0, '23:59')), nightOf(gt(1, '00:01')), '跨遊戲午夜同一晚');
  assert.equal(nightOf(eve), nightOf(gt(1, '06:30')), '到清晨都是同一晚');
  assert.equal(nightOf(gt(1, '11:59')), nightOf(eve)); assert.equal(nightOf(gt(1, '12:00')), nightOf(eve) + 1, '中午換日');
  const maps = SPAWNS.filter(r => r.kind === 'field').map(r => r.map), nights = Array.from({ length: 120 }, (_, i) => nightOf(eve) + i);
  for (const m of maps.slice(0, 20)) assert.equal(wildNebula(m, nightOf(gt(0, '22:00'))), wildNebula(m, nightOf(gt(1, '04:00'))), `${m} 整晚同一張`);
  const all = maps.flatMap(m => nights.map(n => wildNebula(m, n))), share = k => all.filter(x => x === k).length / all.length;
  assert.ok(Math.abs(share('lion') - LION_CHANCE) < 0.01, `lion ${share('lion').toFixed(4)}`);
  for (const k of WILD_NEBULAE) assert.ok(Math.abs(share(k) - 0.95 / 6) < 0.015, `${k} ${share(k).toFixed(4)}`);
  assert.deepEqual(new Set(all), new Set([...WILD_NEBULAE, 'lion']));
  const changed = maps.filter(m => wildNebula(m, nights[0]) !== wildNebula(m, nights[1])).length / maps.length;
  assert.ok(changed > 0.6, `隔晚重算（換張的圖 ${changed.toFixed(2)}）`);
  assert.equal(wildNebula('PRT_FILD08', 7), wildNebula('prt_fild08', 7), '同圖同晚所有玩家同一張（地圖名大小寫不影響）');
  for (const x of ODD) assert.ok([...WILD_NEBULAE, 'lion'].includes(wildNebula(x, x)), String(x));
});

void test('skyLookOf：洞穴＝深空＋那張星雲，不看天氣與時刻（沒有藍天、雲、太陽）；建築室內照舊；野外帶今晚那張；洞穴沒有天氣', () => {
  const sun = [0.5, -0.5, 0.7], place = (map, cave, ms) => ({ map, cave, night: nightOf(ms) });
  const noonRain = skyLookOf(environment('gef_dun00', gt(0, '12:00'), 'rain'), sun, place('gef_dun00', true, gt(0, '12:00')));
  const nightClear = skyLookOf(environment('gef_dun00', gt(0, '21:00'), 'clear'), sun, place('gef_dun00', true, gt(0, '21:00')));
  assert.deepEqual(noonRain, nightClear, '洞穴不受天氣、日夜影響');
  assert.deepEqual(noonRain, { ...CAVE_LOOK, cave: true, nebula: caveNebula('gef_dun00') });
  for (const c of [...noonRain.zenith, ...noonRain.horizon]) assert.ok(c < 0.06, `深空 ${noonRain.zenith} ${noonRain.horizon}`);
  assert.ok(noonRain.zenith[2] < 0.03 && noonRain.sunVisible === 0 && noonRain.cover === 0 && noonRain.glow.every(g => g === 0), '沒有藍天、雲、太陽光暈');
  assert.equal(skyLookOf(null, sun, place('gef_dun00', true, 0)).cave, true, '還沒算到 env 也照洞穴');
  assert.equal(skyLookOf(environment('prt_in', gt(0, '21:00')), sun, place('prt_in', false, 0)), null, '建築室內：原本的晴天');
  assert.equal(skyLookOf(environment('prt_in', gt(0, '21:00')), sun, place('prt_in', 'yes', 0)), null, 'cave 只認 true');
  const ms = gt(5, '21:00'), wild = skyLookOf(environment('prt_fild08', ms, 'clear'), sun, place('prt_fild08', false, ms));
  assert.equal(wild.nebula, wildNebula('prt_fild08', nightOf(ms))); assert.notEqual(wild.nebula, wildNebula('prt_fild08', 0), '第 5 晚和第 0 晚不同張（看的是 place.night）'); assert.equal(wild.cave, undefined);
  assert.equal(skyLookOf(environment('prt_fild08', ms, 'clear'), sun).nebula, null, '沒給 place：沒有星雲（舊呼叫照舊）');
  const shut = environment('prt_fild08', gt(0, '12:00'), 'storm', true);
  assert.ok(shut.indoor && shut.weather.rain === 0 && shut.weather.wet === 0 && shut.wind === 0, 'enclosed 洞穴（野外氣候）也沒有雨');
  assert.equal(environment('prt_fild08', gt(0, '12:00'), 'storm', 'yes').indoor, false, 'cave 只認 true');
  const cv = h => environment('prt_fild08', gt(0, h), 'rain', true); // 中控 12/17：洞穴不像戶外——沒有雲影、太陽方位、日夜色調的變化
  assert.deepEqual([cv('12:00').tod, cv('12:00').sun, cv('12:00').weather.cloud], [cv('00:30').tod, cv('00:30').sun, 0], '洞穴中午和半夜同一組光（沒有日夜色調、沒有雲影）');
  setSkyCave('mora.gat', true); assert.equal(skyCaveOf('mora'), true, 'hunt-stage 換圖算好的（含 enclosed）'); assert.equal(skyCaveOf('MORA.rsw'), true);
  assert.equal(skyCaveOf('prt_fild08'), false, '還沒算到的圖：地圖名規則'); assert.equal(skyCaveOf('gef_dun00'), true);
  setSkyCave('gef_dun00', false); assert.equal(skyCaveOf('gef_dun00'), false, '算好的結果優先');
  setSkyCave('prt_fild08', 1); assert.equal(skyCaveOf('prt_fild08'), false, 'cave 只認 true'); setSkyCave('', false);
});

void test('photoOf：洞穴一律星雲；野外只有晴／少雲的夜換星雲，多雲、陰雨、黃昏、白天照舊', () => {
  const L = o => ({ cover: 0, night: 0, glow: [0, 0, 0], ...o });
  assert.equal(photoOf(L({ cave: true, nebula: 'cliffs', cover: 1, glow: [1, 0, 0] })), 'cliffs', '洞穴：天氣、黃昏都不管');
  assert.equal(photoOf(L({ cave: true, nebula: 'nope' })), 'clear', '沒有這張星雲：照原本規則');
  assert.equal(photoOf(L({ cave: 1, nebula: 'cliffs', cover: 1 })), 'overcast', 'cave 只認 true');
  assert.equal(photoOf(L({ night: 1, nebula: 'pillars' })), 'pillars'); assert.equal(photoOf(L({ night: 0.5, cover: 0.32, nebula: 'lion' })), 'lion');
  assert.equal(photoOf(L({ night: 1, cover: 0.33, nebula: 'pillars' })), 'night', '多雲的夜：照舊是雲');
  assert.equal(photoOf(L({ night: 1, cover: 0.67, nebula: 'pillars' })), 'overcast', '陰天、雨夜：雲');
  assert.equal(photoOf(L({ night: 0.49, nebula: 'pillars' })), 'clear', '白天照舊');
  assert.equal(photoOf(L({ night: 0.5, glow: [0.6, 0, 0], nebula: 'pillars' })), 'dusk', '黃昏照舊');
  for (const x of ODD) assert.equal(photoOf(L({ night: 1, nebula: x })), 'night', `奇怪的 nebula ${String(x)}`);
});

void test('素材：每張 ≤120 KB（效能模式那張 ≤60 KB）、顯示卡 ≤ 照片天空 4k 那張、網址帶 sha 前 12 碼、上傳可切 PHOTO.strips 條', () => {
  const photoGpu = 4096 * 1024 * 4;
  assert.deepEqual(Object.keys(NEBULAE).sort(), [...WILD_NEBULAE, 'lion'].sort());
  for (const [k, e] of Object.entries(NEBULAE)) {
    assert.ok(e.big.bytes > 10000 && e.big.bytes <= 120000, `${k} ${e.big.bytes}`); assert.ok(e.small.bytes > 5000 && e.small.bytes <= 60000, `${k} small ${e.small.bytes}`);
    assert.ok(e.big.px * e.big.px * 4 <= photoGpu && e.small.px * 2 === e.big.px, `${k} ${e.big.px}`);
    for (const f of [e.big, e.small]) { assert.match(f.sha256, /^[0-9a-f]{64}$/); assert.equal(f.px % PHOTO.strips, 0); }
    assert.equal(skyPhotoUrl(k, false), `/ro/client/sky/nebula-${k}-hd.webp?v=${e.big.sha256.slice(0, 12)}`);
    assert.equal(skyPhotoUrl(k, true), `/ro/client/sky/nebula-${k}.webp?v=${e.small.sha256.slice(0, 12)}`);
    assert.ok(e.gain >= 0.5 && e.gain <= 0.7, `${k} 不要太亮 ${e.gain}`);
  }
  assert.equal(skyPhotoUrl('clear', false), `/ro/client/sky/${SKY_PHOTOS.clear.file}-4k.webp?v=${SKY_PHOTOS.clear.big.sha256.slice(0, 12)}`, '照片天空網址不變');
  assert.equal(NEBULA_BELOW, 0.5);
});

void test('署名：設定頁最下方一行小字、七張都在、沒有 NASA 標誌', () => {
  const html = readFileSync(new URL('../ops/ro-stack/dashboard/index.html', import.meta.url), 'utf8');
  const m = html.match(/<p id="skyCredits" class="sky-credits"><small>([^<]+)<\/small><\/p><\/details>\s*<\/section>/);
  assert.ok(m, '系統設定頁 section 的最後一行（收在「圖片來源」裡，點開看全文）');
  for (const c of ['NASA, ESA, STScI; Image Processing: Joseph DePasquale (STScI)', 'NASA, ESA, CSA, STScI; Image Processing: Joseph DePasquale (STScI)', 'NASA, ESA, CSA, STScI／',
    'NASA, ESA, CSA, STScI, Webb ERO Production Team', 'NASA, ESA, CSA, STScI; Image Processing: Joseph DePasquale, Anton Koekemoer, Alyssa Pagan (STScI)',
    'NASA, ESA, K. Stapelfeldt (Jet Propulsion Laboratory) and D. Watson (University of Rochester); Processing: Gladys Kober (NASA/Catholic University of America)',
    'NASA, ESA, CSA, STScI; Image Processing: Alyssa Pagan (STScI)']) assert.ok(m[1].includes(c), c);
  assert.doesNotMatch(html, /nasa[^"]*\.(png|svg|webp|jpg)|meatball|NASA logo/i, '不用 NASA 標誌');
});

// ---- 真的 WebGL2：createSky（模組原文用 data: URL 載進頁面），星雲用合成圖 ----
const SKY_SRC = readFileSync(new URL('../ops/ro-stack/dashboard/odin-sky.mjs', import.meta.url), 'utf8');
const sub = (a, b) => a.map((x, i) => x - b[i]), norm = v => { const n = Math.hypot(...v); return v.map(x => x / n); }, cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
function lookAt(eye, at, up = [0, -1, 0]) { const z = norm(sub(eye, at)), x = norm(cross(up, z)), y = cross(z, x); return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1]; }
const perspective = (fovy, aspect, near, far) => { const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far); return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]; };
const cam = (yaw, pitch, fov = 0.9) => { const y = yaw * Math.PI / 180, p = pitch * Math.PI / 180, eye = [100, -20, 100]; return { mv: lookAt(eye, [100 + Math.sin(y) * Math.cos(p), -20 - Math.sin(p), 100 + Math.cos(y) * Math.cos(p)], Math.abs(pitch) > 89 ? [0, 0, 1] : [0, -1, 0]), proj: perspective(fov, 120 / 260, 1, 800) }; };
async function skyRun({ src, patterns, steps }) {
  const W = 120, H = 260, mod = await import(`data:text/javascript;base64,${btoa(unescape(encodeURIComponent(src)))}`);
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const gl = cv.getContext('webgl2'); let made = 0, freed = 0;
  const ct = gl.createTexture.bind(gl), dt = gl.deleteTexture.bind(gl); gl.createTexture = () => { made++; return ct(); }; gl.deleteTexture = t => { freed++; return dt(t); };
  const img = p => { // 64×64：solid＝單色；pos＝R 隨 x、G 隨 y（看得出鏡像／轉向）；其餘照片同原本測試的單色
    const c = document.createElement('canvas'); c.width = 64; c.height = 64; const x = c.getContext('2d'), d = x.createImageData(64, 64);
    for (let y = 0; y < 64; y++) for (let i = 0; i < 64; i++) d.data.set([...(p.type === 'pos' ? [i * 4, y * 4, 128] : p.rgb), 255], (y * 64 + i) * 4);
    x.putImageData(d, 0, 0); return createImageBitmap(c);
  };
  const urls = [], sky = mod.createSky({ small: () => false, load: url => { urls.push(url); const name = url.split('/').pop().split(/-hd\.webp|-4k\.webp|\.webp/)[0].replace(/^nebula-/, ''); const kind = mod.SKY_PHOTOS[name] ? name : Object.keys(mod.SKY_PHOTOS).find(k => mod.SKY_PHOTOS[k].file === name) ?? name; return img(patterns[kind]); } });
  gl.viewport(0, 0, W, H); const out = [];
  for (const s of steps) {
    if (s.cancel) sky.cancelUpload(); if (s.restore) sky.contextRestored(); // 離開沉浸（odin-cinema-stage set(false)）／換新 WebGL 環境（#911）
    if (s.poison) { gl.activeTexture(gl.TEXTURE15); const t = ct(), bind = gl.bindTexture; bind.call(gl, gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 1, 1, 0, gl.RGBA, gl.FLOAT, new Float32Array(4).fill(NaN)); for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST); gl.bindTexture = (target, x) => bind.call(gl, target, gl.getParameter(gl.ACTIVE_TEXTURE) === gl.TEXTURE15 ? t : x); } // 第二張照片的位置塞一張「不是數字」：讀了就會滲進畫面
    mod.setSkyLook(s.look); mod.setDeep(s.deep ?? 0); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); sky.draw(gl, s.mv, s.proj, s.tick, [0.5, 0.6, 0.7]);
    let px = null; if (s.read) { px = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px); px = Array.from(px); }
    if (s.flush) await new Promise(r => setTimeout(r, 30));
    out.push({ px, diag: sky.diagnostics(), made, freed });
  }
  return { W, H, out, urls };
}
async function inChrome(fn, arg) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try { const page = await browser.newPage(); return await page.evaluate(fn, arg); } finally { await browser.close(); }
}
const T = 1200e3; // PHOTO.period 的整數倍：飄移 sin＝0
const load = (look, c, t0 = T - 7000) => [{ look, tick: t0, ...c, flush: true }, ...Array.from({ length: PHOTO.strips }, (_, i) => ({ look, tick: t0 + 1 + i, ...c }))];
const shot = (look, c, tick = T) => ({ look, tick, ...c, read: true });
const at = (r, x, y) => { const k = (r.H - 1 - y) * r.W + x, p = r.px; return [p[k * 4], p[k * 4 + 1], p[k * 4 + 2]]; }; // y 從畫面上緣算
const block = (r, cx, cy) => { const v = []; for (let y = cy - 3; y <= cy + 3; y++) for (let x = cx - 3; x <= cx + 3; x++) v.push(at(r, x, y)); return [0, 1, 2].map(c => v.map(p => p[c]).sort((a, b) => a - b)[v.length >> 1]); }; // 中位數：避開星點
const blue = r => // 藍天：明顯偏藍（星點是白偏藍 0.9／1.0，不算）
  { let n = 0; for (let y = 0; y < r.H; y++) for (let x = 0; x < r.W; x++) { const [R, G, B] = at(r, x, y); if (B > 70 && B > R + 80) n++; } return n; };
const CAVE = { ...CAVE_LOOK, cave: true, nebula: 'trifid' }, DAY = { sun: [0.55, -0.42, 0.62], zenith: [0.17, 0.43, 0.86], horizon: [0.74, 0.87, 0.98], cover: 0, night: 0, sunVisible: 1, cloud: 1, glow: [0, 0, 0] };
const GRAY = { type: 'solid', rgb: [200, 200, 200] }, SKYBLUE = { type: 'solid', rgb: [40, 120, 255] };

void test('WebGL2 洞穴：沒有藍天；往下看（中間與牆外的黑洞）星雲約一半亮；地平線上下無接縫；上下不是鏡像；換圖時顯示卡上的藍天照片不出現', { timeout: 120000 }, async () => {
  const up = cam(0, 60), down = cam(0, -60), level = cam(30, 0), hi = cam(30, 25), lo = cam(30, -25);
  const steps = [...load(DAY, up), shot(DAY, up), shot(CAVE, up, T + 1), ...load(CAVE, up, T + 2), shot(CAVE, up, T + 3000), shot(CAVE, up, T * 2), shot(CAVE, down, T * 2), shot(CAVE, level, T * 2)];
  const r = await inChrome(skyRun, { src: SKY_SRC, patterns: { clear: SKYBLUE, trifid: GRAY }, steps });
  const S = i => ({ ...r.out.at(i), W: r.W, H: r.H }), n = PHOTO.strips + 1;
  assert.ok(blue(S(n)) > 20000, `白天照片是藍天（對照）${blue(S(n))}`);
  assert.equal(blue(S(n + 1)), 0, '進洞穴那一幀：藍天照片權重 0');
  assert.equal(blue(S(-4)), 0, '星雲淡入途中也沒有藍天');
  const upPx = S(-3), downPx = S(-2), side = S(-1);
  assert.equal(blue(upPx), 0); assert.equal(blue(downPx), 0); assert.equal(blue(side), 0);
  const u = block(upPx, 60, 130), d = block(downPx, 60, 130), k = NEBULAE.trifid.gain * 200;
  assert.ok(Math.abs(u[1] - k) < 12, `抬頭：星雲 ${u}（預期約 ${k.toFixed(0)}）`);
  assert.ok(Math.abs(d[1] / u[1] - NEBULA_BELOW) < 0.08, `往下看約一半亮 ${d} / ${u}`);
  const row = y => [0, 1, 2].map(c => Array.from({ length: r.W }, (_, x) => at(side, x, y)[c]).sort((p, q) => p - q)[r.W >> 1]); // 每列中位數（星點不算）
  let seam = 0; for (let y = 1; y < r.H; y++) seam = Math.max(seam, ...row(y).map((v, c) => Math.abs(v - row(y - 1)[c])));
  assert.ok(seam <= 4, `平視：相鄰兩列最大差 ${seam}（地平線沒有接縫）`);
  assert.ok(row(20)[1] > 40 && row(r.H - 21)[1] > 20, `平視看得到上下兩片星雲 ${row(20)} ${row(r.H - 21)}`);
  assert.deepEqual(r.out.at(-1).diag.alive <= 2 ? 'ok' : r.out.at(-1).diag, 'ok');
  const mir = await inChrome(skyRun, { src: SKY_SRC, patterns: { trifid: { type: 'pos' } }, steps: [...load(CAVE, hi), shot(CAVE, hi, T * 2), shot(CAVE, lo, T * 2)] });
  const A = { ...mir.out.at(-2), W: mir.W, H: mir.H }, B = { ...mir.out.at(-1), W: mir.W, H: mir.H };
  let same = 0, half = 0; for (let y = 0; y < mir.H; y += 4) for (let x = 0; x < mir.W; x += 4) { const a = at(A, x, y), b = at(B, x, mir.H - 1 - y); half++; if (Math.abs(a[0] * NEBULA_BELOW - b[0]) < 6 && Math.abs(a[1] * NEBULA_BELOW - b[1]) < 6) same++; }
  assert.ok(same / half < 0.3, `往下看不是往上看的鏡像（相同 ${same}/${half}）`);
});

void test('WebGL2 野外夜：黃昏→夜星雲慢慢亮（night 0.4 看不到、0.65 一半、0.9 以上全亮）；lion 只是天上一塊、別的方向沒有；地平線附近融進底色', { timeout: 120000 }, async () => {
  const up = cam(0, 60), dark = { sun: [0.55, 0.42, 0.62], zenith: [0, 0, 0], horizon: [0, 0, 0], cover: 0, cloud: 1, sunVisible: 0, glow: [0, 0, 0] };
  const night = (n, nebula = 'pillars') => ({ ...dark, night: n, nebula });
  const steps = [...load(night(1), up), shot(night(0.4), up, T * 2), shot(night(0.65), up, T * 2), shot(night(0.9), up, T * 2), shot(night(1), up, T * 2), shot(night(1), cam(0, 2), T * 2)];
  const r = await inChrome(skyRun, { src: SKY_SRC, patterns: { pillars: GRAY }, steps });
  const g = i => block({ ...r.out[i], W: r.W, H: r.H }, 60, 130)[1], base = PHOTO.strips + 1, k = NEBULAE.pillars.gain * 200;
  assert.ok(g(base) <= 3, `night 0.4：${g(base)}`); assert.ok(Math.abs(g(base + 1) - k / 2) < 10, `night 0.65 一半：${g(base + 1)}`);
  assert.ok(Math.abs(g(base + 2) - k) < 10 && Math.abs(g(base + 3) - k) < 10, `夜深全亮：${g(base + 2)} ${g(base + 3)}`);
  const low = { ...r.out[base + 4], W: r.W, H: r.H }; let edge = 0; for (let x = 0; x < r.W; x++) edge = Math.max(edge, at(low, x, 129)[1]);
  assert.ok(edge < 20, `地平線（平視中線）星雲已融進底色：${edge}`);
  const wide = (yaw, pitch) => cam(yaw, pitch, 1.6), lit = s => { let n = 0; for (let i = 0; i < s.px.length; i += 4) if (s.px[i + 1] > 40) n++; return n / (s.px.length / 4); };
  const lion = await inChrome(skyRun, { src: SKY_SRC, patterns: { lion: GRAY, trifid: GRAY }, steps: [...load(night(1, 'lion'), wide(0, 37)), shot(night(1, 'lion'), wide(0, 37), T * 2), shot(night(1, 'lion'), wide(180, 37), T * 2), ...load(night(1, 'trifid'), wide(0, 37), T * 2 + 1), shot(night(1, 'trifid'), wide(0, 37), T * 4)] });
  const toward = lit(lion.out[PHOTO.strips + 1]), away = lit(lion.out[PHOTO.strips + 2]), whole = lit(lion.out.at(-1));
  assert.ok(toward > 0.03 && toward < 0.4, `lion：天上一塊（${toward.toFixed(3)}）`); assert.ok(away < 0.005, `背對 lion 那邊沒有（只剩星點 ${away.toFixed(4)}）`); assert.ok(whole > 0.6, `整片天的星雲（${whole.toFixed(3)}）`);
  assert.equal(lion.out.at(-1).diag.alive, 1, '換張後舊貼圖刪掉');
});

void test('WebGL2 貼圖：洞穴↔野外白天↔野外星雲夜來回 6 輪，同時最多 2 張、每輪回原水位（存活 1）、每輪只下載當下那一張', { timeout: 120000 }, async () => {
  const c = cam(0, 60), wildNight = { ...DAY, sun: [0.55, 0.42, 0.62], night: 1, sunVisible: 0, zenith: [0.02, 0.03, 0.1], horizon: [0.07, 0.09, 0.17], nebula: 'yso' };
  const steps = []; let t = T;
  for (let i = 0; i < 6; i++) for (const look of [CAVE, DAY, wildNight]) { steps.push(...load(look, c, t)); steps.push({ look, tick: t + 7000, ...c }); t += 10000; }
  const r = await inChrome(skyRun, { src: SKY_SRC, patterns: { trifid: GRAY, clear: SKYBLUE, yso: GRAY }, steps });
  assert.ok(r.out.every(s => s.diag.alive <= 2), '同時最多兩張');
  const ends = r.out.filter((_, i) => (i + 1) % (PHOTO.strips + 2) === 0).map(s => s.diag.alive);
  assert.deepEqual(ends, Array(18).fill(1), '每次換完存活 1');
  assert.equal(r.urls.length, 18, '每換一次只下載一張'); assert.equal(r.out.at(-1).made - r.out.at(-1).freed, 1);
  assert.ok(r.urls.every(u => /nebula-(trifid|yso)-hd\.webp\?v=|kloofendal/.test(u)), r.urls.join(' '));
});

// ---- 整台舞台（真的 odin-rbl-stage／odin-hunt-stage／odin-cinema-stage＋Legacy 的 Altitude、Models、Sky，同 test-g211-odin-drone-stage.mjs 的頁）----
// 換圖（Models.init）時 hunt-stage 用 isCave＋enclosed＋DB.isIndoor 算好洞穴給天空；洞穴裡沒開沉浸（俯瞰）也畫天空（中間與牆外的黑洞透出星雲），野外俯瞰照舊不畫。
const DASH = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const STAGE_PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0"><script type="module">
const out = window.__out = { ready: false };
try {
  const V = '/vendor/rbl/';
  const { createRblStage } = await import('/odin-rbl-stage.mjs');
  const { default: MapRenderer } = await import(V + 'Renderer/MapRenderer.js');
  const { default: Renderer } = await import(V + 'Renderer/Renderer.js');
  const { default: Altitude } = await import(V + 'Renderer/Map/Altitude.js');
  const { default: Models } = await import(V + 'Renderer/Map/Models.js');
  const { default: Sky } = await import(V + 'Renderer/Effects/Sky.js');
  const { enclosed } = await import('/odin-hunt-director.mjs');
  const { skyCaveOf } = await import('/odin-gfx-sky.mjs');
  const { setSkyLook } = await import('/odin-sky.mjs');
  Models.init = function () {};
  let deepAt = null; MapRenderer.onRender = function () { deepAt?.push(window.__stage.diagnostics().gfx.deep); };
  const stage = window.__stage = createRblStage({ scope: { maps: ['prontera'], jobs: [0], sexes: [0, 1], hairs: [0, 1, 2] }, selfLook: () => ({ sex: 1, hair: 2 }), exploring: () => false });
  stage.size(120, 260, 1);
  MapRenderer.setMap = function (name) { this.loading = true; this.currentMap = name; };
  const feed = stage.open();
  feed.feed(undefined, { k: 'base', map: 'prontera', self: { id: 10, kd: 'pc', cls: 0, x: 50, y: 50, dir: 0, st: 0, spd: 150, opt: 0, lv: 9, nm: 'n', look: [0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0] } });
  // 一張 100×100 的圖：walls＝每 4 格一道 1 格寬的牆（高 h），其餘可走平地
  const enter = (name, wall) => {
    const W = 100, cells = new Float32Array(W * W * 5);
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) { const k = (y * W + x) * 5, high = wall !== 0 && (x % 4 === 2 || y % 4 === 2); for (let c = 0; c < 4; c++) cells[k + c] = high ? wall : 0; cells[k + 4] = high ? 0 : Altitude.TYPE.WALKABLE; }
    MapRenderer.currentMap = name + '.gat'; Altitude.init({ width: W, height: W, cells }); Models.init(null, { buffer: new Float32Array(0) });
    return { cave: skyCaveOf(name), shut: enclosed(W, W, (x, y) => Altitude.getCellHeight(x, y), (x, y) => Boolean(Altitude.getCellType(x, y) & Altitude.TYPE.WALKABLE)) };
  };
  const gl = Renderer.gl, mv = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -10, 1]), proj = new Float32Array([1.2, 0, 0, 0, 0, 0.6, 0, 0, 0, 0, -1, -1, 0, 0, -2, 0]);
  Sky.init(gl, 'prt_fild08.rsw'); // Legacy 的天空：不在 WeatherTable.sky 的圖＝黑、不畫雲（Sky.js:53-58）
  const draws = look => { setSkyLook(look); let n = 0; for (const k of ['drawArrays', 'drawElements']) gl[k] = (...a) => { if (gl.getParameter(gl.VIEWPORT)[0] >= 0) n++; return WebGL2RenderingContext.prototype[k].apply(gl, a); }; try { Sky.render(gl, mv, proj, { exist: false }, 1000); } finally { delete gl.drawArrays; delete gl.drawElements; } return n; }; // 天空用網格畫（drawElements），兩種都數；暖機那一筆畫在畫面外（視埠從 -2 起），不算
  out.dungeon = enter('gef_dun00', 0); out.field = enter('prt_fild08', 0);
  out.wallUp = enter('prt_fild08', 40); out.wallDown = enter('prt_fild08', -40); out.after = enter('prt_fild07', 0);
  out.caveSky = draws({ zenith: [0, 0, 0], horizon: [0, 0, 0], sun: [0, -1, 0], cover: 0, night: 1, sunVisible: 0, cloud: 0, glow: [0, 0, 0], cave: true, nebula: 'trifid' });
  out.fieldSky = draws({ zenith: [0, 0, 0], horizon: [0, 0, 0], sun: [0, -1, 0], cover: 0, night: 1, sunVisible: 0, cloud: 0, glow: [0, 0, 0], nebula: 'trifid' });
  out.offSky = draws(null);
  const air = name => { enter(name, 0); stage.immersive(true); MapRenderer.onRender(Renderer.tick, gl); const on = stage.diagnostics().gfx.air; stage.immersive(false); MapRenderer.onRender(Renderer.tick, gl); return [on, stage.diagnostics().gfx.air]; }; // camera-polish 2：開沉浸時遠處淡進天空，洞穴不加
  out.air = [air('prt_fild08'), air('gef_dun00')];
  // camera-polish 6：洞穴俯瞰飛多高（導演的 lift）→ 主畫面的 deep；小視窗那一遍（先畫）是 0；離開就歸零。lift 與小視窗由換掉的導演模組給（LIFTED），沒換就一直是 0
  enter('gef_dun00', 0); stage.immersive(true); out.deep = [0, 7.5, 15, 40].map(l => { window.liftTo = l; deepAt = []; MapRenderer.onRender(Renderer.tick, gl); const seen = deepAt; deepAt = null; return seen; });
  window.liftTo = undefined; stage.immersive(false); MapRenderer.onRender(Renderer.tick, gl); out.deepAfter = stage.diagnostics().gfx.deep;
  out.ready = true;
} catch (error) { out.error = String(error?.stack ?? error); out.ready = true; }
</script>`;
const DIRECTOR_FILE = 'odin-hunt-director.mjs', LIFTED = () => ({ [DIRECTOR_FILE]: `import { createHuntDirector as real } from './real-director.mjs';
export * from './real-director.mjs';
export function createHuntDirector(o) { const d = real(o), frame = d.frame; d.frame = function (t) { const s = frame.call(this, t); return s && window.liftTo !== undefined ? { ...s, lift: window.liftTo, pip: s.main, pipAlpha: 1, pipBig: 0 } : s; }; return d; }`, 'real-director.mjs': readFileSync(new URL(DIRECTOR_FILE, DASH), 'utf8') });
async function stageOut(served = {}) { // served：換掉哪個檔的內容（變異用，不寫檔）
  const { createServer } = await import('node:http'), { extname } = await import('node:path'), { chromium } = await import('playwright');
  const { rblKeyOfPath } = await import('../ops/ro-stack/dashboard/rbl-client-static.mjs');
  const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css' };
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    if (path === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(STAGE_PAGE); return; }
    if (rblKeyOfPath(path) !== null || path.includes('..') || !TYPES[extname(path)]) { res.writeHead(404); res.end(); return; }
    try { const body = served[path.slice(1)] ?? readFileSync(new URL(`.${decodeURIComponent(path)}`, DASH)); res.writeHead(200, { 'content-type': TYPES[extname(path)] }); res.end(body); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
  const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const out = await (await page.waitForFunction(() => window.__out?.ready && window.__out, null, { timeout: 60000 })).jsonValue();
    assert.equal(out.error, undefined, out.error); assert.deepEqual(errors.filter(e => !/sky photo|Failed to load|404/i.test(e)), []);
    return out;
  } finally { await browser.close(); await new Promise(ok => server.close(ok)); }
}
void test('整台舞台：換圖時算洞穴（地下城名、enclosed 幾何兩條路都通到天空）；洞穴俯瞰也畫天空、野外與關畫面增強的俯瞰照舊不畫；沉浸的空氣只在野外（附變異）', { timeout: 120000 }, async () => {
  const out = await stageOut();
  assert.deepEqual(out.air, [[true, false], [false, false]], '野外開沉浸才有空氣、關掉就沒有；洞穴一直沒有');
  const HUNT = readFileSync(new URL('odin-hunt-stage.mjs', DASH), 'utf8'), on = 'setAir((director.on() || tilt.on()) && !cave);'; assert.equal(HUNT.split(on).length, 2, '變異錨點'); assert.notDeepEqual((await stageOut({ 'odin-hunt-stage.mjs': HUNT.replace(on, 'setAir(director.on());') })).air, out.air, '變異：洞穴也加');
  const want = [[0, 0], [0, 0.5], [0, 1], [0, 1]]; const flown = await stageOut(LIFTED()); assert.deepEqual([flown.deep, flown.deepAfter], [want, 0], '洞穴俯瞰：小視窗那一遍是 0、主畫面照高度 0 → 0.5 → 1；離開歸零');
  for (const [name, from, to] of [['主畫面不開', 'setDeep(Math.min(1, Math.max(0, show.lift) / 15));', ''], ['離開不歸零、小視窗也有', 'setDeep(0); //', '//']]) { assert.equal(HUNT.split(from).length, 2, `變異錨點：${name}`); const m = await stageOut({ ...LIFTED(), 'odin-hunt-stage.mjs': HUNT.replace(from, to) }); assert.notDeepEqual([m.deep, m.deepAfter], [want, 0], `變異：${name}`); }
  assert.deepEqual(out.dungeon, { cave: true, shut: false }, '地下城：沒有牆也是洞穴（地圖名規則）');
  assert.deepEqual(out.field, { cave: false, shut: false }, '野外平地不是');
  const wall = [out.wallUp, out.wallDown].find(w => w.shut);
  assert.ok(wall, `其中一個方向的牆是 enclosed ${JSON.stringify([out.wallUp, out.wallDown])}`);
  assert.equal(wall.cave, true, 'enclosed 的野外名也是洞穴（hunt-stage 交給天空）');
  assert.deepEqual(out.after, { cave: false, shut: false }, '換到下一張圖重算');
  assert.equal(out.caveSky, 1, '洞穴：俯瞰（沒開沉浸）也畫天空');
  assert.equal(out.fieldSky, 0, '野外俯瞰照舊不畫'); assert.equal(out.offSky, 0, '關畫面增強（原本的晴天）俯瞰不畫');
});

void test('WebGL2 洞穴：離開沉浸（上傳到一半作廢）、換新 WebGL 環境之後，下一次畫照樣是那張星雲、沒有藍天、不漏貼圖', { timeout: 120000 }, async () => {
  const up = cam(0, 60), half = Math.floor(PHOTO.strips / 2);
  const steps = [{ look: CAVE, tick: T - 9000, ...up, flush: true }, ...Array.from({ length: half }, (_, i) => ({ look: CAVE, tick: T - 8999 + i, ...up })),
    { look: CAVE, tick: T - 8000, ...up, cancel: true }, // 上傳到一半離開沉浸：未傳完那張丟掉；洞穴俯瞰仍畫天空，所以下一幀重新要
    ...load(CAVE, up, T - 7000), shot(CAVE, up, T),
    { look: CAVE, tick: T + 1, ...up, restore: true }, ...load(CAVE, up, T + 2), shot(CAVE, up, T * 2)];
  const r = await inChrome(skyRun, { src: SKY_SRC, patterns: { trifid: GRAY }, steps });
  const S = i => ({ ...r.out.at(i), W: r.W, H: r.H }), k = NEBULAE.trifid.gain * 200;
  const cancelAt = half + 1, afterCancel = S(cancelAt + PHOTO.strips + 2), afterRestore = S(-1);
  assert.equal(r.out[cancelAt - 1].made, 1, '作廢前正在上傳一張'); assert.equal(r.out[cancelAt].freed, 1, '作廢時刪掉上傳到一半那張');
  for (const [name, s] of [['離開沉浸後', afterCancel], ['換新環境後', afterRestore]]) {
    assert.equal(blue(s), 0, `${name}沒有藍天`);
    const g = block(s, 60, 130)[1]; assert.ok(Math.abs(g - k) < 12, `${name}星雲 ${g}（預期約 ${k.toFixed(0)}）`);
    assert.equal(s.diag.shown, 'trifid', `${name}顯示 trifid`);
  }
  assert.equal(afterCancel.made - afterCancel.freed, 1, '離開沉浸後顯示卡上只有那一張');
  assert.ok(r.urls.length >= 2 && r.urls.every(u => /nebula-trifid-hd\.webp\?v=/.test(u)), r.urls.join(' '));
});

// ---- 著色器參考值（odin-sky.mjs FRAGMENT 的 tap／sky／main 照寫成 JS）：每個像素該取星雲圖的哪一點、多亮 ----
// 星雲＝立體投影平面上的一張圓（p＝d.xz／(1＋h)，轉 off×2π）；往下看＝把方向轉 137.5°、翻到上半球、縮 0.62、移 (0.17, −0.12)、亮度 NEBULA_BELOW。deep（camera-polish 6，洞穴俯瞰飛多高）：改移到圖中央正對鏡頭正下方、亮度補到和天空一樣。
function refPixel(c, x, y, W, H, { off = 0, place = NEBULAE.trifid.place, gain = NEBULAE.trifid.gain, deep = 0, below = NEBULA_BELOW + (1 - NEBULA_BELOW) * deep, look = CAVE } = {}) {
  const v = [((x + 0.5) / W * 2 - 1) / c.proj[0], (1 - (y + 0.5) / H * 2) / c.proj[5], -1];
  let d = [0, 1, 2].map(i => c.mv[i * 4] * v[0] + c.mv[i * 4 + 1] * v[1] + c.mv[i * 4 + 2] * v[2]); d = norm(d);
  let lo = 0, hh = -d[1];
  if (hh < 0) { const r = [-0.737 * d[0] - 0.675 * d[2], 0.675 * d[0] - 0.737 * d[2]]; d = norm([r[0], -d[1], r[1]]); hh = -d[1]; lo = 1; }
  hh = Math.min(hh, 1);
  const a = off * 2 * Math.PI, p = [(Math.cos(a) * d[0] - Math.sin(a) * d[2]) / (1 + hh), (Math.sin(a) * d[0] + Math.cos(a) * d[2]) / (1 + hh)];
  const s = lo ? 0.62 : 1, q = [(p[0] * s + lo * (0.17 + (place[0] - 0.17) * deep) - place[0]) / place[2] * 0.5, (p[1] * s + lo * (-0.12 + (place[1] + 0.12) * deep) - place[1]) / place[2] * 0.5];
  const t = Math.pow(1 - hh, 3.2), base = [0, 1, 2].map(i => (look.zenith[i] + (look.horizon[i] - look.zenith[i]) * t) * 255), k = gain * (lo ? below : 1);
  const tex = [4 * Math.min(63, Math.max(0, (q[0] + 0.5) * 64 - 0.5)), 4 * Math.min(63, Math.max(0, (q[1] + 0.5) * 64 - 0.5)), 128];
  return { full: Math.hypot(...q) < 0.42 && Math.hypot(...p) < 0.72 && q[0] > -0.47 && q[0] < 0.47, lo, rgb: base.map((b, i) => b + tex[i] * k) };
}
const POS = { type: 'pos' };
function matchRef(r, c, opts) { // 圓內（不淡出的部分）每 3 格取一點：R、G 都在 ±3 內的比例
  let n = 0, ok = 0, worst = null; const S = { ...r, W: r.W ?? 120, H: r.H ?? 260 };
  for (let y = 1; y < S.H; y += 3) for (let x = 1; x < S.W; x += 3) {
    const e = refPixel(c, x, y, S.W, S.H, opts); if (!e.full) continue;
    const g = at(S, x, y); n++; if (Math.abs(g[0] - e.rgb[0]) <= 3 && Math.abs(g[1] - e.rgb[1]) <= 3) ok++; else worst ??= { x, y, got: g, want: e.rgb.map(Math.round) };
  }
  return { n, ratio: ok / Math.max(1, n), worst };
}

void test('WebGL2 參考值：洞穴抬頭、往下看（轉 137.5°、縮 0.62、換一區、一半亮）每個像素取到星雲圖的那一點；星雲不飄（雲飄動 #1126），?clouds=old 才隨 PHOTO.drift 慢慢轉', { timeout: 120000 }, async () => {
  const up = cam(30, 45, 1.6), down = cam(30, -45, 1.6), Q = PHOTO.period * 1000 / 4; // sin＝±1 的兩個時刻：off＝±PHOTO.drift
  const steps = [...load(CAVE, up), shot(CAVE, up, T * 2), shot(CAVE, down, T * 2), shot(CAVE, up, T * 2 + Q), shot(CAVE, up, T * 2 + 3 * Q)];
  const RIDING = "const riding = cloudsChoice() === 'new';"; assert.equal(SKY_SRC.split(RIDING).length, 2, '錨點 ' + RIDING);
  for (const [mode, src, drift] of [['雲飄動', SKY_SRC, 0], ['?clouds=old', SKY_SRC.replace(RIDING, 'const riding = false;'), PHOTO.drift]]) {
  const r = await inChrome(skyRun, { src, patterns: { trifid: POS }, steps });
  const S = i => ({ ...r.out.at(i), W: r.W, H: r.H });
  for (const [name, s, c, off] of [['抬頭', S(-4), up, 0], ['往下看', S(-3), down, 0], ['四分之一週期', S(-2), up, drift], ['四分之三週期', S(-1), up, -drift]]) {
    const m = matchRef(s, c, { off }); assert.ok(m.n > 200 && m.ratio > 0.9, `${mode} ${name}：${(m.ratio * 100).toFixed(1)}% 對上參考值（${m.n} 點）${JSON.stringify(m.worst)}`);
  }
  let moved = 0, ring = 0; for (let y = 1; y < r.H; y += 3) for (let x = 1; x < r.W; x += 3) { const e = refPixel(up, x, y, r.W, r.H); if (!e.full) continue; ring++; const a = at(S(-2), x, y), b = at(S(-1), x, y); if (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) >= 3) moved++; }
  if (drift) assert.ok(moved / ring > 0.3, `${mode}：兩個時刻星雲有轉（${moved}/${ring}）`); else assert.equal(moved, 0, `${mode}：兩個時刻星雲一樣（${moved}/${ring}）`);
  }
});

async function deepRules(src) {
  const lion = { ...CAVE, nebula: 'lion' }, up = cam(0, 37, 1.6), down = cam(30, -60, 1.6), steep = cam(30, -89.5, 1.6); // 抬頭看的用 lion：圖中央不在天頂（其餘的都在，抬頭也跟著移也看不出來）
  const steps = [...load(lion, up), shot(lion, up, T * 2), { ...shot(lion, up, T * 2), deep: 1 }, ...load(CAVE, down, T * 2 + 1), ...[[down, 0.5], [down, 1], [steep, 1]].map(([c, deep]) => ({ ...shot(CAVE, c, T * 4), deep }))];
  const r = await inChrome(skyRun, { src, patterns: { trifid: POS, lion: POS }, steps }), S = i => ({ ...r.out.at(i), W: r.W, H: r.H });
  let diff = 0; S(PHOTO.strips + 1).px.forEach((v, i) => { if (v !== S(PHOTO.strips + 2).px[i]) diff++; }); assert.equal(diff, 0, '抬頭看的星雲不動');
  for (const [name, s, c, deep] of [['飛到一半', S(-3), down, 0.5], ['飛到頂', S(-2), down, 1], ['正上方往下看', S(-1), steep, 1]]) { const m = matchRef(s, c, { deep }); assert.ok(m.n > 200 && m.ratio > 0.9, `${name}：${(m.ratio * 100).toFixed(1)}% 對上參考值（${m.n} 點）${JSON.stringify(m.worst)}`); }
  const mid = at(S(-1), 60, 130); assert.ok(Math.abs(mid[0] - mid[1]) < 60 && mid[0] > 20, `正下方是星雲圖的中央 ${mid}`);
}
void test('camera-polish 6 洞穴俯瞰的星雲：真的 WebGL2——飛得越高，圖中央越往正下方移、亮度補到和天空一樣；抬頭看的不動（附變異）', { timeout: 240000 }, async () => {
  await deepRules(SKY_SRC); const alive = [];
  for (const [name, from, to] of [['圖不移到正下方', 'gl.uniform1f(uniforms.uDeep, deep);', ''], ['亮度不補', 'NEBULA_BELOW + (1 - NEBULA_BELOW) * deep', 'NEBULA_BELOW'], ['抬頭也跟著移', 'lo * mix(vec2(0.17, -0.12), neb.yz, uDeep)', 'mix(lo * vec2(0.17, -0.12), neb.yz, uDeep)']]) { assert.equal(SKY_SRC.split(from).length, 2, `變異錨點：${name}`); try { await deepRules(SKY_SRC.replace(from, to)); alive.push(name); } catch (e) { if (!(e instanceof assert.AssertionError)) throw e; } }
  assert.deepEqual(alive, [], '變異全被抓到');
});

void test('WebGL2 兩槽與夜深：夜景照片→星雲交叉淡入時 B 槽用星雲自己的亮度與鋪法；星雲外圍是深空底色；天亮後 night<0.4 星雲是 0 不是負的；cave 只認 true', { timeout: 120000 }, async () => {
  const look = { sun: [0.55, 0.42, 0.62], zenith: [0.1, 0.1, 0.1], horizon: [0.2, 0.25, 0.35], cover: 0, night: 1, sunVisible: 0, cloud: 1, glow: [0, 0, 0], nebula: null };
  const neb = { ...look, nebula: 'trifid' }, up = cam(0, 60), low = cam(0, 3), from = T + 8; // load(neb, up, T) 最後一條在 T＋8：淡入從那一刻起算
  const steps = [...load(look, up, T - 20000), { look, tick: T - 1, ...up }, ...load(neb, up, T), shot(neb, up, from + PHOTO.fade * 500), shot(neb, low, from + PHOTO.fade * 500), shot(neb, low, T * 3), shot({ ...neb, night: 0.2 }, up, T * 3)];
  const r = await inChrome(skyRun, { src: SKY_SRC, patterns: { night: { type: 'solid', rgb: [0, 0, 0] }, trifid: GRAY }, steps });
  const g = i => block({ ...r.out.at(i), W: r.W, H: r.H }, 60, 130)[1], baseG = (hh, l = look) => (l.zenith[1] + (l.horizon[1] - l.zenith[1]) * Math.pow(1 - hh, 3.2)) * 255;
  const hUp = Math.sin(60 * Math.PI / 180), hLow = Math.sin(3 * Math.PI / 180), ss = (e0, e1, x) => (t => t * t * (3 - 2 * t))(Math.min(1, Math.max(0, (x - e0) / (e1 - e0)))), pLow = Math.cos(3 * Math.PI / 180) / (1 + hLow), edgeLow = ss(0.5, 0.42, pLow / NEBULAE.trifid.place[2] * 0.5) * ss(1, 0.72, pLow); // 近地平線：圓已淡出（只剩底色）
  const want = [0.5 * (baseG(hUp) + 200 * NEBULAE.trifid.gain), 0.5 * (baseG(hLow) + 200 * NEBULAE.trifid.gain * edgeLow), baseG(hLow) + 200 * NEBULAE.trifid.gain * edgeLow, baseG(hUp)];
  const got = [g(-4), g(-3), g(-2), g(-1)];
  got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 6, `第 ${i} 張：G ${v}，預期約 ${want[i].toFixed(1)}（淡入一半抬頭／淡入一半近地平線／淡完近地平線／天亮 night 0.2）${got}`));
  const day = { ...DAY }, lookDown = cam(0, -60);
  const c1 = await inChrome(skyRun, { src: SKY_SRC, patterns: { clear: SKYBLUE, trifid: GRAY }, steps: [...load(day, up), shot({ ...CAVE, cave: 1 }, up, T + 1), shot({ ...CAVE, cave: 1 }, lookDown, T + 2)] });
  assert.ok(blue({ ...c1.out.at(-2), W: c1.W, H: c1.H }) > 20000, 'cave: 1 不是洞穴：照片照畫');
  const hz = block({ ...c1.out.at(-1), W: c1.W, H: c1.H }, 60, 130); assert.ok(Math.abs(hz[1] - 0.6 * 0.3 * 255) < 6, `cave: 1 往下看是霧不是星雲 ${hz}`);
});

// ---- FPS-4 c（12/23 天空不白算）：權重 0 的照片不讀、照片蓋滿時漸層不算；畫面和「全部都算」逐點相同。ALL：把三個判斷拿掉＝以前的算法 ----
const LF = SKY_SRC.replaceAll('\r\n', '\n'), swapped = pairs => pairs.reduce((t, [a, b]) => { assert.equal(t.split(a).length, 2, '錨點 ' + a); return t.replace(a, () => b); }, LF);
const BASE_IF = "'  if (left > 0.0 || uNebA.x + uNebB.x > 0.5) {'", A_IF = "'  if (uMix.x > 0.0) c += (uRiseA.w", B_IF = "'  if (uMix.y > 0.0) c += (uRiseB.w", LEAN = [', thin = parts[1][1] === 0 && !relaying,', ', thin = false,']; // LEAN：只有一張照片時用沒有第二張那段的精簡程式；要讓第二張照樣讀，得連它一起關
const ALL = swapped([[BASE_IF, "'  {'"], [A_IF, "'  c += (uRiseA.w"], [B_IF, "'  c += (uRiseB.w"], LEAN]);
void test('WebGL2 天空不白算：白天、黃昏、夜、陰天、洞穴、第一張淡入、換照片途中，每一點都和全部都算一樣', { timeout: 180000 }, async () => {
  const up = cam(20, 35), level = cam(30, 0), sunny = cam(41, 25), down = cam(0, -60), pos = { type: 'pos' }, solid = (...rgb) => ({ type: 'solid', rgb });
  const DUSK = { ...DAY, glow: [0.8, 0.35, 0.1], night: 0.3, zenith: [0.2, 0.2, 0.5], horizon: [0.9, 0.5, 0.3] }, NIGHT = { ...DAY, night: 1, sunVisible: 0, zenith: [0.02, 0.03, 0.1], horizon: [0.06, 0.08, 0.2], sun: [-0.5, 0.5, -0.6] }, GREY = { ...DAY, cover: 0.9 };
  const steps = [shot(DAY, up, T - 9000), ...load(DAY, up), shot(DAY, up, T - 6500), shot(DAY, up), shot(DAY, level), shot(DAY, sunny), ...load(DUSK, up, T + 1), shot(DUSK, up, T + 2000), shot(DUSK, level, T + 9000), ...load(NIGHT, up, T + 10000), shot(NIGHT, up, T + 12000), shot(NIGHT, up, T + 30000), shot(NIGHT, sunny, T + 30001),
    ...load(GREY, up, T + 31000), shot(GREY, up, T + 50000), ...load(CAVE, up, T + 51000), shot(CAVE, up, T + 53000), shot(CAVE, up, T + 90000), shot(CAVE, down, T + 90001), shot(CAVE, level, T + 90002)];
  const patterns = { clear: pos, cloudy: pos, overcast: solid(120, 125, 130), dusk: solid(200, 90, 40), night: pos, trifid: pos }, now = await inChrome(skyRun, { src: LF, patterns, steps }), all = await inChrome(skyRun, { src: ALL, patterns, steps });
  const shots = steps.map((s, i) => i).filter(i => steps[i].read);
  for (const i of shots) { let worst = 0; now.out[i].px.forEach((v, k) => { worst = Math.max(worst, Math.abs(v - all.out[i].px[k])); }); assert.equal(worst, 0, '第 ' + i + ' 步差 ' + worst); }
  const kinds = new Set(shots.map(i => now.out[i].px.join())).size; assert.ok(shots.length === 15 && kinds > 12, '（對照：這 ' + shots.length + ' 張本來就各不相同，' + kinds + ' 種）');
});
void test('WebGL2 天空不白算：平常只有一張照片時，第二張的位置不讀、漸層不算（以前兩樣都算了再乘 0）；星雲疊在漸層上，漸層照算', { timeout: 180000 }, async () => {
  const up = cam(20, 35), dirty = { ...DAY, zenith: [NaN, NaN, NaN] }, steps = [...load(DAY, up), shot(DAY, up, T + 1000), { ...shot(DAY, up, T + 1001), poison: true }, shot(dirty, up, T + 1002)], patterns = { clear: GRAY, trifid: GRAY }, lit = r => r.out.slice(-3).map(o => block({ ...o, W: r.W, H: r.H }, 60, 130)[1]);
  const now = lit(await inChrome(skyRun, { src: LF, patterns, steps })); assert.ok(now.every(v => v > 190), String(now));
  for (const [name, pairs, k] of [['第二張照樣讀', [[B_IF, "'  c += (uRiseB.w"], LEAN], 1], ['漸層照樣算', [[BASE_IF, "'  {'"]], 2]]) { const v = lit(await inChrome(skyRun, { src: swapped(pairs), patterns, steps })); assert.ok(v[0] > 190 && v[k] < 10, '改壞要看得出來：' + name + ' ' + v); }
  const cave = [...load(CAVE, up), shot(CAVE, up, T + 9000)], a = await inChrome(skyRun, { src: LF, patterns, steps: cave }), b = await inChrome(skyRun, { src: swapped([[BASE_IF, "'  if (left > 0.0) {'"]]), patterns, steps: cave }); assert.notDeepEqual(a.out.at(-1).px, b.out.at(-1).px, '改壞要看得出來：星雲底下的漸層沒了');
});
