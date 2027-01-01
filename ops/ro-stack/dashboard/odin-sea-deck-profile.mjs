export const SEA_STERN = Object.freeze([
  Object.freeze([32, 35, 36, 37]),
  Object.freeze([31, 36, 32, 51]),
  Object.freeze([18, 49, 30, 51]),
]);
export const inSeaRect = (x, y, [x0, y0, x1, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
export const SEA_CORE = Object.freeze([37, 30, 61, 53]);
export const SEA_BOW = Object.freeze([
  Object.freeze([62, 36, 76, 37]),
  Object.freeze([62, 38, 81, 39]), Object.freeze([82, 38, 85, 41]),
  Object.freeze([86, 40, 89, 41]), Object.freeze([90, 41, 90, 41]),
  Object.freeze([91, 41, 92, 42]),
]);
export const SEA_FLIGHTS = Object.freeze([
  Object.freeze({ x0: 62, x1: 66.5, y0: 36, y1: 40, base: 4.02, top: 9.53, risers: 8 }),
  Object.freeze({ x0: 73.25, x1: 75.5, y0: 36, y1: 40, base: 9.47, top: 10.93, risers: 3 }),
]);
export const SEA_LANDINGS = Object.freeze([
  Object.freeze({ x0: 66.5, x1: 68.25, y0: 36, y1: 40, z0: 9.53, z1: 9.50 }),
  Object.freeze({ x0: 68.25, x1: 73.25, y0: 36, y1: 40, z0: 9.50, z1: 9.47 }),
  Object.freeze({ x0: 75.5, x1: 76, y0: 36, y1: 40, z0: 10.93, z1: 10.94 }),
]);
export const SEA_EXTENSIONS = Object.freeze([...SEA_STERN, ...SEA_BOW]);
export const SEA_HOLES = Object.freeze([Object.freeze([54, 40, 56, 43])]);
export function deckContains({ box, extensions = [], holes = [] }, x, y) {
  return (inSeaRect(x, y, box) || extensions.some(area => inSeaRect(x, y, area))) &&
    !holes.some(area => inSeaRect(x, y, area));
}
const SEA_MASK = { box: SEA_CORE, extensions: SEA_EXTENSIONS, holes: SEA_HOLES };

// Original 741-cell deck-cells.json SHA-256 d1ebef9b5519bdcc11230072c5f2867adeff9307da98ddce04e81fbcee5bdcb8
// Existing 153 heights and the 30-cell wide-bow addition, as [y, startX, z ...]. The 588 core cells keep legacy height.
const NEW_HEIGHT_ROWS = [
  [35, 32, 5.9564, 5.3157, 4.6645, 4.6645, 4.0185],
  [36, 62, 4.7087, 6.0862, 7.4637, 8.8412, 9.53, 9.5129, 9.4985, 9.4925, 9.4865, 9.4805, 9.4745, 9.9567, 10.4433, 10.93, 10.9715],
  [36, 31, 5.9564, 5.9564, 5.3157, 4.6645, 4.6645, 4.0185],
  [37, 62, 4.7087, 6.0862, 7.4637, 8.8412, 9.53, 9.5129, 9.4985, 9.4925, 9.4865, 9.4805, 9.4745, 9.9567, 10.4433, 10.93, 10.9715],
  [37, 31, 5.9564, 5.9564, 5.3157, 4.6645, 4.6645, 4.0185],
  [38, 31, 5.9564, 5.9564],
  [38, 62, 4.7087, 6.0862, 7.4637, 8.8412, 9.53, 9.5129, 9.4985, 9.4925, 9.4865, 9.4805, 9.4745, 9.9567, 10.4433, 10.93, 10.9715, 11.0316, 11.0917, 11.1521, 11.2129, 11.2738, 11.3347, 11.3955, 11.4563, 11.5171],
  [39, 31, 5.9564, 5.9564],
  [39, 62, 4.7087, 6.0862, 7.4637, 8.8412, 9.53, 9.5129, 9.4985, 9.4925, 9.4865, 9.4805, 9.4745, 9.9567, 10.4433, 10.93, 10.9715, 11.0316, 11.0917, 11.1521, 11.2129, 11.2738, 11.3347, 11.3955, 11.4563, 11.5171],
  [40, 31, 5.9564, 5.9564],
  [40, 82, 11.3347, 11.3955, 11.4563, 11.5171, 11.5779, 11.6387, 11.6995, 11.7603],
  [41, 31, 5.9564, 5.9564],
  [41, 82, 11.3347, 11.3955, 11.4563, 11.5171, 11.5779, 11.6387, 11.6995, 11.7603, 11.8212, 11.882, 11.9429],
  [42, 31, 5.9564, 5.9564],
  [42, 91, 11.882, 11.9429],
  [43, 31, 5.9564, 5.9564],
  [44, 31, 5.9564, 5.9564],
  [45, 31, 5.9564, 5.9564],
  [46, 31, 5.9564, 5.9564],
  [47, 31, 5.9564, 5.9564],
  [48, 31, 5.9564, 5.9564],
  [49, 18, 11.4408, 11.4408, 11.4408, 10.6867, 9.8377, 9.8377, 9.8377, 9.8377, 9.0177, 9.0177, 8.2832, 7.5411, 6.8055, 5.9564, 5.9564],
  [50, 18, 11.4408, 11.4408, 11.4408, 10.6867, 9.8377, 9.8377, 9.8377, 9.8377, 9.0177, 9.0177, 8.2832, 7.5411, 6.8055, 5.9564, 5.9564],
  [51, 18, 11.4408, 11.4408, 11.4408, 10.6867, 9.8377, 9.8377, 9.8377, 9.8377, 9.0177, 9.0177, 8.2832, 7.5411, 6.8055, 5.9564, 5.9564],
];
const NEW_HEIGHTS = new Map(NEW_HEIGHT_ROWS.flatMap(([y, x, ...heights]) =>
  heights.map((height, offset) => [y * 100 + x + offset, height])));
export const seaExtensionHeight = (x, y) => NEW_HEIGHTS.get(y * 100 + x) ?? null;

export function seaDeckAltitude(data) {
  const { width, height } = data;
  if (width !== 100 || height !== 100 || data.cells?.length !== width * height * 5) return data;
  // The worker may reuse a decoded GAT. Leave its original heights and flags intact.
  const cells = data.cells.slice();
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (x + y * width) * 5;
    if (!deckContains(SEA_MASK, x, y)) {
      cells[i + 4] = 1; // Legacy Altitude.TYPE.NONE
      continue;
    }
    const z = seaExtensionHeight(x, y);
    if (z !== null) {
      cells.fill(-z, i, i + 4);
      if (!(cells[i + 4] & 2)) cells[i + 4] = 10; // Walkable + snipable, same as Native unblocked cells.
    }
  }
  return { ...data, cells };
}

const isSeaMap = name => /(^|[\\/])(guild_vs3|g8lv_sea)(\.(gat|rsw))?$/i.test(name);

// The GAT records the center of each Native cell. Between centers, use the
// actual tread under the sprite, including stairs narrower than a map cell.
export function useSeaTreadHeight(Altitude, currentMap) {
  const original = Altitude.getCellHeight;
  let previous, sea = false;
  Altitude.getCellHeight = function (x, y) {
    const name = currentMap();
    if (name !== previous) { previous = name; sea = isSeaMap(name); }
    if (sea && y >= 35.5 && y < 39.5) {
      const px = x + .5;
      for (const f of SEA_FLIGHTS) {
        if (px < f.x0 || px >= f.x1) continue;
        const tread = Math.floor((px - f.x0) * f.risers / (f.x1 - f.x0)) + 1;
        return f.base + (f.top - f.base) * tread / f.risers;
      }
      for (const p of SEA_LANDINGS) {
        if (px >= p.x0 && px < p.x1) return p.z0 + (p.z1 - p.z0) * (px - p.x0) / (p.x1 - p.x0);
      }
    }
    return original.call(this, x, y);
  };
}

export function loadSeaDeckAltitude(MapLoader) {
  const load = MapLoader.prototype.load;
  MapLoader.prototype.load = function (name) {
    if (isSeaMap(name)) {
      const ondata = this.ondata;
      this.ondata = function (type, data) {
        return ondata.call(this, type, type === 'MAP_ALTITUDE' ? seaDeckAltitude(data) : data);
      };
    }
    return load.call(this, name);
  };
}
