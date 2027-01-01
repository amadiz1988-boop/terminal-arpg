export const SEA_FRAME = Object.freeze({ at: Object.freeze([41, 42, -1.4]), scale: 1.35, resolution: 512 });
const STRIDE = 28;
// UV island on the existing lower deck, sampled in sea.707a1f9335e4c4c9.bin.gz.
const WOOD_UV = [[46030, 1180], [47250, 1180], [47250, 1650], [46030, 1650]];
const QUAD = [0, 1, 2, 0, 2, 3];

export function stairTreads({ x0, x1, y0, y1, base, top, risers }) {
  const dx = (x1 - x0) / risers, dz = (top - base) / risers;
  return Array.from({ length: risers }, (_, i) => ({
    left: x0 + dx * i, right: i + 1 === risers ? x1 : x0 + dx * (i + 1),
    y0, y1, z: i + 1 === risers ? top : base + dz * (i + 1), below: base + dz * i,
  }));
}

export function appendSeaStairs(data, geo, stairs, landings) {
  if (stairs.length === 0) return { data, geo };
  if (geo.stride !== STRIDE || geo.groups.length !== 2) throw Error('Unexpected sea hull layout');
  const faces = [];
  for (const flight of stairs) for (const { left, right, y0, y1, z, below } of stairTreads(flight)) {
    faces.push({ points: [[left,y0,z],[right,y0,z],[right,y1,z],[left,y1,z]], normal: [0,0,127], tangent: [127,0,0] });
    if (z === below) continue;
    faces.push({ points: [[left,y1,below],[left,y0,below],[left,y0,z],[left,y1,z]], normal: [-127,0,0], tangent: [0,127,0] });
    faces.push({ points: [[left,y0,flight.base],[right,y0,flight.base],[right,y0,z],[left,y0,z]], normal: [0,-127,0], tangent: [127,0,0] });
    faces.push({ points: [[right,y1,flight.base],[left,y1,flight.base],[left,y1,z],[right,y1,z]], normal: [0,127,0], tangent: [-127,0,0] });
  }
  for (const landing of landings) {
    const { x0, x1, y0, y1, z0, z1 } = landing;
    faces.push({ points: [[x0,y0,z0],[x1,y0,z1],[x1,y1,z1],[x0,y1,z0]], normal: [0,0,127], tangent: [127,0,0] });
  }
  const verts = geo.verts + faces.length * 4, count = geo.count + faces.length * 6;
  const at = verts * STRIDE, wide = geo.wide || verts > 65535, Index = wide ? Uint32Array : Uint16Array;
  const next = new ArrayBuffer(at + count * Index.BYTES_PER_ELEMENT), out = new DataView(next);
  new Uint8Array(next, 0, geo.verts * STRIDE).set(new Uint8Array(data, 0, geo.verts * STRIDE));
  const old = new (geo.wide ? Uint32Array : Uint16Array)(data, geo.at, geo.count), indices = new Index(next, at);
  const hull = geo.groups[0], stairsCount = faces.length * 6;
  indices.set(old.subarray(0, hull)); indices.set(old.subarray(hull), hull + stairsCount);
  for (const [i, { points, normal, tangent }] of faces.entries()) {
    const first = geo.verts + i * 4;
    for (const [j, point] of points.entries()) {
      const offset = (first + j) * STRIDE;
      point.forEach((v, k) => {
        const q = Math.round((v - SEA_FRAME.at[k]) * SEA_FRAME.resolution / SEA_FRAME.scale);
        if (q < -32768 || q > 32767) throw Error('Sea stair outside mesh range');
        out.setInt16(offset + k * 2, q, true);
      });
      normal.forEach((v, k) => { out.setInt8(offset + 8 + k, v); out.setInt8(offset + 16 + k, v); });
      tangent.forEach((v, k) => out.setInt8(offset + 12 + k, v));
      out.setInt8(offset + 11, 83); out.setUint8(offset + 15, 197); out.setInt8(offset + 19, 127);
      WOOD_UV[j].forEach((v, k) => out.setUint16(offset + 20 + 2 * k, v, true));
      out.setInt16(offset + 24, -32000, true); out.setInt16(offset + 26, -32000, true);
    }
    indices.set(QUAD.map(j => first + j), hull + i * 6);
  }
  return { data: next, geo: { ...geo, at, verts, count, wide, groups: [hull + stairsCount, geo.groups[1]] } };
}
