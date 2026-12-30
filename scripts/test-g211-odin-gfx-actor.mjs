// G8L-211 人物融進場景（ops/ro-stack/dashboard/odin-gfx-actor.mjs、odin-gfx-glsl.mjs SPRITE_ACTOR）：染色、腳底接地、亮邊認最強的光、受擊亮一下。
// 期望的出處：工作單 g211-actor-look（色相克制、斷界照原樣、收掉人形影要留圓影、亮邊不跳、光敏）。著色器那半用真 WebGL2 跑頂點著色器、把算出來的值收回來比。
import assert from 'node:assert/strict';
import test from 'node:test';
import { ACTOR, actorTone, createActorLook, flareColor, packTone } from '../ops/ro-stack/dashboard/odin-gfx-actor.mjs';
import { injectModels, injectModelsVs, injectSpriteBatch } from '../ops/ro-stack/dashboard/odin-gfx-glsl.mjs';
import { injectCoat } from '../ops/ro-stack/dashboard/odin-gfx-bodysnow.mjs';
import { injectCling } from '../ops/ro-stack/dashboard/odin-gfx-snowfield.mjs';
import { injectBoats } from '../ops/ro-stack/dashboard/odin-sea-glsl.mjs';
import { underseaShaders } from '../ops/ro-stack/dashboard/odin-undersea-glsl.mjs';
import { injectWade } from '../ops/ro-stack/dashboard/odin-wade.mjs';
import modelsFs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/Shaders/GLSL/Models.fs.raw.js';
import occluder from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/Shaders/GLSL/OccluderFade.glsl.raw.js';
import modelsVs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/Shaders/GLSL/Models.vs.raw.js';
import spriteFs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/SpriteBatch.fs.raw.js';
import spriteVs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/SpriteBatch.vs.raw.js';
import { rig } from './lib/odin-gfx-test-rig.mjs';

const NOON = { sun: [1, 1, 1], sky: [1, 1, 1] }, NIGHT = { sun: [0.46, 0.52, 0.7], sky: [0.6, 0.68, 0.86] }, FIRE = [1, 0.54, 0.2], LUM = [0.2126, 0.7152, 0.0722], lum = c => c.reduce((s, v, i) => s + v * LUM[i], 0);
const tone = o => actorTone([0, 0], { sunW: 0.6, skyW: 0.4, shade: 0, leafy: 1, tod: NOON, lamp: [0, 0, 0], base: 0.8, ...o });

void test('染色：正午曬太陽＝原樣；燈火旁偏暖、樹蔭偏綠、屋影與夜裡偏藍；再強的光也不超過上限', () => {
  assert.deepEqual(tone({}), [0, 0], '正午：已校準的畫面不動');
  const fire = tone({ lamp: FIRE }), leaf = tone({ shade: 1 }), house = tone({ shade: 1, leafy: 0 }), night = tone({ tod: NIGHT });
  assert.ok(fire[0] > 0.03 && fire[1] < -0.03, `暖：紅多藍少 ${fire}`);
  assert.ok(leaf[0] < -0.03 && leaf[1] < -0.03, `綠：紅藍都少 ${leaf}`);
  assert.ok(house[1] > 0.02 && house[0] < 0 && night[1] > 0.02 && night[0] < 0, `藍 ${house}｜${night}`);
  assert.ok(tone({ lamp: FIRE.map(c => c / 10) })[0] < fire[0], '離燈遠就淡'); const skirt = [1, 1 - (0.2126 * fire[0] + 0.0722 * fire[1]) / 0.7152, 1].map((c, i) => c + [fire[0], 0, fire[1]][i]); assert.ok(Math.min(...skirt) / Math.max(...skirt) > 0.85, `燈旁的白布還是白的 ${String(skirt)}`);
  for (const lamp of [FIRE.map(c => c * 50), [0, 0, 90], [90, 0, 0]]) for (const v of tone({ lamp, tod: NIGHT, shade: 1 })) assert.ok(Math.abs(v) <= ACTOR.most && ACTOR.most <= 0.07, '色相上限');
});

void test('一格數字：沒解的著色器讀到的還是原本的亮度（差不到 1/128），單精度存得下', () => {
  for (const f of [0.6, 0.77, 1, 1.35, 1.75]) for (const r of [-0.17, 0, 0.11, 0.17]) for (const b of [-0.17, 0, 0.17]) {
    const v = packTone(f, r, b); assert.ok(Math.abs(v - f) < 1 / 128, `${v} vs ${f}`); assert.equal(Math.fround(v), v, 'float32 不掉位元');
  }
  assert.equal(packTone(1, 0, 0), 1, '特效寫死的 1＝沒有顏色');
});

void test('接線：標準畫質寫進那一格的是帶色相的數字；開關關掉或斷界淡完＝照原樣；著色器沒換成就不塞', () => {
  const balance = { level: 0, shows: [], pinned: false }, set = on => { balance.shows = on ? ['strike'] : []; };
  const last = (r, n) => r.u4f.filter(([k]) => k === n).at(-1)[1], hero = { objecttype: 0, action: 0, ACTION: { IDLE: 0, DIE: 8, SIT: 2 }, position: [10, 20, 0], direction: 4 }, io = { hero: () => hero, balance };
  const r = rig({ io }); r.Ground.init(r.gl, {}); r.gfx.forceTime(Date.parse('2026-12-09T20:00:00+08:00')); r.gfx.forceWeather('clear'); r.frame(); r.frame();
  const lit = r.Ground.getShadowFactor(10, 20), low = v => v * 256 - Math.floor(v * 256);
  assert.ok(low(lit) > 0, '夜裡自己的火把旁：有色相'); assert.equal(last(r, 'uG211Look')[0], 1);
  set(true); for (let i = 0; i < 5; i++) r.frame(); const mid = last(r, 'uG211Look')[0]; assert.ok(mid > 0 && mid < 1, `慢慢淡 ${mid}`);
  for (let i = 0; i < 20; i++) r.frame(); assert.equal(last(r, 'uG211Look')[0], 0); assert.equal(last(r, 'uG211Look')[2], 0);
  set(false); for (let i = 0; i < 25; i++) r.frame(); assert.equal(last(r, 'uG211Look')[0], 1, '演完回來');
  r.gfx.actor.tone = 0; r.gfx.forceTime(Date.parse('2026-12-09T13:00:00+08:00')); r.advance(1100); r.frame(); assert.equal(r.Ground.getShadowFactor(10, 20), 0.77, '關＝原廠的數字'); assert.equal(last(r, 'uG211Look')[0], 0);
  const bad = rig({ compileFails: true, io }); bad.Ground.init(bad.gl, {}); bad.gfx.forceTime(Date.parse('2026-12-09T13:00:00+08:00')); bad.gfx.forceWeather('clear'); bad.frame(); bad.frame(); assert.equal(bad.Ground.getShadowFactor(10, 20), 0.77);
});

void test('送燈：技能的光只給亮邊，地面與人形影還是原來那幾盞；沒燈的格子一次都不送，熄掉那格說一次', () => {
  let left = 1, prog = null, sent = []; const hero = { objecttype: 0, action: 0, ACTION: { IDLE: 0, DIE: 8, SIT: 2 }, position: [10, 20, 0], direction: 4 }, r = rig({ io: { hero: () => hero, amount: k => (k === 'lamps' ? left : 1) } });
  r.gl.useProgram = p => { prog = p; }; r.gl.uniform1i = (l, n) => { if (l?.n === 'uG211Ln') sent.push([prog, n]); }; r.gl.uniform4fv = (l, v) => { if (l?.n === 'uG211Lp') sent.push([prog, [...v]]); };
  const { ground, sprite } = r.programs, frame = () => { sent = []; r.frame(); const all = sent; return p => all.filter(([q]) => q === p).map(([, v]) => v); }, at = (h, day) => { r.gfx.forceTime(Date.parse(`2026-12-09T${h}:00:00+08:00`)); r.gfx.forceWeather('clear'); r.advance(day); r.frame(); };
  r.Ground.init(r.gl, {}); at(20, 1100); let on = frame(); assert.deepEqual([on(ground)[1], on(sprite)[1]], [1, 1]); assert.deepEqual(on(sprite)[0], on(ground)[0], '沒放技能＝同一份');
  r.EffectManager.add(null, { effect: { file: 'firehit1' }, Inst: { position: [30, 40, 0], startTick: 0, endTick: 0 } }); r.advance(200); on = frame(); assert.deepEqual([on(ground)[1], on(sprite)[1]], [1, 2]); assert.deepEqual(on(sprite)[0].slice(0, 3), [30.5, -ACTOR.flare.height, 40.5].map(Math.fround)); assert.equal(on(ground)[0][0] === 30.5, false);
  sent = []; r.gl.useProgram(ground); r.gfx.shadowLight.uniforms(ground); assert.deepEqual(sent.map(([, v]) => v), on(ground), '人形影在精靈之後才送：沒被技能的光蓋掉');
  r.advance(1000); assert.equal(frame()(sprite)[1], 1, '技能放完'); left = 0; assert.equal(frame()(sprite)[1], 0, '熄掉說一次'); assert.deepEqual(frame()(sprite), [], '之後不再送');
});

void test('受擊亮只在平常打怪：怪群、斷界、平衡器 1 級以上那格挨打都不亮（用平衡器現成的判斷）；一鍵實測鎖住全開時照亮；開關不影響送給顯示卡的呼叫', () => {
  const balance = { level: 0, shows: [], pinned: false }, mob = { objecttype: 5, action: 0, ACTION: { IDLE: 0, DIE: 8, SIT: 2 }, position: [12, 20, 0], direction: 4 }, Damage = { TYPE: { HEAL: 1, MISS: 2, SP: 64 }, add() {} };
  const r = rig({ io: { balance, Damage, hero: () => ({ ...mob, objecttype: 0 }) } }); r.Ground.init(r.gl, {}); r.gfx.forceTime(Date.parse('2026-12-09T13:00:00+08:00')); r.gfx.forceWeather('clear'); r.frame(); r.gfx.actor.tone = 0;
  const lit = set => { Object.assign(balance, { level: 0, shows: [], pinned: false }, set); r.advance(1000); r.frame(); Damage.add(50, mob, 0, null, 4); r.frame(); return r.Ground.getShadowFactor(12, 20) > 0.78; };
  assert.equal(lit({}), true); assert.equal(lit({ shows: ['storm', 'load'] }), true);
  for (const set of [{ shows: ['crowd'] }, { shows: ['strike'] }, { level: 1 }, { level: 4 }]) assert.equal(lit(set), false, JSON.stringify(set));
  assert.equal(lit({ level: 3, pinned: true }), true);
  const sent = flash => { r.gfx.actor.flash = flash; lit({}); const n = r.calls.length + r.u1f.length + r.u3f.length + r.u4f.length; r.frame(); return r.calls.length + r.u1f.length + r.u3f.length + r.u4f.length - n; }; assert.equal(sent(1), sent(0));
});

void test('腳底接地：人形影在＝不畫圓影；收掉幾成圓影就補幾成；關掉這項＝以前那樣（什麼都沒有）；省電、關照樣有圓影', () => {
  let left = 1, setting = 'std'; const r = rig({ io: { amount: k => (k === 'shadow' ? left : 1), enabled: () => setting } }), feet = () => { r.frame(); return [r.Entity.prototype.hideShadow, r.u4f.filter(([k]) => k === 'uG211Look').at(-1)[1][1]]; };
  r.gfx.shadowLight.take(true);
  assert.deepEqual(feet(), [true, 0]); left = 0.25; assert.deepEqual(feet(), [false, 0.75]); left = 0; assert.deepEqual(feet(), [false, 1]);
  r.gfx.actor.feet = 0; assert.deepEqual(feet(), [true, 0]); r.gfx.actor.feet = 1;
  for (setting of ['save', 'off']) assert.deepEqual(feet(), [false, 1], setting);
});

void test('技能的光：照特效檔名認顏色、認不出來的不發光；同一處連續打中只延長、不多一盞、不閃；最多 3 盞；淡入淡出', () => {
  assert.ok(flareColor('firehit%d')[0] > flareColor('firehit%d')[2]); assert.ok(flareColor('stormgust')[2] > flareColor('stormgust')[0]); assert.ok(flareColor('lord'));
  for (const n of [undefined, 'smoke', 'hyper_novice/hn_x/slice', 'lordkaho']) if (n !== 'lordkaho') assert.equal(flareColor(n), null, String(n));
  let t = 1000; const a = createActorLook({ now: () => t }), cast = (file, x = 5, more = {}) => a.effect({ effect: { file }, Inst: { position: [x, 5, 0], startTick: 0, endTick: 0, ...more } });
  cast('firehit1'); assert.equal(a.lights([]).length, 1); assert.equal(a.lights([])[0][4], 0, '從 0 亮起來'); t += 60; const half = a.lights([])[0][4]; t += 60; const full = a.lights([])[0][4]; assert.ok(half > 0 && half < full);
  for (let i = 0; i < 10; i++) { t += 200; cast('firehit2', 5.5); assert.equal(a.lights([]).length, 1); assert.equal(a.lights([])[0][4], full, '連打：一直亮著，不閃'); }
  for (let i = 0; i < 6; i++) cast('stormgust', 20 + i * 10); assert.equal(a.lights([]).length, 3);
  t += 650; const fade = a.lights([])[0][4]; assert.ok(fade > 0 && fade < full, `淡出 ${fade}`); t += 5000; assert.deepEqual(a.lights([]), []);
  cast('firewall', 5, { persistent: true }); assert.deepEqual(a.lights([]), [], '一直在的（地上的火、光環）不算');
  const lamp = [0, 0, 0, 8, 1, 1, 1]; assert.deepEqual(a.lights([lamp]), [lamp]); a.on.rim = 0; assert.deepEqual(a.lights([lamp]), [], '關＝只看太陽月亮');
});

void test('受擊亮一下：約 80 毫秒、不到全白；同一隻每秒最多 3 次；30 隻一起挨打只亮 3 隻、整個畫面每秒最多 3 批；補血、打空、玩家不亮', () => {
  let t = 0; const seen = [], Damage = { TYPE: { HEAL: 1, MISS: 2, DAMAGE: 4, SP: 64 }, add: (...a) => { seen.push(a); return 'kept'; } }, a = createActorLook({ Damage, now: () => t }), mobs = Array.from({ length: 30 }, (_, i) => ({ objecttype: 5, position: [i, 7, 0] }));
  a.step(0, false, true); const wrapped = Damage.add; a.step(0, false, true); assert.equal(Damage.add, wrapped, '只包一次'); const bright = m => a.shade(1, [], m.position[0], 0, m.position[1], false), hit = (m, d = 9, k = 4) => Damage.add(d, m, t, null, k);
  a.on.flash = 0; a.tick(0); hit(mobs[0]); assert.equal(bright(mobs[0]), 1, '關著不亮'); a.on.flash = 1; assert.equal(bright(mobs[0]), 1, '關著時挨的打不記');
  t = 1000; a.tick(t); assert.equal(hit(mobs[0]), 'kept'); assert.ok(bright(mobs[0]) > 1.2 && bright(mobs[0]) <= 1.3); t += 81; assert.equal(bright(mobs[0]), 1); assert.equal(seen.length, 2, '原廠照呼叫一次');
  t = 5000; a.tick(t); hit(mobs[1], 9, 1); hit(mobs[2], 0, 4); hit({ objecttype: 0, position: [3, 7, 0] }); assert.ok(mobs.every(m => bright(m) === 1));
  t = 7000; a.tick(t); a.step(0, false, true); hit(mobs[4]); assert.ok(bright(mobs[4]) > 1); a.step(0, true, false); assert.equal(bright(mobs[4]), 1, '怪群、斷界、收到 1 級以上：正在亮的也停'); t += 500; a.tick(t); hit(mobs[5]); a.step(0, false, true); assert.equal(bright(mobs[5]), 1, '那段時間挨的打不補亮'); t += 500;
  t = 8000; a.tick(t); for (let i = 0; i < 5; i++) hit(mobs[6]); hit(mobs[7]); assert.ok(bright(mobs[7]) > 1, '同一隻一次挨好幾下只佔一個名額');
  for (const pick of [() => mobs, k => [mobs[k % 30]], k => (k % 10 ? [] : [mobs[k / 10 % 30]])]) { // 一起挨打；輪流挨打（每 10 毫秒、每 0.1 秒一隻）
  const starts = new Map(), batches = []; let was = new Set();
  for (let k = 0; k < 500; k++) { t += 10; a.tick(t); for (const m of pick(k)) hit(m); const now = new Set(mobs.filter(m => bright(m) > 1)); assert.ok(now.size <= ACTOR.flash.most); const fresh = [...now].filter(m => !was.has(m)); if (fresh.length && !(t - batches.at(-1) <= 30)) batches.push(t); /* 30 毫秒內一起亮的算同一批 */ for (const m of fresh) starts.set(m, [...(starts.get(m) ?? []), t]); was = now; }
  const perSecond = list => Math.max(...list.map(s => list.filter(x => x >= s && x < s + 1000).length));
  assert.ok(batches.length > 5 && perSecond(batches) <= 3, `整個畫面每秒 ${perSecond(batches)} 批`); for (const list of starts.values()) assert.ok(perSecond(list) <= 3);
  }
});

// 真 WebGL2：換過的頂點著色器跑一個點，把傳給片段著色器的值收回來（transform feedback）
async function runVs(cases) {
  const { chromium } = await import('playwright'), { vs, fs } = injectSpriteBatch(spriteVs, spriteFs), browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage();
    return await page.evaluate(({ vs, fs, cases }) => {
      const gl = document.createElement('canvas').getContext('webgl2'), sh = (k, s) => { const x = gl.createShader(k); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
      const p = gl.createProgram(), out = ['vShadow', 'vG211Rim', 'vG211RimColor', 'vColor', 'gl_Position']; gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
      gl.transformFeedbackVaryings(p, out, gl.INTERLEAVED_ATTRIBS); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); gl.useProgram(p);
      const U = n => gl.getUniformLocation(p, n), buf = gl.createBuffer(); gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, buf); gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER, 18 * 4, gl.STREAM_READ); gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, buf); gl.enable(gl.RASTERIZER_DISCARD);
      ['uDiffuse', 'uPalette', 'uIndexAtlas', 'uRGBAAtlas', 'uPaletteAtlas'].forEach((n, i) => gl.uniform1i(U(n), i)); // 不同種的取樣器不能擠在同一個單元
      return cases.map(c => {
        const set = (n, ...v) => { const at = gl.getAttribLocation(p, n); if (at >= 0) gl[`vertexAttrib${v.length}f`](at, ...v); };
        set('aPosition', ...(c.corner ?? [0, 0])); set('aTextureCoord', 0, 0); set('aPositionZIndex', 10, 20, 0, c.z ?? 150); set('aOffsetSize', 0, -0.5, 1, 1); set('aColor', 1, 1, 1, 1); set('aUV', 0, 0, 1, 1); set('aAngleDepthShadowCap', 0, 0, c.shadow ?? 1, 0); set('aSource', 0, 0, -1);
        gl.uniformMatrix4fv(U('uModelViewMat'), false, c.mv); gl.uniformMatrix4fv(U('uViewModelMat'), false, c.inv); gl.uniformMatrix4fv(U('uProjectionMat'), false, c.pr); gl.uniform1f(U('uCameraZoom'), 60); gl.uniform1i(U('uDisableDepthCorrection'), 1);
        gl.uniform4f(U('uG211Look'), ...c.look); gl.uniform4f(U('uG211Rim'), ...(c.rim ?? [1, 0, 0.7, 0.14])); gl.uniform3f(U('uG211RimColor'), 1, 0.86, 0.62); gl.uniform4f(U('uG211RimLamp'), 0.7, 0.14, 1, 0);
        const l = c.lights ?? []; gl.uniform1i(U('uG211Ln'), l.length); if (l.length) { gl.uniform4fv(U('uG211Lp'), l.flatMap(x => x.slice(0, 4))); gl.uniform4fv(U('uG211Lc'), l.flatMap(x => [...x.slice(4), 0])); }
        gl.beginTransformFeedback(gl.POINTS); gl.drawArrays(gl.POINTS, 0, 1); gl.endTransformFeedback(); const o = new Float32Array(18); gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER, 0, o); if (gl.getError()) throw new Error('GL'); const v = [...o];
        return { rgb: v.slice(0, 3), rim: v.slice(3, 7), color: v.slice(7, 10), alpha: v[13], pos: v.slice(14) };
      });
    }, { vs, fs, cases });
  } finally { await browser.close(); }
}
// 平視往北、把世界（y 往上是負）轉正的鏡頭：畫面右＝東、上＝高；pitch 俯角（度）
const camera = (pitch = 50) => { const c = Math.cos(pitch * Math.PI / 180), s = Math.sin(pitch * Math.PI / 180), d = 60, eye = [10.5, 0, 20.5];
  const R = [[1, 0, 0], [0, -c, s], [0, -s, -c]], T = R.map((r, i) => -r.reduce((a, v, k) => a + v * eye[k], 0) - (i === 2 ? d : 0)), mv = [0, 1, 2].flatMap(k => [R[0][k], R[1][k], R[2][k], 0]).concat([...T, 1]);
  const inv = [0, 1, 2].flatMap(k => [...R[k], 0]).concat([0, 1, 2].map(k => -R.reduce((a, r, i) => a + r[k] * T[i], 0)), 1), n = 1, f = 1000, g = 3; return { mv, inv, pr: [g, 0, 0, 0, 0, g, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, 2 * f * n / (n - f), 0] }; };

void test('真著色器：色相解得回來、亮度不變；沒有燈＝逐數字是太陽那一組；燈靠近時亮邊連續轉過去並帶燈的顏色；圓影平放在地上、不被切', { timeout: 120000 }, async () => {
  const cam = camera(), on = [1, 1, 1, 0.36], packs = [[0.77, 0.17, -0.17], [1.2, -0.1, 0.05], [0.6, 0, 0]], WARM = [2, 1.2, 0.5], lampAt = (x, k = 1) => [10.5 + x, -1, 20.5, 6, ...WARM.map(c => c * k)], walk = Array.from({ length: 61 }, (_, i) => lampAt(-6.2 + i * 0.1));
  const out = await runVs([...packs.map(q => ({ ...cam, look: on, shadow: packTone(...q) })), { ...cam, look: [0, 1, 1, 0.36], shadow: 0.7731 }, { ...cam, look: on }, ...walk.map(l => ({ ...cam, look: on, lights: [l] })), { ...cam, look: [1, 1, 0, 0.36], lights: [lampAt(-1)] }]);
  packs.forEach(([f, r, b], i) => { const c = out[i].rgb; assert.ok(Math.abs(lum(c) - f) < 0.004, `亮度 ${lum(c)} vs ${f}`); assert.ok(Math.abs(c[0] / f - 1 - r) < 0.006 && Math.abs(c[2] / f - 1 - b) < 0.006, `色相 ${c}`); });
  for (const v of out[3].rgb) assert.equal(v, Math.fround(0.7731), '關＝原廠那一個亮度');
  const plain = { rim: [1, 0, 0.7, 0.14].map(Math.fround), color: [1, 0.86, 0.62].map(Math.fround) }; assert.deepEqual(out[4].rim, plain.rim); assert.deepEqual(out[4].color, plain.color);
  const path = out.slice(5, 5 + walk.length), end = path.at(-1); assert.ok(path[0].rim[0] === 1, '光圈外＝太陽'); assert.ok(end.rim[0] < -0.9 && end.color[2] < 0.4, `燈在左邊：亮邊轉到左邊、變暖 ${end.rim}｜${end.color}`);
  for (let i = 1; i < path.length; i++) { const v = p => [p.rim[0] * p.rim[2], p.rim[1] * p.rim[2]], d = Math.hypot(v(path[i])[0] - v(path[i - 1])[0], v(path[i])[1] - v(path[i - 1])[1]); assert.ok(d < 0.2, `走一步（0.1 格）亮邊只動一點 ${i}: ${d}`); }
  assert.deepEqual(out.at(-1).rim, plain.rim, '斷界淡完＝太陽那一組');
  // 圓影：四個角都在地面那一片上、而且比地面離鏡頭近一點；濃度照給的
  const discs = [50, 25].flatMap(p => [[-0.5, -0.5], [0.5, 0.5]].map(corner => ({ ...camera(p), look: [1, 0.6, 1, 0.36], z: -1, corner }))), laid = await runVs([...discs, { ...cam, look: [1, 0, 1, 0.36], z: -1, corner: [-0.5, -0.5] }]);
  discs.forEach((d, i) => { const g = [10.5 + d.corner[0], 0, 20.5 + d.corner[1] * 1.3, 1], mul = (m, v) => [0, 1, 2, 3].map(r => v.reduce((a, x, k) => a + m[k * 4 + r] * x, 0)), w = mul(d.pr, mul(d.mv, g)), q = laid[i].pos; assert.ok(Math.abs(q[0] / q[3] - w[0] / w[3]) < 1e-3 && Math.abs(q[1] / q[3] - w[1] / w[3]) < 1e-3, `貼在地上 ${i}`); assert.ok(q[2] / q[3] < w[2] / w[3], '不被地面切掉'); assert.ok(Math.abs(laid[i].alpha - 0.6) < 1e-6); assert.deepEqual(laid[i].rim, [0, 0, 0, -1], '影子沒有亮邊、要柔邊'); });
  assert.equal(laid.at(-1).alpha, 1); assert.deepEqual(laid.at(-1).rim, [0, 0, 0, 0], '關＝原廠畫法');
});

// 所有天氣同時開：角色（立體光、摸得到、積雪落塵、泡水）和模型（貼雪、船）每一種疊法都要真的編得過。12/30 積雪和泡水撞了同一個名字，整個角色畫不出來
void test('所有天氣同時開也編得過：角色與模型的每一種疊法', { timeout: 120000 }, async () => {
  const list = [], both = [false, true];
  for (const relief of both) for (const touch of both) for (const coat of both) for (const wade of both) { let x = injectSpriteBatch(spriteVs, spriteFs, relief, touch); if (coat) x = injectCoat(x); let p = [x.vs, x.fs]; if (wade) p = injectWade(...p); assert.ok(p, '接點都在'); for (const sea of both) list.push([`角色 立體${+relief} 摸${+touch} 積雪${+coat} 泡水${+wade} 海底${+sea}`, ...(sea ? underseaShaders('sprite', ...p) : p)]); }
  for (const cling of both) for (const boat of both) { let v = injectModelsVs(modelsVs), f = injectModels(modelsFs.replace('// #include OccluderFade.glsl', () => occluder)); /* 同 OccluderFade.injectShader */ if (cling) f = injectCling(f); if (boat) v = injectBoats(v, 0); assert.ok(v && f, '接點都在'); list.push([`模型 貼雪${+cling} 船${+boat}`, v, f]); }
  const { chromium } = await import('playwright'), browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const bad = await (await browser.newPage()).evaluate(list => {
      const gl = document.createElement('canvas').getContext('webgl2'), bad = [];
      for (const [name, vs, fs] of list) { const p = gl.createProgram(), log = []; for (const [k, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const x = gl.createShader(k); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) log.push(gl.getShaderInfoLog(x)); gl.attachShader(p, x); }
        gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) bad.push(`${name}：${log.join() || gl.getProgramInfoLog(p)}`); gl.deleteProgram(p); }
      return bad;
    }, list);
    assert.deepEqual(bad, []);
  } finally { await browser.close(); }
});
