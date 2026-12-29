// 火山灰要拍的圖（shoot.mjs 用）
const row = (view, time, us) => us.map(u => (u === null ? { view, time, u: 0.5, plain: true } : { view, time, u }));
const FLASH = 33060; // 這一刻剛好有一道閃電（ashFlash 算的）
export const SHOTS = {
  ...Object.fromEntries(['far', 'near', 'top'].flatMap(v => ['day', 'night'].map(t => [`${t}-${v}`, row(v, t, [null, 0.12, 0.5, 0.86])]))),
  'dawn-far': row('far', 'dawn', [null, 0.12, 0.5, 0.86]), 'veins': [...row('veins', 'day', [null, 0.3, 0.5]), ...row('veins', 'night', [0.5])], 'only': [...row('only', 'day', [null, 0.5]), ...row('only', 'night', [0.5])],
  'close': row('close', 'day', [null, 0.3, 0.62, 0.9]), 'life': row('near', 'day', [0.04, 0.12, 0.25, 0.5, 0.74, 0.84]), 'motion': [0, 1, 2, 3].map(i => ({ view: 'near', time: 'day', u: 0.45, ms: i * 2500 })),
  'level': [1, 2, 3, 4].map(level => ({ view: 'near', time: 'day', u: 0.5, level })), 'flash': [-0.05, 0.08, 0.2, 0.34].map(t => ({ view: 'near', time: 'night', u: 0.4, ms: FLASH + t * 1000 })), 'sun': row('sun', 'dawn', [null, 0.25, 0.5]),
};
