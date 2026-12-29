// G8L-211 鬼島航空（odin-ship-draw.mjs 畫我們的船）：開航以後，原廠畫死在地圖上的同一艘船不載。四座空港＝泊位那一艘（비공정）；甲板（airplane2）＝底下的船身和四塊登船鐵板（板子才收得起來），
// 還有甲板以外的東西：同一張圖上另外擺著的艙房、空地，在天上看會浮在雲裡。樓梯和木甲板照原廠。航班沒開＝整張照原廠。打包時接在 Worker 入口（scripts/gen-odin-rbl-bundle.mjs）。
import { BERTH } from './odin-ship-motion.mjs';

const DECK_OWN = /(^|[\\/])(\xba\xf1\xb0\xf8\xc1\xa4\xba\xbb\xc3\xbc|\xc3\xb6\xc6\xc702)\.rsm\s*$/i, MOORED = /(^|[\\/])\xba\xf1\xb0\xf8\xc1\xa4\.rsm\s*$/i, DECK_BOX = Object.freeze([184, 16, 266, 90]); // 비공정본체、철판02；비공정
export function bareShips(MapLoader, on) {
  const load = MapLoader.prototype.loadGroundTextures; if (!on) return;
  MapLoader.prototype.loadGroundTextures = function loadBare(world, ground, callback) {
    const name = /(^|[\\/])([\w@-]+)\.gnd$/i.exec(world?.files?.gnd ?? '')?.[2].toLowerCase(), berth = BERTH.air[name], at = m => [m.position[0] + ground.width, m.position[2] + ground.height], [x0, y0, x1, y1] = DECK_BOX, on = (x, y) => x > x0 && x < x1 && y > y0 && y < y1;
    if (berth) world.models = world.models.filter(m => !MOORED.test(m.filename) || Math.hypot(at(m)[0] - berth.x, at(m)[1] - berth.y) > 20);
    if (name === 'airplane2') {
      world.models = world.models.filter(m => !DECK_OWN.test(m.filename) && on(...at(m)));
      const { mesh, index } = ground, keep = []; for (let v = 0; v < mesh.length / 12; v += 6) if (on((mesh[v * 12] + mesh[v * 12 + 36]) / 2, (mesh[v * 12 + 2] + mesh[v * 12 + 38]) / 2)) keep.push(v); // 一個面 6 點、每點 12 個數；mesh 和 index 一一對應
      ground.mesh = new Float32Array(keep.length * 72); keep.forEach((v, i) => ground.mesh.set(mesh.subarray(v * 12, v * 12 + 72), i * 72)); ground.meshVertCount = keep.length * 6;
      if (index) { ground.index = new Uint32Array(keep.length * 6); keep.forEach((v, i) => ground.index.set(index.subarray(v, v + 6), i * 6)); }
    }
    return load.call(this, world, ground, callback);
  };
}
