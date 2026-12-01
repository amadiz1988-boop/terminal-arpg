// Wholly synthetic, freely distributable bytes; not extracted client data.
// Binary layouts: RBL 00018f7 Loaders/Ground.js:36-53,93-135,146-213 (GND 1.7) and Loaders/World.js:88-190 (RSW).

// lights: [{ shadow: 64 bytes, glow: 192 bytes }]; tiles: [{ uv: 8 floats, texture, light, color: [b, g, r, a] }];
// surfaces: [{ up, front, right, heights }], south row first as the file has them. names: the texture table, each name in nameLength bytes
// (Loaders/Ground.js:93-111 reads the count and the length from the file; client grounds use 80).
export function makeLitGround({ width, height, names = ['grass.bmp'], nameLength = 80, lights, tiles, surfaces }) {
  const lightStart = 26 + names.length * nameLength + 16, tileStart = lightStart + lights.length * 256 + 4;
  const surfaceStart = tileStart + tiles.length * 40, bytes = Buffer.alloc(surfaceStart + width * height * 28);
  bytes.write('GRGN'); bytes[4] = 1; bytes[5] = 7;
  bytes.writeUInt32LE(width, 6); bytes.writeUInt32LE(height, 10); bytes.writeFloatLE(10, 14);
  bytes.writeUInt32LE(names.length, 18); bytes.writeUInt32LE(nameLength, 22);
  names.forEach((name, i) => bytes.write(name, 26 + i * nameLength, nameLength, 'latin1'));
  [lights.length, 8, 8, 1].forEach((v, i) => bytes.writeInt32LE(v, lightStart - 16 + i * 4));
  lights.forEach(({ shadow, glow }, i) => { bytes.set(shadow, lightStart + i * 256); bytes.set(glow, lightStart + i * 256 + 64); });
  bytes.writeUInt32LE(tiles.length, tileStart - 4);
  tiles.forEach(({ uv = [0, 1, 0, 1, 0, 0, 1, 1], texture = 0, light, color }, i) => {
    const p = tileStart + i * 40;
    uv.forEach((value, k) => bytes.writeFloatLE(value, p + k * 4));
    bytes.writeUInt16LE(texture, p + 32); bytes.writeUInt16LE(light, p + 34); bytes.set(color, p + 36);
  });
  surfaces.forEach(({ up, front = -1, right = -1, heights = [0, 0, 0, 0] }, i) => {
    const p = surfaceStart + i * 28;
    heights.forEach((v, k) => bytes.writeFloatLE(v, p + k * 4));
    bytes.writeInt32LE(up, p + 16); bytes.writeInt32LE(front, p + 20); bytes.writeInt32LE(right, p + 24);
  });
  return bytes;
}

// version: [major, minor]. light is written only where that version has it (1.5: direction and colours, 1.7: opacity).
export function makeWorld({ version = [2, 1], build = 0, light = {}, tail = true } = {}) {
  const v = version[0] + version[1] / 10, parts = [Buffer.from('GRSW'), Buffer.from(version)];
  const int = (n) => { const b = Buffer.alloc(4); b.writeInt32LE(n); return b; };
  const float = (n) => { const b = Buffer.alloc(4); b.writeFloatLE(n); return b; };
  if (v >= 2.5) parts.push(int(build));
  if (v >= 2.2) parts.push(Buffer.from([7]));
  parts.push(Buffer.alloc(120, 0x41));
  if (v >= 1.4) parts.push(Buffer.alloc(40, 0x42));
  if (v < 2.6) {
    if (v >= 1.3) parts.push(float(3));
    if (v >= 1.8) parts.push(int(2), float(4), float(5), float(6));
    if (v >= 1.9) parts.push(int(9));
  }
  if (v >= 1.5) {
    parts.push(int(light.longitude), int(light.latitude), ...light.diffuse.map(float), ...light.ambient.map(float));
    if (v >= 1.7) parts.push(float(light.opacity));
  }
  // What follows the light: the ground bounds (1.6) and an empty object list. tail: false stops right after the light.
  if (tail) { if (v >= 1.6) parts.push(int(-1), int(1), int(-2), int(2)); parts.push(int(0)); }
  return Buffer.concat(parts);
}

// A 12x12 ground whose every light feature is somewhere on it, from one seed and no hand-picked pixel.
export function litScene(seed = 1) {
  let state = seed >>> 0;
  const next = (n) => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return Math.floor(state / 2 ** 32 * n); };
  const width = 12, height = 12, lights = [];
  for (let id = 0; id < 40; id += 1) {
    const kind = id % 5, base = next(200), slope = next(8), tint = [next(96), next(96), next(96)], shadow = [], glow = [];
    for (let j = 0; j < 8; j += 1) for (let i = 0; i < 8; i += 1) {
      // 0: lit and flat; 1: gradient shadow; 2: flat glow on a posterize step; 3: glow gradient across steps; 4: noise.
      shadow.push(kind === 0 ? 255 : kind === 4 ? next(256) : Math.min(255, base + (i + j) * slope));
      const lit = kind === 2 ? [32, 48, 16] : kind === 3 ? tint.map((c, k) => Math.min(255, c + i * (5 + k) + j * 3)) : kind === 4 ? [next(120), next(120), next(120)] : [0, 0, 0];
      glow.push(...lit);
    }
    lights.push({ shadow, glow });
  }
  const tiles = [], surfaces = [];
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const hole = (x === 4 && y === 5) || (x === 9 && y === 2);
    if (hole) { surfaces.push({ up: -1 }); continue; }
    const pick = next(10);
    // BGRA as the file stores it: mostly white, some tinted, a few translucent and one fully clear.
    const color = pick < 5 ? [255, 255, 255, 255] : pick < 8 ? [next(256), next(256), next(256), 255] : pick < 9 ? [200, 180, 160, 96 + next(100)] : [255, 255, 255, 0];
    // Two surfaces in ten share a light with an earlier one, as real maps do.
    surfaces.push({ up: tiles.length, front: tiles.length, right: tiles.length });
    tiles.push({ light: next(10) < 2 ? next(8) : (x * 7 + y * 13 + next(3)) % lights.length, color });
  }
  return { width, height, lights, tiles, surfaces };
}

// G8L-211 Q1b: litScene(seed) with heights, so the top surfaces face every way (Loaders/Ground.js:209 heights, :350-413 normals).
// A hill and a valley of sines, one row of cliffs, a flat plateau, and a few corners nudged at random; holes and the map edges stay where litScene has them.
// GND heights grow downwards in Legacy's world (a flat floor's normal is (0,-1,0)); the values only need to be varied, not realistic.
export function slopedScene(seed = 1, { amplitude = 30 } = {}) {
  const scene = litScene(seed);
  let state = (seed * 2654435761) >>> 0;
  const next = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 2 ** 32; };
  const { width } = scene;
  const at = (x, y) => {
    if (x >= 7 && y >= 7 && x <= 9 && y <= 9) return -40;
    const cliff = y === 3 ? 60 : 0;
    return Math.round(amplitude * Math.sin(x * 0.9 + seed) * Math.cos(y * 0.7 - seed) + cliff + (next() - 0.5) * 6);
  };
  scene.surfaces.forEach((surface, i) => {
    const x = i % width, y = Math.floor(i / width);
    // Corner order of the file: [0] (x,y), [1] (x+1,y), [2] (x,y+1), [3] (x+1,y+1) (Loaders/Ground.js:357-368).
    surface.heights = [at(x, y), at(x + 1, y), at(x, y + 1), at(x + 1, y + 1)];
  });
  return scene;
}
