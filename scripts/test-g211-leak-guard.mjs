// G8L-211 leak-guard（使用者 12/17：「特效圖沒有清掉…有沒有辦法擴大去檢查，然後設一個規則，以後不要再讓這種事情再次發生」；COMMON-RULES「資源有建就要有刪」）。
// 規則：會重複發生的動作每做一輪，結束時存活數要回原水位——第 3 輪後仍逐輪增加＝漏（紅，印出建立的檔:行）；短命大量建立的東西另有每輪建立數上限。
// 攔截程式共用 scripts/lib/leak-probe.mjs（g211-mem-growth mem15.mjs 與 effect-free 測試抽出的同一份）。純模擬、不需素材、不連伺服器：
//   A. 原廠模組頁（真 Chromium＋vendor/rbl 原廠類別本身；檔案載入換成一張 2×2 TGA、地圖換成 200×200 平地）
//   B. 真 index.html＋app.js（API 一律 404，串流回一段就斷）
//   A 另含 odin-gfx 光場後製（odin-gfx-test-rig 假 gl）；C. node：天翼傷害數字（odin-tw-damage 假 Legacy）
// 涵蓋自動展開（不手寫清單當唯一來源；新加的自動納入，沒納入也沒寫理由＝紅）：
//   - 特效：原廠特效登記表 EffectTable 每個 id、技能登記表 SkillEffect 每個技能（詠唱／放出／命中…）都經 EffectManager 播一次（正式路徑：init →
//     播完 free → 類別最後一個結束時 constructor.free），一輪最後換圖（MapRenderer.js:276 EntityManager.free、:288 EffectManager.free）。
//   - 類別：Renderer/Effects/ 每個有 prototype.free 的類別都要被上面播到，或在 NOT_PLAYED 寫理由；有 static startOrRestart 的（天氣）每輪換一張圖再開一次。
//   - 後製通道：Renderer/Effects/Shaders/ 每個模組每輪換圖重新登記（PostProcess.clean → register，MapRenderer.js:294、:574-586）。
//   - 頁面：index.html 每個 [data-tab] 分頁開關；service-entry-contract.mjs SERVICE_KINDS 每個服務頁都要有分頁或在 PAGE_NOT_TAB 寫理由。
//   - WebGL 環境被收再換新（G8L-211 resume-freeze，iPhone 切出 App 再切回）：test-g211-odin-resume-freeze.mjs 連續切 10 次，同一套 leak-probe 判定（下面 D 檢查它接著）。
//   - 諸神黃昏斷界（大招）：真頁面連續出招，放在 test-g211-odin-strike-page.mjs，同一套 leak-probe 判定（下面 E 檢查它接著）。
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import test, { after, before } from 'node:test';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { chromium } from 'playwright';
import { describeLeaks, leakProbe, leaks } from './lib/leak-probe.mjs';
import { MUTANTS } from './lib/leak-guard-mutants.mjs';
import { SERVICE_KINDS } from '../ops/ro-stack/dashboard/service-entry-contract.mjs';

const DASH = join(import.meta.dirname, '..', 'ops/ro-stack/dashboard');
const listJs = dir => readdirSync(join(DASH, dir)).filter(f => f.endsWith('.js') && !f.endsWith('.raw.js'));
const FX_FILES = listJs('vendor/rbl/Renderer/Effects'), PASS_FILES = listJs('vendor/rbl/Renderer/Effects/Shaders');
export const ROUNDS = 6;
// 有 prototype.free、但這裡播不到的特效類別：理由
export const NOT_PLAYED = {
  'BezierArcThrow.js': 'StrEffect 子類（雷電球拋物線）：要真的 .str 檔解析才 init；本測試沒有素材，由上線班現場檢查（g211-leak-field-check.mjs）涵蓋',
};
// 沒有自己分頁的服務：理由
export const PAGE_NOT_TAB = {};
// 每輪建立數上限（短命大量建立；第 2 輪起每輪，第 1 輪含開機一次的不算）。基線＝本 PR 實測最大值，超過＝某個動作每次多建東西（#895 每播一次多 2 張畫布那種）。
export const MADE_CAP = {
  effects: { canvas: 160, image: 0, blob: 0, bitmap: 0, audiosrc: 0 }, // EffectTable 1378 個 id（數字與字串）＋SkillEffect 技能各播一次：畫布全是特效實體（5 張／個）；TGA 解碼每檔一次（#895）
  entities: { canvas: 100, tex: 0 }, // 20 隻怪各 5 張（EntityCast／Life／Display／Dialog／Emblem，Entity.js:202-216）
  weather: { canvas: 0, tex: 3, audioctx: 1 }, // 雲霧 3 張（換圖重建）、雨一個 AudioContext（換圖重建）
  glass: { tex: 8, fb: 6 }, // 玻璃擦痕：每輪換圖一次、淡完一次＝目標貼圖 3 張×2 次＋擦痕貼圖 2 張、framebuffer 3×2
};

const MUTANT = process.env.LEAK_GUARD_MUTANT ? MUTANTS[process.env.LEAK_GUARD_MUTANT] : null;
if (process.env.LEAK_GUARD_MUTANT && !MUTANT) throw new Error(`沒有這個變異：${process.env.LEAK_GUARD_MUTANT}`);
const mutated = () => {
  if (!MUTANT) return {};
  const [file, from, to] = MUTANT, source = readFileSync(join(DASH, file), 'utf8');
  if (source.split(from).length !== 2) throw new Error(`變異錨點不是剛好一處：${file} ${from}`);
  return { ['/' + file]: source.replace(from, () => to) };
};

const PAGE = `<!doctype html><meta charset="utf-8"><body><script type="module">
const out = { scen: {}, reached: [], classes: [], errors: {}, renderErrors: {}, ids: 0 };
try {
  const ROUNDS = ${ROUNDS}, FX = ${JSON.stringify(FX_FILES)}, PASSES = ${JSON.stringify(PASS_FILES)}, V = '/vendor/rbl';
  await import('/odin-rbl-stage.mjs'); // 頁面載的舞台模組（import 時裝的外包：odin-rbl-textures 解碼快取等）
  (await import('/odin-rbl-effect-free.mjs')).installEffectFree(); // 舞台 boot 呼叫的同一個
  const [{ default: EffectManager }, { default: Renderer }, { default: Session }, { default: Entity }, { default: EntityManager }, { default: Client },
    { default: EffectTable }, { default: glMatrix }, { default: SpriteRenderer }, { default: MapRenderer }, { default: Damage }, { default: Altitude },
    { default: SkillEffect }, { default: PostProcess }] = await Promise.all([
    V + '/Renderer/EffectManager.js', V + '/Renderer/Renderer.js', V + '/Engine/SessionStorage.js', V + '/Renderer/Entity/Entity.js', V + '/Renderer/EntityManager.js',
    V + '/Core/Client.js', V + '/DB/Effects/EffectTable.js', V + '/Utils/gl-matrix.js', V + '/Renderer/SpriteRenderer.js', V + '/Renderer/MapRenderer.js',
    V + '/Renderer/Effects/Damage.js', V + '/Renderer/Map/Altitude.js', V + '/DB/Skills/SkillEffect.js', V + '/Renderer/Effects/PostProcess.js'].map(u => import(u)));
  // 類別登記：Effects/ 目錄每個模組的 default export
  const reached = new Set(), weather = [];
  for (const f of FX) {
    const C = (await import(V + '/Renderer/Effects/' + f)).default;
    if (typeof C !== 'function') continue;
    if (typeof C.startOrRestart === 'function') { weather.push([f, C]); continue; }
    if (typeof C.prototype?.free !== 'function') continue;
    out.classes.push(f);
    const init = C.prototype.init, render = C.prototype.render;
    if (typeof init === 'function') C.prototype.init = function () { reached.add(f); return init.apply(this, arguments); };
    // 缺素材（精靈檔回失敗）時有的類別 render 會拋錯；接住記下，不讓一個類別擋掉同一幀後面所有類別
    if (typeof render === 'function') C.prototype.render = function () { reached.add(f); try { return render.apply(this, arguments); } catch (e) { out.renderErrors[f] ??= String(e).slice(0, 100); this.needCleanUp = true; } };
  }
  const gl = (await import(V + '/Utils/WebGL.js')).default.getContext(document.createElement('canvas'));
  Renderer.getContext = () => gl; Renderer.gl = gl;
  (await import('/odin-rbl-effect-free.mjs')).keepPrograms(gl); // 舞台 boot 一樣：環境建好就裝
  EffectManager.init(gl); SpriteRenderer.init(gl);
  // 檔案載入：圖檔一律回同一個檔名同一份 TGA（MemoryManager 留著同一個 ArrayBuffer），其他（str／spr／rsm）回失敗
  const tga = () => new Uint8Array([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 2, 0, 32, 8, ...new Array(16).fill(200)]).buffer;
  const files = new Map(), loads = [];
  Client.loadFile = (name, onload, onerror) => loads.push(() => {
    if (/\\.(tga|bmp|jpg|png)$/i.test(String(name))) { if (!files.has(name)) files.set(name, tga()); onload?.(files.get(name)); } else onerror?.();
  });
  const flush = async () => { for (let k = 0; k < 3; k++) { while (loads.length) { try { loads.shift()(); } catch (e) { out.errors['load ' + String(e).slice(0, 80)] = 1; } } await new Promise(r => setTimeout(r, 0)); } };
  const L = window.__leak, gc = async () => { for (let k = 0; k < 3; k++) { window.gc(); await new Promise(r => setTimeout(r, 10)); } };
  // 地圖：200×200 平地（技能地面圈 MagicTarget 等用 Altitude.generatePlane）；主角跨圖是同一個物件，換圖後照舞台重設 GID 再加回（odin-rbl-stage.mjs MapRenderer.onLoad）
  Altitude.init({ width: 200, height: 200, cells: new Float32Array(200 * 200 * 5) });
  Session.AID = Session.GID = 10;
  Session.Entity = new Entity();
  Session.Entity.set({ objecttype: Entity.TYPE_PC, GID: 10, job: 0, sex: 1, PosDir: [100, 100, 0], speed: 150, clevel: 1 });
  Session.Entity.Summon1 = 1; // 術士召喚球（WarlockSphere，EffectTable.js temporary_warlock_sphere）
  const hero = () => { Session.Entity.set({ GID: 10 }); EntityManager.add(Session.Entity); };
  hero();
  const mapChange = async () => { EntityManager.free(); Damage.free(gl); EffectManager.free(gl); hero(); await flush(); };
  const mv = glMatrix.mat4.create(), pr = glMatrix.mat4.create(), fog = { use: false, exist: false, far: 30, near: 180, factor: 1, color: [1, 1, 1] };
  let tick = Date.now();
  const frame = dt => {
    tick += dt; Renderer.tick = tick;
    for (const before of [true, false]) { try { EffectManager.render(gl, mv, pr, fog, tick, before); } catch (e) { out.errors['render ' + String(e).slice(0, 80)] = 1; } }
    try { Damage.render(gl, mv, pr, fog, tick); } catch (e) { out.errors['damage ' + String(e).slice(0, 80)] = 1; }
  };
  const run = async (name, round) => {
    const rows = out.scen[name] = { rounds: [], made: [] };
    for (let r = 1; r <= ROUNDS; r++) {
      const m0 = { ...L.made }; await round(r); await gc(); const s = L.snapshot(); rows.rounds.push(s);
      rows.made.push(Object.fromEntries(Object.keys(s.made).map(k => [k, s.made[k] - (m0[k] || 0)])));
    }
  };
  // 一、特效：EffectTable 每個 id、SkillEffect 每個技能播一次，跑 12 秒的幀，最後換圖
  const ids = Object.keys(EffectTable).map(k => (/^\d+$/.test(k) ? Number(k) : k)), skills = Object.keys(SkillEffect).map(Number).filter(Number.isFinite);
  out.ids = ids.length; out.skills = skills.length;
  await run('effects', async () => {
    for (const id of ids) { try { EffectManager.spam({ effectId: id, ownerAID: 10, otherAID: 10, position: [100, 100, 0], otherPosition: [102, 100, 0], startTick: tick }); } catch (e) { out.errors['spam ' + String(e).slice(0, 60)] ??= id; } }
    for (const sk of skills) {
      for (const fn of [() => EffectManager.spamSkillCast(sk, 10, tick, 10, 1000), () => EffectManager.spamSkill(sk, 10, [101, 100, 0], tick, 10, 1),
        () => EffectManager.spamSkillRelease(sk, 10, tick, 10), () => EffectManager.spamSkillBeforeHit(sk, 10, tick, 10), () => EffectManager.spamSkillHit(sk, 10, tick, 10),
        () => EffectManager.spamSkillDamage(sk, 10, tick, 10), () => EffectManager.spamSkillSuccess(sk, 10, tick, 10, 1)]) {
        try { fn(); } catch (e) { out.errors['skill ' + String(e).slice(0, 60)] ??= sk; }
      }
    }
    for (let f = 0; f < 120; f++) { frame(100); if (f % 10 === 0) await flush(); }
    await mapChange();
  });
  out.reached = [...reached];
  // 二、怪進出畫面／死亡：每輪 20 隻進場、被打（miss＋傷害數字）、離場
  let gid = 1000;
  await run('entities', async () => {
    const mobs = [];
    for (let i = 0; i < 20; i++) { const e = new Entity(); e.set({ objecttype: Entity.TYPE_MOB, GID: ++gid, job: 1002, PosDir: [100 + (i % 5), 100, 0], speed: 150 }); EntityManager.add(e); mobs.push(e); }
    for (const e of mobs) { try { Damage.add(0, e, tick); Damage.add(12, e, tick); } catch (err) { out.errors['dmg ' + String(err).slice(0, 80)] = 1; } }
    for (let f = 0; f < 40; f++) frame(100);
    for (const e of mobs) EntityManager.remove(e.GID);
    await flush();
  });
  // 三、天氣：每輪換一張圖再開一次（雨、雪、櫻花、煙火、雲霧）；ScreenEffectManager.js:223-227 每幀呼叫 renderAll
  out.weather = weather.map(([f]) => f);
  await run('weather', async r => {
    MapRenderer.currentMap = 'leak_' + r;
    for (const [f, C] of weather) { try { C.startOrRestart({ effect: {}, Inst: { startTick: tick, effectID: 233, effectId: 233, ownerAID: 10 }, Init: { ownerAID: 10 } }); } catch (e) { out.errors['weather ' + f + ' ' + String(e).slice(0, 60)] = 1; } }
    await flush();
    for (let f = 0; f < 10; f++) { tick += 100; Renderer.tick = tick; for (const [f2, C] of weather) { try { C.renderAll(gl, mv, pr, fog, tick); } catch (e) { out.errors['weather render ' + f2 + ' ' + String(e).slice(0, 60)] = 1; } } }
  });
  // 四、後製通道：每輪換圖（PostProcess.clean）再登記 Shaders/ 每個模組
  const passes = [];
  for (const f of PASSES) { const M = (await import(V + '/Renderer/Effects/Shaders/' + f)).default; if (M?.init && M?.clean && M?.program) passes.push(M); }
  out.passes = passes.length;
  await run('passes', async () => { PostProcess.clean(gl); for (const M of passes) PostProcess.register(M, gl); });
  // 六、鏡頭玻璃擦痕（odin-glass G3）：真 gl、真 PostProcess；畫布放進頁面（擦痕要知道手指在畫布哪裡）。每輪：下雨擦一道→換圖（PostProcess.clean 清掉擦痕）；
  // 再擦一道→等 7 秒淡完（擦痕貼圖還回去）。手指由 glass.rub 給（odin-explore 的被動監聽轉來的同一個入口）
  {
    const { installGlass } = await import('/odin-glass.mjs'), { default: WebGL2 } = await import(V + '/Utils/WebGL.js'), canvas = gl.canvas;
    Object.assign(canvas.style, { position: 'fixed', left: '0px', top: '0px', width: '200px', height: '360px' }); document.body.append(canvas);
    let t = 1000; const glass = installGlass({ gl, PostProcess, Damage, createProgram: (g, vs, fs) => WebGL2.createShaderProgram.call(WebGL2, g, vs, fs), map: () => MapRenderer.currentMap || 'prontera', now: () => t });
    glass.force({ weather: 'rain', wet: 1 });
    const step = (n, dt = 16) => { for (let i = 0; i < n; i++) { t += dt; PostProcess.prepare(gl); PostProcess.render(gl); } };
    const wipe = () => { glass.rub('g', 20, 60); for (let k = 1; k <= 10; k++) { glass.rub('g', 20 + 15 * k, 60 + 20 * k); step(1); } glass.rub('g', null); };
    await run('glass', async () => { step(3); wipe(); step(2); PostProcess.clean(gl); step(3); wipe(); step(70, 100); }); // 7 秒：0.1 秒一步（淡出照經過的時間算；少畫幀，軟體顯示卡上雨天玻璃一幀要十幾毫秒）
    canvas.remove();
  }
  // 五、光場後製（odin-gfx-light.mjs installLightPass，我們自己的通道）：每輪換圖（PostProcess.clean → 下一幀重新登記）＋畫質關開＋放一個會發光的技能到演完、再放一個留到下一輪換圖，新舊兩種算法都走一遍：小圖的貼圖、畫布、深度（新的那種才有，FPS-10）都要還。
  // odin-gfx-test-rig 的假 gl／假 Legacy（scripts/lib），存活數記在假 gl 上；keepPrograms 是舞台 boot 裝的同一個
  {
    const { rig } = await import('/scripts/lib/odin-gfx-test-rig.mjs'), { keepPrograms } = await import('/odin-rbl-effect-free.mjs');
    const r = rig(), live = { prog: 0, buf: 0, tex: 0, fb: 0, rb: 0 }, rows = out.scen.gfx = { rounds: [], made: [] };
    const create = r.WebGL.createShaderProgram;
    r.WebGL.createShaderProgram = function () { live.prog++; return create.apply(this, arguments); };
    Object.assign(r.gl, { deleteProgram: p => { if (p) live.prog--; }, createBuffer: () => { live.buf++; return {}; }, deleteBuffer: b => { if (b) live.buf--; } });
    for (const [k, name] of [['tex', 'Texture'], ['fb', 'Framebuffer'], ['rb', 'Renderbuffer']]) Object.assign(r.gl, { ['create' + name]: () => { live[k]++; return {}; }, ['delete' + name]: x => { if (x) live[k]--; } });
    class Glow { render() {} free() {} } // 沒有 blendMode 的特效一律當會發光（odin-gfx-light.mjs glows）
    const shine = () => { const e = new Glow(), M = r.mods()[0]; r.EffectManager.add(e); for (let i = 0; i < 3; i++) { const on = M.isActive(); r.EffectManager.render(r.gl, null, null, null, 0, false); if (on) M.render(r.gl, {}, null); } if (!r.gfx.diagnostics().light.targets || live.rb !== Number(r.gfx.light.late)) throw new Error('光場沒亮：深度 ' + live.rb + ' 塊'); return e; };
    keepPrograms(r.gl, r.WebGL);
    const clean = r.PostProcess.clean;
    r.PostProcess.clean = function (g) { for (const m of r.mods()) m.clean(g); return clean.apply(this, arguments); }; // 原廠 PostProcess.clean 叫每個模組的 clean（PostProcess.js:195-197）
    for (let i = 0; i < 3; i++) r.frame();
    for (let k = 1; k <= ROUNDS; k++) {
      r.PostProcess.clean(r.gl); r.settings.enabled = false; r.frame(); r.settings.enabled = true;
      for (let i = 0; i < 3; i++) r.frame();
      for (const late of [false, true]) { r.gfx.light.late = late; r.mods()[0].isActive(); shine().needCleanUp = true; r.advance(5000); r.mods()[0].isActive(); } shine();
      rows.rounds.push({ live: { ...live }, site: { 'prog odin-gfx-light.mjs installLightPass': live.prog, 'buf odin-gfx-light.mjs init': live.buf, 'tex odin-gfx-light.mjs ensure': live.tex, 'fb odin-gfx-light.mjs ensure': live.fb, 'rb odin-gfx-light.mjs depthTo': live.rb }, made: {} }); rows.made.push({});
    }
  }
} catch (error) { out.error = String(error?.stack ?? error); }
window.__out = out;
</script>`;

// 判定自我檢查用：從一支真的送出的模組建，建立點才有 檔:行
const SELFCHECK = `export async function run(rounds) {
      const gl = document.createElement('canvas').getContext('webgl2'), keep = [], snaps = {}, ctx = new AudioContext();
      const make = {
        tex: () => gl.createTexture(), buf: () => gl.createBuffer(), fb: () => gl.createFramebuffer(), rb: () => gl.createRenderbuffer(), prog: () => gl.createProgram(),
        sh: () => gl.createShader(gl.VERTEX_SHADER), vao: () => gl.createVertexArray(), canvas: () => document.createElement('canvas'), image: () => new Image(),
        blob: () => new Blob(['x']), objurl: () => URL.createObjectURL(new Blob(['x'])), interval: () => setInterval(() => {}, 1e6), timeout: () => setTimeout(() => {}, 1e6),
        raf: () => { const loop = () => requestAnimationFrame(loop); loop(); }, listener: () => window.addEventListener('resize', () => {}),
        worker: () => new Worker(URL.createObjectURL(new Blob([''], { type: 'text/javascript' }))), observer: () => new ResizeObserver(() => {}),
        audioctx: () => new AudioContext(), eventsource: () => new EventSource('/none'), bitmap: async () => createImageBitmap(new ImageData(1, 1)),
      };
      for (const [kind, mk] of Object.entries(make)) {
        snaps[kind] = [];
        for (let r = 0; r < rounds; r++) { keep.push(await mk()); for (let k = 0; k < 3; k++) { window.gc(); await new Promise(res => setTimeout(res, 10)); } snaps[kind].push(window.__leak.snapshot()); }
      }
      // 建了又還的：不能紅
      const back = [];
      for (let r = 0; r < rounds; r++) {
        gl.deleteTexture(gl.createTexture()); clearInterval(setInterval(() => {}, 1e6)); const f = () => {}; window.addEventListener('x', f); window.removeEventListener('x', f);
        window.addEventListener('y', () => {}, { once: true }); window.dispatchEvent(new Event('y'));
        URL.revokeObjectURL(URL.createObjectURL(new Blob(['y']))); new ResizeObserver(() => {}).disconnect(); ctx.createBufferSource(); document.createElement('canvas');
        for (let k = 0; k < 3; k++) { window.gc(); await new Promise(res => setTimeout(res, 10)); }
        back.push(window.__leak.snapshot());
      }
      return { snaps, back, kept: keep.length };
}`;
const PROBE = `(${leakProbe})()`, RIG = '/scripts/lib/odin-gfx-test-rig.mjs';
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json' };
let server, browser;
before(async () => {
  server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE.replace('<body>', () => `<body><script>${PROBE}</script>`)); return; }
    if (path === '/selfcheck') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(`<!doctype html><body><script>${PROBE}</script>`); return; }
    if (path === '/leak-selfcheck.mjs') { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(SELFCHECK); return; }
    // 光場後製情境用的 scripts/lib/odin-gfx-test-rig.mjs，和它 import 的 ../../ops/ro-stack/dashboard/…
    const file = path === RIG ? join(import.meta.dirname, 'lib/odin-gfx-test-rig.mjs') : normalize(join(DASH, path.replace(/^\/ops\/ro-stack\/dashboard\//, '/').slice(1)));
    if (!/\.m?js$/.test(path) || (path !== RIG && !file.startsWith(normalize(DASH)))) { res.writeHead(404); res.end(); return; }
    try { const body = readFileSync(file); res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(body); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  browser = await chromium.launch({ headless: true, args: ['--js-flags=--expose-gc'] });
}, { timeout: 60000 });
after(async () => { await browser?.close(); await new Promise(resolve => server?.close(resolve)); });

// sources：{ '/檔名': 內容 }，在記憶體裡換掉送出的原始碼（變異用，不寫檔）
export async function runVendorPage(sources = mutated()) {
  const page = await browser.newPage();
  try {
    for (const [path, body] of Object.entries(sources)) await page.route(`**${path}`, route => route.fulfill({ contentType: 'text/javascript', body }));
    const pageErrors = []; page.on('pageerror', e => pageErrors.push(String(e).slice(0, 300)));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const out = await (await page.waitForFunction(() => window.__out, null, { timeout: 85000, polling: 500 }).catch(e => { throw new Error(`${e.message} ${pageErrors.join(' | ')}`); })).jsonValue();
    assert.equal(out.error, undefined, out.error);
    return out;
  } finally { await page.close(); }
}

// 真 index.html＋app.js：API 404；串流 /api/state-stream 回一個心跳就斷（斷線→重連路徑）
export async function runAppPage(sources = mutated()) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    await context.addInitScript(leakProbe);
    await context.route('http://localhost/**', route => {
      const path = decodeURIComponent(new URL(route.request().url()).pathname);
      if (Object.hasOwn(sources, path)) return route.fulfill({ contentType: TYPES[extname(path)], body: sources[path] });
      if (path === '/api/state-stream') return route.fulfill({ status: 200, contentType: 'text/event-stream', body: 'event: heartbeat\ndata: {}\n\n' });
      const file = join(DASH, path === '/' ? 'index.html' : path);
      if (path.startsWith('/api/') || !existsSync(file) || statSync(file).isDirectory()) return route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
      return route.fulfill({ contentType: TYPES[extname(file)] ?? 'application/octet-stream', body: readFileSync(file) });
    });
    const pageErrors = [];
    const open = async () => {
      const p = await context.newPage(); p.on('pageerror', e => pageErrors.push(String(e).slice(0, 200)));
      await p.goto('http://localhost/', { waitUntil: 'load', timeout: 60000 }); await p.waitForLoadState('networkidle', { timeout: 30000 }); return p;
    };
    let page = await open();
    const wait = ms => page.waitForTimeout(ms);
    const out = { scen: {}, tabs: await page.evaluate(() => [...new Set([...document.querySelectorAll('[data-tab]')].map(b => b.dataset.tab))]) };
    const run = async (name, round) => {
      const rows = out.scen[name] = { rounds: [], made: [] };
      for (let r = 1; r <= ROUNDS; r++) {
        const m0 = await page.evaluate(() => ({ ...window.__leak.made }));
        await round(r);
        // 電腦忙時無頭瀏覽器整段不畫格，排了還沒跑的 requestAnimationFrame 會被當成外洩：先等畫過兩格（等不到 5 秒就照數）
        await page.evaluate(() => new Promise(res => { const late = setTimeout(res, 5000); requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(late); res(); })); }));
        const s = await page.evaluate(async () => { for (let k = 0; k < 3; k++) { window.gc(); await new Promise(res => setTimeout(res, 10)); } return window.__leak.snapshot(); });
        rows.rounds.push(s); rows.made.push(Object.fromEntries(Object.keys(s.made).map(k => [k, s.made[k] - (m0[k] || 0)])));
      }
    };
    // 分頁（大廳、各服務頁、任務…）：每輪全部點一次，回狩獵
    await run('tabs', async () => {
      for (const tab of [...out.tabs, 'hunt']) { await page.evaluate(t => document.querySelector(`[data-tab="${t}"]`)?.click(), tab); await wait(30); }
      await wait(200);
    });
    // SSE 斷線重連：照 app 自己的條件當作已登入、在遊戲頁（currentWebInterest，app.js:5320），每輪關掉再開（重連 reopen 呼叫的同一個 openStateStream）；串流回一個心跳就斷
    await page.evaluate(() => { authenticated = true; document.querySelector('#game').classList.remove('hidden'); }); // eslint-disable-line no-undef
    await run('sse', async () => { await page.evaluate(() => { closeStateStream(); stateStreamResubscribe?.reset(); openStateStream(); }); await wait(300); }); // eslint-disable-line no-undef
    // 奧丁之眼開關：另開一頁（上一頁已在斷線狀態；開過眼的那頁盧恩發光小圖快取 odin-eye-glow.js 會隨背景動畫慢慢填滿，以字＋字級為鍵、有上限，不是開關造成的）
    await page.close(); page = await open();
    await run('eye', async () => { for (let k = 0; k < 2; k++) { await page.evaluate(() => document.getElementById('odinEyeToggle')?.click()); await wait(300); } });
    out.pageErrors = pageErrors;
    return out;
  } finally { await context.close(); }
}

// C. node 端：存活數用同一個判定（leaks）
setFlagsFromString('--expose-gc');
const nodeGc = runInNewContext('gc');
export async function runNode() {
  const out = {}, tw = mutated()['/odin-tw-damage.mjs'];
  const { installTwDamage, TW_RECTS } = await import(tw ? `data:text/javascript,${encodeURIComponent(tw)}` : '../ops/ro-stack/dashboard/odin-tw-damage.mjs');
  // 天翼傷害數字：每輪 20 隻天翼怪進場、被擋（block 記在怪身上，odin-tw-damage.mjs:94-95）、離場；同一張圖不換圖
  {
    const TYPE = { HEAL: 1, MISS: 2, DAMAGE: 4, ENEMY: 8, COMBO: 16, COMBO_FINAL: 32, SP: 64, CRIT: 128, LUCKY: 256, ENDURE: 512, COMBO_B: 1024 };
    const entities = new Map(), Damage = { TYPE, add() {}, render() {}, free() {} };
    const SpriteRenderer = { position: new Float32Array(3), size: new Float32Array(2), offset: new Float32Array(2), color: new Float32Array(4), image: {}, scale: 1,
      bind3DContext() {}, unbind() {}, runWithDepth(_a, _b, _c, fn) { fn(); }, render() {} };
    const EntityManager = { add(e) { entities.set(e.GID, e); }, get: id => entities.get(id), remove(id) { entities.delete(id); } };
    let t = 0, alive = 0;
    const gone = new FinalizationRegistry(() => { alive--; });
    const twd = installTwDamage({ Damage, SpriteRenderer, EntityManager, Sound: { playPosition() {} }, DB: { getWeaponHitSound: () => null }, isTw: e => e?.tw === true,
      load: async () => Object.fromEntries(Object.keys(TW_RECTS).map(k => [k, k])), upload: () => ({}), rand: () => 0, now: () => t });
    const hooks = new Map([[1, pkt => Damage.add(0, entities.get(pkt.targetGID), pkt.tick)]]); // a block on the target (Entity.js:706)
    twd.hook(hooks, { ZC: { NOTIFY_ACT: 1 } });
    EntityManager.add({ GID: 1, objecttype: 1, position: [0, 0, 0] });
    const rounds = [];
    let gid = 100;
    for (let k = 1; k <= ROUNDS; k++) {
      for (let i = 0; i < 20; i++) {
        let mob = { GID: ++gid, objecttype: 5, tw: true, isGuard: true, position: [i, 0, 0] };
        EntityManager.add(mob); alive++; gone.register(mob, 0);
        await new Promise(res => setImmediate(res)); // 圖集載好（第一隻天翼怪進場時要的）
        hooks.get(1)({ GID: 1, targetGID: mob.GID, damage: 0, tick: t });
        mob = null;
      }
      t += 5000; Damage.render(null, null, null, null, t); // 擋的字都播完
      for (const id of [...entities.keys()]) if (id !== 1) EntityManager.remove(id);
      for (let g = 0; g < 3; g++) { nodeGc(); await new Promise(res => setImmediate(res)); }
      rounds.push({ live: { mob: alive }, site: { 'mob odin-tw-damage.mjs:95': alive }, made: {} });
    }
    out.tw = rounds;
  }
  return out;
}

const red = (name, rounds) => { const list = leaks(rounds); assert.deepEqual(list.map(l => l.kind), [], `${name} 逐輪增加（漏）：\n${describeLeaks(list)}`); };
const overCap = (name, made) => {
  const cap = MADE_CAP[name] ?? {}, over = [];
  made.slice(1).forEach((m, i) => { for (const [k, n] of Object.entries(cap)) if ((m[k] || 0) > n) over.push(`第 ${i + 2} 輪 ${k} 建 ${m[k]} > 上限 ${n}`); });
  assert.deepEqual(over, [], `${name} 每輪建立數超過上限（短命大量建立）`);
};
export function checkVendor(out) {
  for (const [name, s] of Object.entries(out.scen)) red(name, s.rounds);
  for (const [name, s] of Object.entries(out.scen)) overCap(name, s.made);
  const missing = out.classes.filter(c => !out.reached.includes(c) && !NOT_PLAYED[c]);
  assert.deepEqual(missing, [], '特效類別沒被播到也沒寫理由（NOT_PLAYED）');
  const stale = Object.keys(NOT_PLAYED).filter(c => out.reached.includes(c) || !out.classes.includes(c));
  assert.deepEqual(stale, [], 'NOT_PLAYED 裡的類別已經播得到或不存在：拿掉');
}
export function checkApp(out) {
  for (const [name, s] of Object.entries(out.scen)) red(name, s.rounds);
  for (const [name, s] of Object.entries(out.scen)) assert.ok(Object.values(s.made[0]).some(n => n > 0), `${name}：第 1 輪什麼都沒建（動作沒發生，這情境證明不了什麼）`);
  const noTab = SERVICE_KINDS.map(k => k.toLowerCase()).filter(k => !out.tabs.includes(k) && !PAGE_NOT_TAB[k]);
  assert.deepEqual(noTab, [], '服務頁沒有分頁可開關也沒寫理由（PAGE_NOT_TAB）');
}
export function checkNode(out) { for (const [name, rounds] of Object.entries(out)) red(name, rounds); }

test('A. 原廠模組頁：每個特效 id／技能、怪進出、天氣換圖、後製通道換圖（原廠＋光場）、畫質關開，每輪存活數回原水位、建立數不超過上限', { timeout: 90000 }, async () => {
  const out = await runVendorPage();
  console.log(`特效 id ${out.ids}、技能 ${out.skills}、類別 ${out.classes.length}（播到 ${out.reached.length}）、天氣 ${out.weather.length}、後製通道 ${out.passes}`);
  console.log('每輪建立（最後一輪）', JSON.stringify(Object.fromEntries(Object.entries(out.scen).map(([k, s]) => [k, s.made.at(-1)]))));
  console.log('存活（最後一輪）', JSON.stringify(Object.fromEntries(Object.entries(out.scen).map(([k, s]) => [k, s.rounds.at(-1).live]))));
  checkVendor(out);
});
test('B. 真頁面：分頁（含每個服務頁）開關、奧丁之眼開關、SSE 斷線重連，每輪存活數回原水位', { timeout: 120000 }, async () => {
  const out = await runAppPage();
  console.log(`分頁 ${out.tabs.length}：${out.tabs.join(',')}`);
  console.log('存活（最後一輪）', JSON.stringify(Object.fromEntries(Object.entries(out.scen).map(([k, s]) => [k, s.rounds.at(-1).live]))));
  checkApp(out);
});
test('C. node：天翼傷害數字的 miss／block，每輪存活數回原水位', { timeout: 30000 }, async () => {
  checkNode(await runNode());
});
// 攔截本身：每種資源各注入一個假外洩（每輪建一個不還），判定一定要紅、而且印得出建立點；建了又還的不紅
test('判定自我檢查：每種資源各一個假外洩都紅，建了又還的不紅', { timeout: 60000 }, async () => {
  const page = await browser.newPage();
  try {
    await page.goto(`http://127.0.0.1:${server.address().port}/selfcheck`);
    const kinds = await page.evaluate(async rounds => (await import('/leak-selfcheck.mjs')).run(rounds), ROUNDS);
    const missed = [];
    for (const [kind, rounds] of Object.entries(kinds.snaps)) {
      const found = leaks(rounds).find(l => l.kind === kind);
      if (!found || !found.sites.length || !/:\d+/.test(found.sites[0][0])) missed.push(kind);
    }
    assert.deepEqual(missed, [], '注入的假外洩沒被判紅（或沒有建立點 檔:行）');
    assert.deepEqual(leaks(kinds.back).map(l => l.kind), [], '建了又還的被判成漏');
  } finally { await page.close(); }
});
// D. 切出切回（WebGL 環境被收、換新）：要跑真舞台＋整張地圖重進，放在 test-g211-odin-resume-freeze.mjs；這裡只確認它還接著同一套判定、至少切 10 次
test('D. 切出切回 App（WebGL 環境換新）由 resume-freeze 測試用同一套 leak-probe 判定、至少 10 次', () => {
  const source = readFileSync(join(import.meta.dirname, 'test-g211-odin-resume-freeze.mjs'), 'utf8');
  assert.match(source, /import \{ describeLeaks, leakProbe, leaks \} from '\.\/lib\/leak-probe\.mjs';/);
  assert.match(source, /addInitScript\(leakProbe\)/);
  assert.match(source, /const list = leaks\(rounds\);/);
  assert.ok(Number(source.match(/export const SWITCHES = (\d+);/)?.[1]) >= 10, '切出切回至少 10 次');
});
// E. 諸神黃昏斷界：要跑真頁面＋真舞台，放在 test-g211-odin-strike-page.mjs；這裡只確認它還接著同一套判定、連出的刀數夠
test('E. 諸神黃昏斷界連續出招由 odin-strike-page 測試用同一套 leak-probe 判定、至少 ROUNDS 刀', () => {
  const source = readFileSync(join(import.meta.dirname, 'test-g211-odin-strike-page.mjs'), 'utf8');
  assert.match(source, /import \{ describeLeaks, leakProbe, leaks \} from '\.\/lib\/leak-probe\.mjs';/);
  assert.match(source, /addInitScript\(leakProbe\)/);
  assert.match(source, /const list = leaks\(rounds\);/);
  assert.ok(Number(source.match(/export const ROUNDS = (\d+);/)?.[1]) >= ROUNDS);
});
