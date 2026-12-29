// G8L-211 喝下三瓶藥水的那一刻（使用者 12/29）：勇敢＝頭頂落下的光（換成圖示裡藥水的紫色）＋一聲；紅、藍＝身上閃一下，沒有聲音。
// 伺服器：喝成功時 potion_drink（Native src/map/potion.cpp）推一筆原本就有的 0x1f3 特效，編號就是道具編號；手動、自動、別人喝的都是同一筆。總開關關著＝沒有這筆＝這裡不下載、不畫。
// 畫法、圖集和天翼招式同一套（odin-hero-moves.mjs HeroMove、loadSheet）。位置單位＝RO 精靈像素（35＝一格）。
// 都畫在人前面；臉的位置圖上已經收淡，紅、藍的光心在腰（產生器 g211-potion-fx/tools/build.py）。
import { litAt } from './odin-gfx-actor.mjs'; import { HeroMove, loadSheet, uploadSheet } from './odin-hero-moves.mjs';
export const POTIONS = [60201, 60203], SHEET = Object.freeze({ sheet: 'potion', astc: '74a2dfbd1f06', webp: '4c37814429c6' }), SOUND = '/ro/client/moves/potion-brave.wav?v=4bc11c1a3e81';
export const SIZE = [1024, 512], LATE = 3000, ALONE = 3; // LATE：第一次喝要先下載，超過這麼久才到就不補播；ALONE：平衡器第 3 級起不畫別人的
// 每格 [圖集 x, y, 寬, 高, 中心往右, 往下, 畫多寬, 多高]；mode 7＝跟著那個人（中心離地 40；騎著的人頭一樣高，實拍過，不另外抬）
export const FX = Object.freeze([
  { mode: 7, x: 0, y: -40, ms: 1320, f: [[230,283,58,70,2.0,-119.5,39.2,47.2],[3,283,66,84,2.0,-109.4,44.6,56.7],[768,3,76,102,0.0,-97.9,51.3,68.9],[689,3,76,118,1.4,-88.4,51.3,79.7],[413,3,80,134,1.4,-79.0,54.0,90.5],[199,3,82,148,0.7,-70.2,55.4,99.9],[114,3,82,160,0.7,-59.4,55.4,108.0],[3,3,108,174,-8.1,-49.3,72.9,117.5],[284,3,126,136,-8.8,-21.6,85.1,91.8],[229,180,172,96,2.7,-4.1,116.1,64.8],[496,3,190,126,6.1,-15.5,128.2,85.1]] },
  { mode: 7, x: 0, y: 8, ms: 440, fade: [80, 300], f: [[3,180,108,100,0.6,5.6,67.0,62.0],[404,180,110,95,0.6,5.3,68.2,58.9],[634,180,112,88,0.0,5.0,69.4,54.6],[856,180,102,86,-2.5,5.0,63.2,53.3],[152,283,75,75,-0.9,4.0,46.5,46.5],[339,283,45,53,2.2,2.2,27.9,32.9]] },
  { mode: 7, x: 0, y: 8, ms: 440, fade: [80, 300], f: [[847,3,111,102,0.3,5.6,68.8,63.2],[114,180,112,99,0.6,4.7,69.4,61.4],[517,180,114,91,0.0,4.7,70.7,56.4],[749,180,104,87,-2.5,4.7,64.5,53.9],[72,283,77,77,-0.9,4.0,47.7,47.7],[291,283,45,55,2.2,2.2,27.9,34.1]] },
]);

// 這個位置現在的光：時段色 ×（1＋燈火），和角色同一份（odin-gfx-actor.mjs shade）；畫面增強關著＝原樣
export function placeLight(now, [x, z, h]) {
  const tint = now?.env?.tod.tint ?? [1, 1, 1], lamp = litAt([0, 0, 0], now?.lamps ?? [], x + 0.5, -h - 1, z + 0.5); return tint.map((c, i) => Math.min(1, c * (1 + 1.1 * lamp[i])));
}
// 紅、藍的淡入淡出，再乘上現場的光（夜裡跟著暗，站在燈火旁亮一點）：不像貼上去的貼紙。out＝已乘好透明度的 [紅, 綠, 藍, 幾成]
export function potionTint({ ms, fade: [rise, fall] }, t, [r, g, b]) {
  const k = Math.max(0, Math.min(1, t / rise, (ms - t) / fall)), a = k * k * (3 - 2 * k); return [r * a, g * a, b * a, a];
}

export function createPotionFx({ EntityManager, EffectManager, gl, tick, takesAstc, self, level = () => 0, audio = null, volume = () => 0, light = () => [1, 1, 1],
  sheet = loadSheet, upload = uploadSheet, sound = url => fetch(url).then(r => { if (!r.ok) throw new Error(`${url} ${r.status}`); return r.arrayBuffer(); }), warn = (...a) => globalThis.console?.warn?.(...a) }) {
  const until = new Map(); let tex = null, loading = null, clip = null; // until：「誰:哪一種」→ 播到幾時
  const picture = () => {
    if (tex && gl().isTexture(tex)) return null; // 顯示卡環境換過：舊貼圖不算數，重抓
    return loading ??= sheet(SHEET, takesAstc()).then(got => { tex = upload(gl(), got, ...SIZE); }).finally(() => { loading = null; });
  };
  function chime() {
    const c = audio?.(); if (!c || c.state !== 'running' || !(volume() > 0)) return;
    const asked = tick(); clip ??= sound(SOUND).then(b => c.decodeAudioData(b));
    clip.then(buffer => {
      const v = Math.min(1, volume()); if (!(v > 0) || c.state !== 'running' || tick() - asked > LATE) return; // 下載時關了聲音也算
      const s = c.createBufferSource(), g = c.createGain(); s.buffer = buffer; g.gain.value = v; s.connect(g).connect(c.destination); s.onended = () => g.disconnect(); s.start();
    }).catch(error => { clip = null; warn('Potion sound unavailable', error); });
  }
  // 是喝藥水的那一筆就收下（回 true，不交給 Legacy：它沒有這幾個編號）
  function take(event) {
    if (event.e !== 'fx' || !(event.ef >= POTIONS[0] && event.ef <= POTIONS[1])) return false;
    const kind = event.ef - POTIONS[0], mine = event.id === self(), who = EntityManager.get(event.id), key = `${event.id}:${kind}`, asked = tick();
    if (!who || (!mine && (level() >= ALONE || who._effectStateColor?.[3] === 0)) || asked < until.get(key)) return true; // 躲起來的人不因此露出來；同一種還在播就不疊
    for (const [k, end] of until) if (end <= asked) until.delete(k);
    until.set(key, asked + FX[kind].ms);
    const show = () => {
      const now = tick(); if (now - asked > LATE || EntityManager.get(event.id) !== who) return;
      const fx = FX[kind], effect = new HeroMove({ fx, tex, box: SIZE, from: who, to: null, start: now, tint: fx.fade && (t => potionTint(fx, t, light(who))) });
      until.set(key, now + fx.ms); EffectManager.add(effect, { Init: { ownerAID: event.id }, Inst: { position: effect.position, renderBeforeEntities: false } }); // ownerAID：人離開就一起收掉
      if (mine && kind === 0) chime();
    }, wait = picture();
    if (wait) wait.then(show).catch(error => { until.delete(key); warn('Potion effect unavailable', error); }); else show();
    return true;
  }
  return { take, state: () => ({ loaded: Boolean(tex), playing: until.size }) };
}
