// Wholly synthetic, freely distributable bytes; not extracted client data.
// Binary field layout: RBL b6ee6af55cf9 Loaders/Ground.js:36-53,93-112,173-213.
export function makeGround({ width = 2, height = 2, names = ['grass.bmp'],
  tiles = [[0, 0, 1, 0, 1, 0, 0, 1, 1]], surfaces = [0, -1, 0, 0] } = {}) {
  const lightStart = 26 + names.length * 80;
  const tileStart = lightStart + 20;
  const surfaceStart = tileStart + tiles.length * 40;
  const bytes = Buffer.alloc(surfaceStart + width * height * 28);
  bytes.write('GRGN'); bytes[4] = 1; bytes[5] = 7;
  bytes.writeUInt32LE(width, 6); bytes.writeUInt32LE(height, 10); bytes.writeFloatLE(10, 14);
  bytes.writeUInt32LE(names.length, 18); bytes.writeUInt32LE(80, 22);
  names.forEach((name, i) => bytes.write(name, 26 + i * 80, 80, 'latin1'));
  [0, 8, 8, 1].forEach((v, i) => bytes.writeInt32LE(v, lightStart + i * 4));
  bytes.writeUInt32LE(tiles.length, lightStart + 16);
  tiles.forEach(([texture, ...uv], index) => {
    const p = tileStart + index * 40;
    uv.forEach((value, i) => bytes.writeFloatLE(value, p + i * 4));
    bytes.writeUInt16LE(texture, p + 32);
    // Independent nonzero ignored fields catch accidental color/light output.
    bytes.writeUInt16LE(123, p + 34); bytes.writeUInt32LE(0x80402010 + index, p + 36);
  });
  surfaces.forEach((up, index) => {
    const p = surfaceStart + index * 28;
    [10, 20, -30, 40].forEach((v, i) => bytes.writeFloatLE(v, p + i * 4));
    bytes.writeInt32LE(up, p + 16); bytes.writeInt32LE(0, p + 20); bytes.writeInt32LE(0, p + 24);
  });
  return { bytes, lightStart, tileStart, surfaceStart };
}
export function makeAltitude(width = 4, height = 4) {
  const b = Buffer.alloc(14 + width * height * 20);
  b.write('GRAT'); b[4] = 1; b[5] = 2; b.writeUInt32LE(width, 6); b.writeUInt32LE(height, 10);
  return b;
}
export const samples = [
  { map: 'synthetic_plain', tiles: [[0, 0, 1, 0, 1, 0, 0, 1, 1]], surfaces: [0, -1, 0, 0] },
  { map: 'synthetic_mirrored', tiles: [[0, 1, 0, 1, 0, 0, 0, 1, 1]], surfaces: [-9, 0, 0, 0] },
  { map: 'synthetic_rotated', tiles: [[0, 0.12345679104328156, 0, 1, 0, 1, 0, 1, 0]], surfaces: [0, 0, -1, 0] },
];
