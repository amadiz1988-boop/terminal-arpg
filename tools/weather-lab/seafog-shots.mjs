// 海霧要拍的圖（shoot.mjs 用）
const row = (view, time, us) => us.map(u => (u === null ? { view, time, u: 0.5, plain: true } : { view, time, u }));
export const SHOTS = {
  'day-pier': row('pier', 'day', [null, 0.2, 0.5, 0.84]), 'dawn-pier': row('pier', 'dawn', [null, 0.2, 0.5, 0.84]), 'night-pier': row('pier', 'night', [null, 0.2, 0.5, 0.84]),
  'day-top': row('top', 'day', [null, 0.2, 0.5, 0.84]), 'dawn-top': row('top', 'dawn', [null, 0.2, 0.5, 0.84]), 'night-top': row('top', 'night', [null, 0.2, 0.5, 0.84]),
  'light': [...row('light', 'day', [0.5]), ...row('light', 'dawn', [0.5]), ...row('light', 'night', [0.4, 0.5])], 'near': row('near', 'day', [0.2, 0.5, 0.84]),
  'town': [...row('town', 'day', [null, 0.5]), ...row('town', 'dawn', [0.5]), ...row('town', 'night', [0.5])],
  'level': [...[1, 3, 4].map(level => ({ view: 'town', time: 'day', u: 0.5, level })), ...[1, 3, 4].map(level => ({ view: 'pier', time: 'night', u: 0.5, level }))], 'motion': [0, 1, 2, 3].map(i => ({ view: 'town', time: 'day', u: 0.4, ms: i * 4000 })),
  'life': row('town', 'dawn', [0.08, 0.14, 0.22, 0.5, 0.76, 0.88]),
};
