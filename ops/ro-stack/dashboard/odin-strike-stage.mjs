// G8L-211 諸神黃昏斷界：把 odin-strike.mjs 接到 Legacy 的真物件（odin-strike-link.mjs 在 Native 推了神力欄位後才載、才裝）。
// Legacy 的模組一律由舞台給（L＝odin-rbl-stage.mjs strike(install)）：這支不在打包檔裡，自己 import vendor 會變成第二份。
// 裝的時機：舞台開機之後都可以（後製頭尾掛在玻璃外面＝玻璃和數字都畫完才動刀）；裝了還沒蓄力時每幀只多兩個空判斷。
import { installStrike } from './odin-strike.mjs';
import { twMobIds } from './odin-tw-damage.mjs';
import { strikeSound } from './odin-strike-sound.mjs';

const WAV = '/ro/client/rbl/data/wav/'; // 同 odin-rbl-stage.mjs ASSET_ROOT。網址自己組（Core/FileManager.js:248-262 的規則），不經過 Legacy 的載檔執行緒：它忙著解一群新怪的圖時，連網址都要排隊等
export const RANGE = 14; // 伺服器的名單＝主角左右上下各 14 格（Native odin_strike.cpp odin_strike_aim，AREA_SIZE）
// 世界座標 → 畫布上的 css px，和那裡一格有多高（同 SpriteBatch.vs Project：x+0.5、−z、y+0.5）。mv、pr：Legacy Camera.modelView、projection
export function projectAt([x, y, z], w, h, mv, pr) {
  const p = [x + 0.5, -z, y + 0.5], v = [0, 1, 2].map(i => mv[i] * p[0] + mv[4 + i] * p[1] + mv[8 + i] * p[2] + mv[12 + i]), W = pr[3] * v[0] + pr[7] * v[1] + pr[11] * v[2] + pr[15];
  return { x: ((pr[0] * v[0] + pr[4] * v[1] + pr[8] * v[2] + pr[12]) / W * 0.5 + 0.5) * w, y: (0.5 - (pr[1] * v[0] + pr[5] * v[1] + pr[9] * v[2] + pr[13]) / W * 0.5) * h, cell: Math.abs(pr[5] / W) * 0.5 * h, front: W > 0 };
}
// options：hud() 要一起被切的介面根元件；nebulae、words、digits、grades、notes 素材（odin-strike-nebulae.mjs STRIKE_ART）；onCast({ tempo, word }) 放手出招＝送指令（word 有沒有演招式名稱）；onNumber(q) 每跳一個數字；
// onPlay() 數字排好了；onEnd() 這一刀收掉了（演完、取消、換圖、出錯）；onTap({ grade, dt, gesture, kind, pace, set, look }) 每一下判定成哪一級、差幾毫秒、那一組的玩法、樣式、速度與外觀；onHeard(text) 劈下去的那一刀每一聲有沒有響、為什麼沒響（odin-strike-sound.mjs end）；onReady(on) 霧要出現了／收掉了；hidden() 該收起來；duck(k) 音樂壓低 0～1；prey(entity) 這隻算不算可打（別人正在打的＝false；王由這裡排除）；quality()；reduced()；audioContext() 頁面已解鎖的 AudioContext；onHit 只給試玩頁（正式版的結果用推的）
export function installStageStrike(L, options) {
  const { Renderer, MapRenderer, EntityManager, Entity, SpriteRenderer, SpriteBatch, Camera, PostProcess, Damage, GraphicsSettings, DB, SoundManager, AudioPreferences, Session, lazyPost, reel, flying } = L;
  const gl = Renderer.gl, twMobs = twMobIds(L.npc);
  let alpha = null, rect = null, asked = -1, vacant = false;
  const size = () => { // 一幀內問很多次：只量一次版面
    const t = performance.now(); if (rect && t - asked <= 8) return rect;
    const r = Renderer.canvas.getBoundingClientRect(); asked = t; return (rect = { w: r.width, h: r.height, left: r.left, top: r.top });
  };
  // 每幀要的只有寬高：舞台沒換過大小（Renderer.width／height，眼睛的 ResizeObserver 給的）就用上次量的，不必每幀逼瀏覽器先排版；一秒保險量一次。位置（手指落在哪、字跳在哪）照舊現問 size()：頁面可能捲動過
  let shape = null; const view = () => { const t = performance.now(); if (!(shape?.w > 0) || shape.of !== Renderer.canvas || shape.W !== Renderer.width || shape.H !== Renderer.height || t - shape.t > 1000) { const { w, h } = size(); shape = { w, h, of: Renderer.canvas, W: Renderer.width, H: Renderer.height, t }; } return shape; };
  const at = (position, b = view()) => projectAt(position, b.w, b.h, Camera.modelView, Camera.projection);
  // 打擊聲＝和平常普攻打中怪同一支：目前武器的（DBManager.js:2648 getWeaponHitSound），空手或沒資料用職業的（:2665 getJobHitSound，同 Damage.js 給怪的數字配聲音的查法）
  const hitFile = () => {
    const e = Session.Entity; if (!e) return null;
    const f = (e._weapon ? DB.getWeaponHitSound(e._weapon) : null) || DB.getJobHitSound(e._job); return Array.isArray(f) ? f[0] : f;
  };
  const audio = strikeSound({ context: options.audioContext, hitFile, volume: () => (AudioPreferences.Sound.play ? SoundManager.volume : 0), load: async file => WAV + file.split('/').map(encodeURIComponent).join('/') });
  const sound = (name, span, ahead) => { options.onSound?.(name, span, ahead); void audio.play(name, span, ahead); };
  // 角色圖用原廠自己的畫法（同 EntityManager.js:447-462 的呼叫順序）。FLAT：借原廠的霧把整張圖塗成一個顏色，透明度不變
  const FLAT = { hero: { use: true, exist: true, near: -2, far: -1, color: [1, 0, 0] }, front: { use: true, exist: true, near: -2, far: -1, color: [0, 1, 0] } };
  function flat(g, fog, paint) { SpriteRenderer.bind3DContext(g, Camera.modelView, Camera.projection, fog); SpriteRenderer.beginBatch(g); try { paint(); } finally { SpriteRenderer.endBatch(); SpriteRenderer.unbind(g); } }
  // 原廠腳下的圓影是面向鏡頭的小圖：鏡頭低的時候下半截被地面切掉，剩一條直邊，踩在亮的星雲上就露餡（正式機沉浸 12/23）；畫進負片的遮罩也會多一塊。用原廠自己的開關（Entity.hideShadow）關掉，畫完還原
  function noShadow(e) { if (e.hideShadow) return 0; const own = Object.hasOwn(e, 'hideShadow') ? 1 : 2; e.hideShadow = true; return own; } // 0 本來就不畫；1 自己有設過、2 照大家的（還原要刪掉，畫面增強會統一開關）
  function shadowBack(e, own) { if (own === 1) e.hideShadow = false; else delete e.hideShadow; }
  const paint = e => { const own = noShadow(e); try { e.renderEntity(); } finally { if (own) shadowBack(e, own); } }; // 只畫角色圖，不畫影子
  // paint 畫的圖在畫面上的外框 [左, 上, 右, 下]（css px）：原廠先記、整批才畫（SpriteBatch.js record 回傳寫進哪個陣列、從第幾格起：0 位置、4 偏移、6 大小、16 角度），所以還沒畫就知道
  function extent(paint) {
    const { record } = SpriteBatch, seen = [], f = [Infinity, Infinity, -Infinity, -Infinity], b = view(); SpriteBatch.record = function (...a) { const d = record.apply(this, a); seen.push([d, SpriteBatch.offset]); return d; }; try { paint(); } finally { SpriteBatch.record = record; } // oxlint-disable-line typescript/unbound-method -- 存著原本的，用 .apply(this) 呼叫
    for (const [d, o] of seen) { const p = at([d[o], d[o + 1], d[o + 2]], b), x = p.x + d[o + 4] * p.cell, y = p.y + (d[o + 5] + 0.5) * p.cell, i = Math.abs(d[o + 6]) / 2 * p.cell, j = Math.abs(d[o + 7]) / 2 * p.cell, [w, h] = d[o + 16] ? [i + j, i + j] : [i, j]; f[0] = Math.min(f[0], x - w); f[1] = Math.min(f[1], y - h); f[2] = Math.max(f[2], x + w); f[3] = Math.max(f[3], y + h); }
    return f;
  }
  const live = e => e.objecttype === Entity.TYPE_MOB && !e.remove_tick && e.action !== e.ACTION.DIE;
  const near = (e, h) => Math.abs(e.position[0] - h[0]) <= RANGE && Math.abs(e.position[1] - h[1]) <= RANGE;
  const prey = e => !L.elite?.(e._job) && (options.prey?.(e) ?? true); // 王（MVP、小王）免疫、別人正在打的伺服器不收
  const seen = (p, b) => p.front && p.x > 0 && p.x < b.w && p.y > 0 && p.y < b.h;
  const strike = installStrike({
    gl, PostProcess, size, view, sound, preload: only => audio.preload(only), unload: () => audio.unload(), spare: () => lazyPost.used(), hud: () => options.hud?.() ?? [], mount: options.mount,
    assets: { nebulae: options.nebulae, words: options.words, digits: options.digits, grades: options.grades, notes: options.notes }, finger: options.finger === true, character: options.character, crack: L.glass?.crack ?? null, audio: { context: options.audioContext, volume: () => (AudioPreferences.Sound.play ? SoundManager.volume : 0) }, lean: options.lean, tempo: options.tempo, style: options.style, shown: options.shown, tilt: options.tilt, ground: L.Altitude ? (x, y) => L.Altitude.getCellHeight(x, y) : null, quality: options.quality ?? (() => 'std'), rested: L.rested, now: options.now,
    onHit: options.onHit, onCast: options.onCast, onNumber(q, k, mute) { if (!q.miss && !mute) void audio.hit(q.crit, k); options.onNumber?.(q, k, hitFile()); },
    onTouch() { reel.stop(); }, onEnd() { reel.go(); const heard = audio.end(); if (heard) options.onHeard?.(heard); options.onEnd?.(); }, // 鏡頭：手指按下就慢慢停、整招演完才慢慢走（odin-strike-camera.mjs）：斷痕、數字、總傷害都貼在畫面上，途中鏡頭一動就對不上
    calm: () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true, // 只把劈開那一下的重震減半，整套照演（使用者 12/25、中控 12/29）
    onSkip(ms) { reel.go(); audio.hush(ms); options.onSkip?.(); }, onEarly: options.onEarly, watched: options.watched, floor: options.floor, fallen: options.fallen, // 玩家按跳過：鏡頭馬上接著走，聲音跟著畫面淡掉
    ready(on) { reel.ready(on); options.onReady?.(on); }, side: () => reel.away() || flying(), hidden: options.hidden, onPlay: options.onPlay, asleep: options.asleep, duck: options.duck,
    onTap: options.onTap,
    glow: () => globalThis.roOdinEyeGlow, vibrate: pattern => globalThis.navigator?.vibrate?.(pattern),
    postSize: () => { const k = GraphicsSettings.performanceMode ? 0.75 : 1; return [Math.floor(gl.canvas.width * k), Math.floor(gl.canvas.height * k)]; },
    bare(draw) { const { render } = Damage; vacant = true; Damage.render = () => {}; try { draw(); } finally { vacant = false; Damage.render = render; } }, // 指滅：這一次只畫地圖，沒有人、怪、傷害數字 oxlint-disable-line typescript/unbound-method -- 存著原本的，等一下放回去
    hero() { const e = Session.Entity; if (!e?.position) return null; const p = at(e.position); return p.front ? { x: p.x, y: p.y, h: p.cell * 2.9 } : null; },
    heroHide(on) { const c = Session.Entity?.effectColor; if (!c) return; if (on) { alpha = c[3]; c[3] = 0; } else if (alpha !== null) { c[3] = alpha; alpha = null; } },
    // part：沒給＝主角和他身上的星雲（定格時的那一張）；'mask' 負片的遮罩：主角塗成紅、擋在他前面的塗成綠（邊緣照原圖的柔邊）；'hero' 只有塗成紅的主角（四種手勢：路從他腳下過，沒有負片）；'cloud' 只有星雲。fit(外框)：主角的圖記好、還沒畫的時候叫，讓它先備好剛好那麼大的畫布（odin-strike.mjs outline）
    heroDraw(g, part, fit) {
      const e = Session.Entity; if (!e) return; if (part === 'mask' || part === 'hero') { flat(g, FLAT.hero, () => { if (fit) fit(extent(() => paint(e))); else if (e.effectColor[3]) paint(e); }); if (part === 'mask') flat(g, FLAT.front, () => EntityManager.forEach(q => { if (q !== e && !q.culled && q.objecttype !== Entity.TYPE_EFFECT && q.effectColor[3] && q.depth < e.depth - 0.05 && Math.abs(q.position[0] - e.position[0]) < 9 && Math.abs(q.position[1] - e.position[1]) < 9) paint(q); })); return; }
      if (part === 'back' || part === 'body') { const { direction, headDir, action } = e; if (part === 'back') { e.direction = (12 - Camera.direction) % 8; e.headDir = 0; e.action = e.ACTION.IDLE; } try { flat(g, MapRenderer.fog, () => paint(e)); } finally { Object.assign(e, { direction, headDir, action }); } return; } // 指滅：'body' 只有他自己（身上的星雲不要）、'back' 地面段從背後看他抬頭站著
      around('under', e); if (part !== 'cloud') { const own = strike.aura.treads() && noShadow(e); try { flat(g, MapRenderer.fog, () => e.render(Camera.modelView, Camera.projection)); } finally { if (own) shadowBack(e, own); } } around('over', e);
    },
    mobs() {
      const out = [], b = view(), h = Session.Entity?.position; if (!h) return out;
      EntityManager.forEach(e => { if (!live(e)) return; const p = at(e.position, b); if (p.front) out.push({ id: e.GID, x: p.x, y: p.y - p.cell * 0.6, tw: twMobs.has(e._job), prey: near(e, h) && prey(e), entity: e }); });
      return out;
    },
    // 打得到幾隻（R32「畫面裡可打的一般怪」，而且在伺服器的範圍裡）。沉浸模式的鏡頭一直換，同一群怪這一鏡看得到、下一鏡看不到，霧會忽隱忽現：那時只算主角身邊的
    crowd() {
      const me = Session.Entity, h = me?.position, b = view(); let n = 0; if (!h || me.action === me.ACTION?.DIE) return 0; // 主角倒地：不能出招
      EntityManager.forEach(e => { if (live(e) && near(e, h) && prey(e) && (reel.directing() || seen(at(e.position, b), b))) n++; }); return n;
    },
    freeze(fn) { // Legacy 每幀呼叫的場景回呼（Renderer.js renderCallbacks）換成 fn；地圖重載會清空清單，那時還原就什麼都不做
      const i = Renderer.renderCallbacks.indexOf(MapRenderer.onRender); if (i < 0) return null;
      const scene = Renderer.renderCallbacks[i], still = (tick, g) => fn(tick, g, scene); Renderer.renderCallbacks[i] = still; // oxlint-disable-line typescript/unbound-method -- 存著原本的回呼，照樣呼叫
      // 定格期間封包照常套進 Legacy 的資料（位置、血量都是最新的），只是不畫、不出聲；看不到的傷害數字不建（每個一張貼圖，5 秒會堆一堆），合上時畫面一次接回最新狀態
      const { add } = Damage, { play } = SoundManager; Damage.add = () => {}; SoundManager.play = () => {}; // oxlint-disable-line typescript/unbound-method -- 存著原本的，等一下放回去
      reel.froze();
      return () => { Damage.add = add; SoundManager.play = play; const k = Renderer.renderCallbacks.indexOf(still); if (k >= 0) Renderer.renderCallbacks[k] = scene; };
    },
    danger() { const e = Session.Entity; return !e || e.action === e.ACTION?.DIE; }, // 定格時角色倒下、不在了：提早合上（血少不算：使用者 12/24，動畫不能被吃掉）
  });
  reel.closes(strike.steady); // 圈正在縮的時候導演不換鏡（odin-hunt-director.mjs steady）
  // 身上的星雲（只有自己）：腳下那片畫在原廠光環之前——滿級光環是相加混色，疊在星雲上面兩個都看得到（MapRenderer.js:380 cull → :390 光環 → :393 角色）；繞身畫在角色之後。沒有神力時每格只多兩次空判斷
  // 它自己出錯不能連累畫面與斬擊：接住、把狀態還回去，連錯三次就不再畫
  let sick = 0; const { cull, render } = EntityManager; // oxlint-disable-line typescript/unbound-method -- 存著原本的，用 .call(this) 呼叫
  function faint(error) { sick++; console.error('[odin-strike] aura', error); gl.bindVertexArray(null); gl.depthMask(true); }
  function around(part, e) { if (sick < 3) try { strike.aura[part](Camera.modelView, Camera.projection, e.position, e.effectColor[3]); } catch (error) { faint(error); } }
  EntityManager.cull = function () { cull.call(this); if (vacant) return; const e = Session.Entity; if (sick < 3) try { strike.aura.step(Boolean(e?.position) && e.action !== e.ACTION?.DIE); } catch (error) { faint(error); } if (e?.position) around('under', e); };
  EntityManager.render = function (g, mv, pr, fog, effects) {
    if (vacant) return;
    if (effects) { render.call(this, g, mv, pr, fog, effects); return; }
    strike.keep(); const e = Session.Entity, bare = Boolean(e) && strike.aura.treads() && noShadow(e); try { render.call(this, g, mv, pr, fog, effects); } finally { if (bare) shadowBack(e, bare); } if (e?.position) around('over', e);
  };
  return strike;
}
