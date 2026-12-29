// 落灰互動要拍的圖（shoot.mjs 用）。warm＝先把前幾秒走過（腳印、人影是走出來的）
const o = { time: 'day', warm: 80, n: 12 };
export const SHOTS = {
  far: [{ ...o, view: 'roof', u: 0.8, act: 'walk', n: 24 }], near: [{ ...o, view: 'near', u: 0.394, act: 'leave' }], peak: [{ ...o, view: 'roof', u: 0.55, act: 'walk', n: 24 }],
  steps: [{ ...o, view: 'near', u: 0.4, act: 'walk', touch: false }, ...[0, 1500, 3000].map(ms => ({ ...o, view: 'near', u: 0.4, act: 'walk', ms }))],
  after: [0.4, 0.55, 0.72, 0.8].map(u => ({ ...o, view: 'roof', u, act: 'walk', n: 24 })), dark: [0, 3000, 6000, 12000].map(ms => ({ ...o, view: 'street', u: 0.42, ms, act: 'walk', n: 24 })),
  shake: [-100, 150, 500, 1000].map(ms => ({ ...o, view: 'near', u: 119 / 300, ms, act: 'stand', n: 1 })), crowd: [1, 6, 12, 24].map(n => ({ ...o, view: 'plaza', u: 0.41, act: 'walk', n })),
};
