// 濃霧互動要拍的圖（shoot.mjs 用）。warm＝先把前幾秒走過（洞是走出來的）；ms 挑燈塔正好掃到人的那一刻
const o = { u: 0.5, warm: 12, n: 12 };
export const SHOTS = {
  far: [{ ...o, n: 24, view: 'pier', time: 'dawn', act: 'walk', ms: 5000 }], near: [{ ...o, view: 'near', time: 'day', act: 'walk', ms: 5000 }], peak: [{ ...o, view: 'giant', time: 'night', act: 'light', n: 8, ms: 7500 }],
  trail: [0, 1500, 3000, 4500].map(ms => ({ ...o, n: 1, view: 'far', time: 'day', act: 'walk', ms: 5000 + ms })), walk: [{ ...o, view: 'near', time: 'day', act: 'walk', ms: 5000, touch: false }, ...[0, 1200, 2400].map(ms => ({ ...o, view: 'near', time: 'day', act: 'walk', ms: 5000 + ms }))],
  wait: [1, 3.5, 5, 9].map(warm => ({ ...o, warm, view: 'near', time: 'day', act: 'stand' })), crowd: [1, 6, 12, 24].map(n => ({ ...o, n, view: 'far', time: 'day', act: 'stand', warm: 2 })),
  sweep: [-600, -250, 0, 250].map(d => ({ ...o, view: 'giant', time: 'night', act: 'light', n: 8, ms: 7500 + d })), emote: [0, 1000, 2000, 3000].map(ms => ({ ...o, n: 24, view: 'far', time: 'night', act: 'stand', warm: 1, ms })),
};
