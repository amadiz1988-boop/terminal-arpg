// G8L-211 雨 R4：雨天煙囪煙（使用者 12/10：「雨天的煙應該不明顯…還是會冒煙，但不會飄太往上…不至於冒這麼大煙」）。
// 原廠對照：普隆德拉煙囪煙是 RSW 地圖特效 EF_SMOKE（effectId 44，vendor/rbl/DB/Effects/EffectTable.js:1960-2009：3D 精靈「굴뚝연기」、alphaMax 0.8、
//   往上 poszEnd 20、橫向 posxEndRand 3、10 秒一輪），由 Renderer/Map/Effects.js:56-75 在主角 25 格內 EffectManager.spam、Renderer/Effects/ThreeDEffect.js
//   render() 每幀讀 this.alphaMax（:674）、this.poszEnd（:642-662）、this.posxEnd、this.red/green/blue（:690-693）畫出來。原廠沒有天氣對煙的影響。
// 做法（原廠檔不改、外包層）：包 ThreeDEffect.prototype.render，只對煙囪煙那個精靈名的實例，在呼叫原廠 render 前暫時乘上倍率、畫完還原（實例上的值不留改動，
//   雨停倍率回 1 就完全是原廠樣子）。倍率跟著畫出來的雨量（odin-gfx-rain rampRain 漸變），雨停照雨量漸變回來。
const lerpTable = (pts, x) => {
  if (!(x > pts[0][0])) return pts[0][1];
  for (let i = 1; i < pts.length; i++) if (x <= pts[i][0]) { const [a, va] = pts[i - 1], [b, vb] = pts[i]; return va + (vb - va) * (x - a) / (b - a); }
  return pts.at(-1)[1];
};
// 雨量 → 倍率（中控定：毛毛雨 0.35 濃度 ×0.6、雨 1 ×0.35、暴雨 1.6 ×0.15；上升高度 ×0.4～0.6）。spread＝橫向散開（被雨壓低、往旁邊散）。
// night：夜裡亮度再壓（煙精靈不吃時段色，雨夜會像在發光），乘 (1 − night × 雨的程度)。
export const SMOKE = Object.freeze({
  alpha: Object.freeze([[0, 1], [0.35, 0.6], [1, 0.35], [1.6, 0.15]]),
  rise: Object.freeze([[0, 1], [0.35, 0.6], [1, 0.5], [1.6, 0.4]]),
  spread: 1.8, // 上升最低（0.4）時橫向 ×1.8，中間跟著上升比例線性
  night: 0.6,
});
// amount：這一刻畫出來的雨量；night：時段的夜（0～1）。回 null＝不用改（沒下雨）。
export function smokeLook(amount, night = 0) {
  const a = Number(amount) || 0;
  if (!(a > 0.01)) return null;
  const rise = lerpTable(SMOKE.rise, a), wet = Math.min(1, a / 0.35);
  return { alpha: lerpTable(SMOKE.alpha, a), rise, spread: 1 + (SMOKE.spread - 1) * (1 - rise) / 0.6, bright: 1 - SMOKE.night * Math.max(0, Math.min(1, Number(night) || 0)) * wet };
}
// ThreeDEffect：Legacy 類別；sprite：煙囪煙的精靈名（EffectTable[44][0].spriteName）；look()：這一幀的 smokeLook 結果或 null。
export function installSmoke({ ThreeDEffect, sprite, look }) {
  const proto = ThreeDEffect?.prototype, orig = proto?.render;
  if (typeof orig !== 'function' || !sprite) return { diagnostics: () => ({ on: false, drawn: 0 }) };
  let drawn = 0, last = null;
  proto.render = function (gl, tick) {
    const L = this.spriteName === sprite ? look() : null;
    if (!L) return orig.call(this, gl, tick);
    const keep = [this.alphaMax, this.poszEnd, this.posxEnd, this.red, this.green, this.blue];
    this.alphaMax *= L.alpha; this.poszEnd *= L.rise; this.posxEnd *= L.spread; this.red *= L.bright; this.green *= L.bright; this.blue *= L.bright;
    drawn++; last = L;
    try { return orig.call(this, gl, tick); } finally { [this.alphaMax, this.poszEnd, this.posxEnd, this.red, this.green, this.blue] = keep; }
  };
  return { diagnostics: () => ({ on: true, drawn, look: last && Object.fromEntries(Object.entries(last).map(([k, v]) => [k, +v.toFixed(2)])) }) };
}
