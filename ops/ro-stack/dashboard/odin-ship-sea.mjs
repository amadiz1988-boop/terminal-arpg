// G8L-211 海船甲板外面的海：就是遊戲那片海（odin-sea.mjs）另開一份，只把鏡頭換成船外的那一支，不另做一種水。離開甲板全部放掉。
// 整趟都用艾爾貝塔那片外海：換到依斯魯得的座標時把位置接過去，海面不必重載、中途也不會跳一下；只在依斯魯得停妥那一刻換一次。
import { BERTH, EXTRA, LENGTH, shipPose } from './odin-ship-motion.mjs';
import { legacyView } from './odin-ship-draw.mjs';

const HOME = 'alberta';
// 這一段航程的座標要加多少才是艾爾貝塔的座標：[東, 北, 高]
export function seaShift(f, map) {
  if (map === HOME) return [0, 0, 0];
  const out = shipPose('shipOut', LENGTH.shipOut, f.from, 'ship', 0), inn = shipPose('shipIn', -EXTRA.ship, f.to, 'ship', 0), [a, b] = f.from === HOME ? [out, inn] : [inn, out], { ship } = BERTH; return [a.x - b.x, a.y - b.y, ship[HOME].water - ship[map].water];
}
export function createShipSea(open) { // open：舞台的 gfx.openSea，給它一組空的掛點，拿回一片自己叫才畫的海
  const nop = () => {}, people = { forEach: nop, render: nop }, effects = { render: nop }, frame = { prepare: nop }; let S = null;
  return {
    draw(gl, { V, proj, env, color, level, t }, f, map) {
      if (!S) { S = open({ Water: { init: nop, render: nop, g8lFull: () => true, g8lFill: nop }, EntityManager: people, EffectManager: effects, PostProcess: frame, Altitude: { getCellHeight: () => 0 }, Ground: { render: nop, g8lMesh: null } }); S.hook(); S.enter(HOME); }
      const d = seaShift(f, map), view = new Float32Array(legacyView(V.map(r => [r[0], r[1], r[2], r[3] - r[0] * d[0] - r[1] * d[1] - r[2] * d[2]])));
      frame.prepare(); S.step({ modelView: view, projection: proj, fog: { use: false, exist: false, color, near: 30, far: 380 }, env, state: { sky: true, wind: true }, level, t, programs: {} }); people.render(gl, 0, 0, 0, false); effects.render(gl, 0, 0, 0, t, false);
    },
    leave() { S?.leave(); S = null; }, diagnostics: () => S?.diagnostics() ?? null,
  };
}
