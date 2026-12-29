// G8L-211 喝下三瓶藥水的那一刻（使用者 12/29）：勇敢＝頭頂落下的光（換成圖示裡藥水的紫色）＋一聲；紅、藍＝身上閃一下，沒有聲音。
// 伺服器：喝成功時 potion_drink（Native src/map/potion.cpp）推一筆原本就有的 0x1f3 特效，編號就是道具編號；手動、自動、別人喝的都是同一筆。總開關關著＝沒有這筆＝這裡不下載、不畫。
// 畫法、圖集和天翼招式同一套（odin-hero-moves.mjs HeroMove、loadSheet）。位置單位＝RO 精靈像素（35＝一格）。
// 都畫在人前面；臉的位置圖上已經收淡，紅、藍的光心在腰（產生器 g211-potion-fx/tools/build.py）。
import { HeroMove, loadSheet, uploadSheet } from './odin-hero-moves.mjs';
export const POTIONS = [60201, 60203], SHEET = Object.freeze({ sheet: 'potion', astc: '65605d601f79', webp: 'd8e8f99b4bd0' }), SOUND = '/ro/client/moves/potion-brave.wav?v=4bc11c1a3e81';
export const SIZE = [1024, 512], LATE = 3000, RIDE = 22, ALONE = 3; // LATE：第一次喝要先下載，超過這麼久才到就不補播；RIDE：騎著的人高多少；ALONE：平衡器第 3 級起不畫別人的
const RIDING = 0x7E80020; // Legacy StatusState.EffectState：RIDING、DRAGON1～5、WUGRIDER、MADOGEAR（Entity.js:561-569 同一組）
export const rides = who => Boolean(who._effectState & RIDING || who._allRidingState);
// 每格 [圖集 x, y, 寬, 高, 中心往右, 往下, 畫多寬, 多高]；mode 7＝跟著那個人（中心離地 40）
export const FX = Object.freeze([
  { mode: 7, x: 0, y: -40, ms: 1320, f: [[623,305,58,68,2.0,-120.2,39.2,45.9],[318,305,66,82,2.0,-110.0,44.6,55.4],[666,180,76,102,0.0,-97.9,51.3,68.9],[587,180,76,118,1.4,-88.4,51.3,79.7],[741,3,80,134,1.4,-79.0,54.0,90.5],[199,3,82,148,0.7,-70.2,55.4,99.9],[114,3,82,160,0.7,-59.4,55.4,108.0],[3,3,108,174,-8.1,-49.3,72.9,117.5],[612,3,126,136,-8.8,-21.6,85.1,91.8],[143,305,172,96,2.7,-4.1,116.1,64.8],[824,3,190,126,6.1,-15.5,128.2,85.1]] },
  { mode: 7, x: 0, y: -6, ms: 420, f: [[3,180,138,122,0.0,6.8,85.6,75.6],[285,180,148,119,0.0,5.9,91.8,73.8],[284,3,161,137,-0.3,-0.3,99.8,84.9],[3,305,137,98,0.3,6.2,84.9,60.8],[505,305,115,78,1.6,5.0,71.3,48.4],[684,305,61,54,1.6,2.5,37.8,33.5]] },
  { mode: 7, x: 0, y: -6, ms: 420, f: [[144,180,138,122,0.0,6.8,85.6,75.6],[436,180,148,119,0.0,5.9,91.8,73.8],[448,3,161,137,-0.3,-0.3,99.8,84.9],[745,180,147,102,-0.9,5.0,91.1,63.2],[387,305,115,79,1.6,4.7,71.3,49.0],[748,305,61,54,1.6,2.5,37.8,33.5]] },
]);

export function createPotionFx({ EntityManager, EffectManager, gl, tick, takesAstc, self, level = () => 0, audio = null, volume = () => 0,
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
      const fx = rides(who) ? { ...FX[kind], y: FX[kind].y + RIDE } : FX[kind], effect = new HeroMove({ fx, tex, box: SIZE, from: who, to: null, start: now });
      until.set(key, now + fx.ms); EffectManager.add(effect, { Init: { ownerAID: event.id }, Inst: { position: effect.position, renderBeforeEntities: false } }); // ownerAID：人離開就一起收掉
      if (mine && kind === 0) chime();
    }, wait = picture();
    if (wait) wait.then(show).catch(error => { until.delete(key); warn('Potion effect unavailable', error); }); else show();
    return true;
  }
  return { take, state: () => ({ loaded: Boolean(tex), playing: until.size }) };
}
