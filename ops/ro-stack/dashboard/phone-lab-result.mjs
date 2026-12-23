// G8L-211 免登入手機測試頁（phone-lab.html）的結果：怎麼從幾段量到的毫秒得出一個數字、一句結論、一行可以送出或複製的字。
// 頁面、scripts/player-crash-report.mjs --fxprobe、scripts/phone-lab-estimate.mjs 共用。
export const SCENES = Object.freeze({ rain: '世界樹夜雨抬頭', mobs: '普隆德拉野外 30 隻怪', fly: '沉浸運鏡（晴天）' });
// cool：手機 2 分鐘內會因熱降到 54% 速度（12/23 耐熱實測 20.7 → 38.1），所以一開始要 9 毫秒以內，熱了才守得住 60 格；frame：60 格的一格；hot：同一段頭尾差這麼多＝手機變熱
export const LIMIT = Object.freeze({ cool: 9, frame: 16.7, hot: 1.1 });
const round = (v, k = 10) => Math.round(v * k) / k;
export const mid = list => { const s = [...list].sort((a, b) => a - b), n = s.length; return n ? (s[(n - 1) >> 1] + s[n >> 1]) / 2 : NaN; };
// takes：{ 場景: [{ ms: [每一小塊的整格], main: [每一小塊的主程式] }, …照量的先後] }。每一輪走的是同一段，第 k 小塊畫的東西都一樣：
// 別的程式插隊、系統忽然忙只會讓它變久，所以同一塊取各輪最快的那次，再把各塊平均
const fastest = (list, k) => { const n = list[0][k].length; let sum = 0; for (let i = 0; i < n; i++) sum += Math.min(...list.map(x => x[k][i])); return sum / n; };
// heat：夜雨開頭量幾輪、最後再量同樣幾輪，橫跨整趟；後半是前半的幾倍
export function judge(takes) {
  const rows = Object.keys(SCENES).filter(id => takes[id]?.length).map(id => ({ id, ms: round(fastest(takes[id], 'ms')), main: round(fastest(takes[id], 'main')) })), half = takes.rain.length / 2;
  return { rows, heat: round(fastest(takes.rain.slice(half), 'ms') / Math.max(0.01, fastest(takes.rain.slice(0, half), 'ms')), 100) };
}
export const worst = r => r.rows.reduce((a, b) => (b.ms > a.ms ? b : a));
export const word = r => { const ms = worst(r).ms; return ms <= LIMIT.cool ? '順' : ms <= LIMIT.frame ? '勉強' : '不順'; };
export const isHot = r => r.heat > LIMIT.hot;
export function sentence(r) {
  const w = worst(r), why = { 順: '手機變熱也守得住一秒 60 格', 勉強: '剛開始順，手機變熱就會掉格', 不順: '一開始就到不了一秒 60 格' }[word(r)];
  return `${word(r)}：最重的是「${SCENES[w.id]}」，每格 ${w.ms} 毫秒，${why}`;
}
// 一行結果，只用收件入口允許的字（odin-hunt-diary.mjs WORDS.fx）：L|舞台檔版本|畫布|變熱幾倍|場景:整格/主程式|…
export const encode = r => ['L', r.version, r.px, r.heat, ...r.rows.map(x => `${x.id}:${x.ms}/${x.main}`)].join('|');
export function decode(text) { // 不是這一頁的結果就回 null
  const [mark, version, px, heat, ...rest] = String(text ?? '').trim().split('|'); if (mark !== 'L' || !(Number(heat) > 0)) return null;
  const rows = rest.map(x => /^(\w+):([\d.]+)\/([\d.]+)$/.exec(x)).filter(m => m && Object.hasOwn(SCENES, m[1])).map(([, id, ms, main]) => ({ id, ms: +ms, main: +main }));
  return rows.length ? { version, px, rows, heat: Number(heat) } : null;
}
export const explain = r => [`免登入測試頁（舞台檔 ${r.version}、畫布 ${r.px}）${sentence(r)}${isHot(r) ? `（手機變熱，最後是一開始的 ${r.heat} 倍，這次不準）` : ''}`, ...r.rows.map(x => `${SCENES[x.id]}：整格 ${x.ms}、主程式 ${x.main} 毫秒`)];
