// 小地圖上的異常氣候標示（純函式）：現在該標哪些事件、標在圖上哪裡、長什麼樣。不畫、不連線；接法寫在 docs/cloud/weather-1-news-wiring.md。
import { eventsAt } from './odin-weather-events.mjs';
import { SHOWS } from './odin-weather-spots.mjs';

export const GRADES = Object.freeze({ blue: '#4aa3ff', yellow: '#ffd43b', orange: '#ff922b', red: '#ff4d4f', wonder: '#c79bff' });
// 24×24 的線條圖示，一種現象一個
const SHAPES = Object.freeze({
  typhoon: 'M2 17c3 0 3-2 6-2s3 2 6 2 3-2 6-2M4 13c0-6 5-9 10-8 4 1 5 5 2 7-1-3-5-3-6 1', waterspout: 'M5 4h14M7 8h10M9 12h6M11 16h2M4 20c2-1 4-1 6 0s6 1 10 0', tornado: 'M4 4h16M6 8h13M9 12h8M11 16h5M12 20h2',
  sandstorm: 'M3 7h12a3 3 0 1 0-3-3M3 12h16M3 17h10a3 3 0 1 1-3 3', ashfall: 'M3 20l6-9h6l6 9zM10 8c-2-3 1-3 0-6M14 8c-1-3 2-3 1-5', thunder: 'M13 2L5 13h6l-1 9 9-13h-6z', blizzard: 'M12 2v20M3 7l18 10M21 7L3 17M9 3l3 3 3-3M9 21l3-3 3 3',
  noctiluca: 'M2 15c3 0 3-2 5-2s3 2 5 2 3-2 5-2 2 2 5 2M7 8v.01M12 5v.01M17 9v.01M2 20h20', fog: 'M4 6h16M2 10h14M8 14h14M4 18h14', dustdevil: 'M6 5h12M8 10h9M10 15h5M12 20h1', hail: 'M6 12a5 5 0 1 1 9-5 4 4 0 1 1 2 8H8M8 19v.01M12 21v.01M16 19v.01',
  aurora: 'M3 18c2-6 0-9 3-14M9 19c2-6 0-9 3-14M15 18c2-6 0-9 3-14', meteors: 'M20 3L9 14M21 10l-7 7M12 3L6 9M6 15l3 3-4 3z', eclipse: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10M12 2v2M12 20v2M2 12h2M20 12h2', bloodmoon: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M9 8v.01M14 11v.01M10 15v.01',
  rainbow: 'M2 18a10 10 0 0 1 20 0M6 18a6 6 0 0 1 12 0M10 18a2 2 0 0 1 4 0', fireflies: 'M6 7v.01M16 5v.01M12 12v.01M19 14v.01M5 17v.01M14 19v.01M9 12a3 3 0 1 0 6 0 3 3 0 0 0-6 0', mirage: 'M12 11V4M12 5c-2-2-5-1-6 1M12 5c2-2 5-1 6 1M3 12h18M12 15v5M6 16h3M15 19h4',
  heatwave: 'M6 20c-3-4 3-6 0-10s1-5 1-6M12 20c-3-4 3-6 0-10s1-5 1-6M18 20c-3-4 3-6 0-10s1-5 1-6', petals: 'M12 12c-4-2-4-7 0-9 4 2 4 7 0 9M12 12c4-2 8 1 8 5-4 2-8-1-8-5M12 12c-4-2-8 1-8 5 4 2 8-1 8-5', leaves: 'M5 19c0-9 5-14 14-14 0 9-5 14-14 14M5 19l8-8',
});
export const markIcon = kind => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${SHAPES[kind] ?? SHOWS.find(s => s.kind === kind)?.icon}"/></svg>`;

// 發布之後、解除之前都標；高峰中 pulse（要不要閃由畫的人決定）。map 給了就只回那張圖的（小地圖），不給＝全部（世界地圖）
export function marksAt(ms, map = null) {
  return eventsAt(ms, 0).current.filter(e => map === null || e.map === map).map(e => Object.freeze({ id: e.id, kind: e.kind, label: `${e.placeName} ${e.name}`, color: GRADES[e.grade], phase: e.phase, pulse: e.phase === 'peak',
    map: e.map, x: e.x, y: e.y, radius: e.radius, view: e.view, icon: markIcon(e.kind) }));
}
// 遊戲座標 → 小地圖上的點（0～1，左上角為原點；遊戲的 y 往北變大）。cells：那張圖幾格寬高
export const markPoint = ({ x, y }, cells) => ({ left: (x + 0.5) / cells.width, top: 1 - (y + 0.5) / cells.height });
// 點了標示：把觀看點交給 go（沿用現有的移動指令，由接的人給）；還沒接＝什麼都不做，回 false。事件在點下去之前就解除了也不走
export function pressMark(mark, ms, go = null) {
  if (typeof go !== 'function' || !marksAt(ms).some(m => m.id === mark.id)) return false;
  go({ map: mark.map, x: mark.view.x, y: mark.view.y }); return true;
}
