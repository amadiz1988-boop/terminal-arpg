// G8L-211 奧丁之擊：13 張星雲（使用者 12/22 R35、R36「都用 不用挑」）：七張 NASA 原圖完全不調色＋六張離線調好主色（極光、血月、深海、黃金、櫻紅、幽紫）。圖與參數由 g211-odin-strike demo/nebulae.py 產生，執行時不調色。
// from 原圖是哪一張；soft 0＝霧直接用原色原紋路、1＝霧柔一點（gain 霧的亮度倍率、tint 霧底的顏色）；tone 光縫與邊緣光的顏色（該張的亮部色）；zoom 霧取中央多大一塊（不露出圓邊）；aim 圖的中心對準角色（獅子星雲的圓環剛好圍住人）
export const NEBULAE = Object.freeze([
  { name: 'cathead', from: 'cathead', soft: 0, gain: 1, tint: [0, 0, 0], tone: [1.0, 0.71, 0.63], zoom: 0.68 },
  { name: 'cliffs', from: 'cliffs', soft: 0, gain: 1, tint: [0, 0, 0], tone: [1.0, 0.75, 0.58], zoom: 0.68 },
  { name: 'tarantula', from: 'tarantula', soft: 0, gain: 1, tint: [0, 0, 0], tone: [1.0, 0.86, 0.81], zoom: 0.68 },
  { name: 'pillars', from: 'pillars', soft: 0, gain: 1, tint: [0, 0, 0], tone: [1.0, 0.82, 0.5], zoom: 0.66 },
  { name: 'lion', from: 'lion', soft: 0, gain: 1, tint: [0, 0, 0], tone: [1.0, 0.73, 0.89], zoom: 0.6, aim: true },
  { name: 'trifid', from: 'trifid', soft: 0, gain: 1, tint: [0, 0, 0], tone: [1.0, 0.8, 0.7], zoom: 0.68 },
  { name: 'yso', from: 'yso', soft: 0, gain: 1, tint: [0, 0, 0], tone: [0.68, 0.78, 1.0], zoom: 0.66 },
  { name: 'aurora', from: 'trifid', soft: 1, gain: 1.07, tint: [0.041, 0.108, 0.132], tone: [0.64, 1.0, 0.75], zoom: 0.68 },
  { name: 'bloodmoon', from: 'tarantula', soft: 1, gain: 0.81, tint: [0.149, 0.031, 0.035], tone: [1.0, 0.73, 0.42], zoom: 0.68 },
  { name: 'deepsea', from: 'cathead', soft: 1, gain: 1.05, tint: [0.02, 0.087, 0.146], tone: [0.7, 0.96, 1.0], zoom: 0.68 },
  { name: 'gold', from: 'pillars', soft: 1, gain: 0.88, tint: [0.089, 0.08, 0.06], tone: [1.0, 0.89, 0.51], zoom: 0.66 },
  { name: 'sakura', from: 'cliffs', soft: 1, gain: 0.77, tint: [0.11, 0.037, 0.122], tone: [1.0, 0.7, 0.78], zoom: 0.68 },
  { name: 'violet', from: 'yso', soft: 1, gain: 0.73, tint: [0.079, 0.047, 0.168], tone: [0.81, 0.73, 1.0], zoom: 0.66 },
].map(Object.freeze));

// 洗牌輪流：全部出過一輪才重複；同一張原圖的原色與調色不連續出現（跨輪也算）。回傳 next()
export function nebulaBag(list, rnd) {
  let bag = [], last = null; const kin = (a, b) => a !== null && (a.name === b.name || (a.from ?? a.name) === (b.from ?? b.name));
  const deal = () => { for (let tries = 0; tries < 60; tries++) { const rest = [...list], out = []; let prev = last; while (rest.length) { const ok = rest.filter(n => !kin(prev, n)); if (!ok.length) break; prev = ok[Math.floor(rnd() * ok.length)]; out.push(prev); rest.splice(rest.indexOf(prev), 1); } if (!rest.length) return out; } return [...list]; }; // 排不出來（只給一、兩張時）就照原順序
  return () => { if (!bag.length) bag = deal(); last = bag.shift() ?? null; return last; };
}
