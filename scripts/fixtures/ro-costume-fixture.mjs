// G8L-211 W-ASSET test fixtures: tiny synthetic ACT / SPR / Lua 5.1 byte code
// written into a directory that mirrors GRF entry paths. No client bytes.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const B = '\\';
export const grfPath = (...parts) => ['data', ...parts].join(B);
const put = (root, path, bytes) => {
  const file = join(root, ...path.split(B));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, bytes);
};

// SPR 2.0, raw indexed frames, 256-colour palette. Each frame is a solid
// rectangle of palette index 1 (colour `rgb`).
export function sprBytes(frames, rgb = [200, 40, 40]) {
  const parts = [Buffer.from([0x53, 0x50, 0x00, 0x02])];
  const counts = Buffer.alloc(4);
  counts.writeUInt16LE(frames.length, 0);
  parts.push(counts);
  for (const { width, height } of frames) {
    const head = Buffer.alloc(4);
    head.writeUInt16LE(width, 0);
    head.writeUInt16LE(height, 2);
    parts.push(head, Buffer.alloc(width * height, 1));
  }
  const palette = Buffer.alloc(1024);
  palette.set([...rgb, 0], 4);
  parts.push(palette);
  return Buffer.concat(parts);
}

// ACT 2.3: `actions` = [{ frames: [{ layers: [{x,y,sprite}], anchor: [x,y] }] }].
export function actBytes(actions) {
  const out = [];
  const i32 = (v) => { const b = Buffer.alloc(4); b.writeInt32LE(v); out.push(b); };
  const f32 = (v) => { const b = Buffer.alloc(4); b.writeFloatLE(v); out.push(b); };
  const head = Buffer.alloc(16);
  head.write('AC', 0, 'ascii');
  head[2] = 3;
  head[3] = 2;
  head.writeUInt16LE(actions.length, 4);
  out.push(head);
  for (const action of actions) {
    i32(action.frames.length);
    for (const frame of action.frames) {
      out.push(Buffer.alloc(32));
      i32(frame.layers.length);
      for (const layer of frame.layers) {
        i32(layer.x ?? 0); i32(layer.y ?? 0); i32(layer.sprite); i32(0);
        out.push(Buffer.from([255, 255, 255, 255]));
        f32(1); i32(0); i32(0);
      }
      i32(-1);
      const anchors = frame.anchor ? [frame.anchor] : [];
      i32(anchors.length);
      for (const [x, y] of anchors) { out.push(Buffer.alloc(4)); i32(x); i32(y); i32(0); }
    }
  }
  i32(0);
  for (const action of actions) f32((action.delay ?? 100) / 25);
  return Buffer.concat(out);
}

// Lua 5.1 byte code for one main chunk. `code` uses opcode names.
const OPS = { MOVE: 0, LOADK: 1, LOADBOOL: 2, LOADNIL: 3, GETGLOBAL: 5, GETTABLE: 6,
  SETGLOBAL: 7, SETTABLE: 9, NEWTABLE: 10, JMP: 22, CALL: 28, RETURN: 30, SETLIST: 34, CLOSURE: 36 };
export const ABC = (op, a, b, c) => (OPS[op] | (a << 6) | (c << 14) | (b << 23)) >>> 0;
export const ABx = (op, a, bx) => (OPS[op] | (a << 6) | (bx << 14)) >>> 0;
export const K = (index) => 0x100 | index;
export function luaChunk(constants, code) {
  const out = [Buffer.from([0x1b, 0x4c, 0x75, 0x61, 0x51, 0, 1, 4, 4, 4, 8, 0])];
  const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v); out.push(b); };
  const str = (s) => {
    if (s === null) return u32(0);
    const raw = Buffer.from(s, 'latin1');
    u32(raw.length + 1); out.push(raw, Buffer.from([0]));
  };
  str('=fixture'); u32(0); u32(0); out.push(Buffer.from([0, 0, 2, 20]));
  u32(code.length); code.forEach(u32);
  u32(constants.length);
  for (const c of constants) {
    if (typeof c === 'number') { out.push(Buffer.from([3])); const b = Buffer.alloc(8); b.writeDoubleLE(c); out.push(b); }
    else { out.push(Buffer.from([4])); str(c); }
  }
  u32(0); u32(0); u32(0); u32(0);
  return Buffer.concat(out);
}

// NAME = { [k1]=v1, ... } with literal keys/values.
export function luaTable(name, pairs) {
  const constants = [name];
  const code = [ABC('NEWTABLE', 0, 0, 0)];
  for (const [key, value] of pairs) {
    constants.push(key, value);
    code.push(ABC('SETTABLE', 0, K(constants.length - 2), K(constants.length - 1)));
  }
  code.push(ABx('SETGLOBAL', 0, 0), ABC('RETURN', 0, 1, 0));
  return luaChunk(constants, code);
}

// NAME = { [IDS.KEY]=value, ... }: cross-file constant keys (GETGLOBAL+GETTABLE).
// `list` = [LISTNAME, values] adds LISTNAME = { v1, v2, ... } (LOADK+SETLIST)
// in the same chunk, like the client's spriterobename.lub RobeTopLayer.
export function luaNameTable(name, ids, pairs, list = null) {
  const constants = [name, ids];
  const code = [ABC('NEWTABLE', 0, 0, 0)];
  for (const [key, value] of pairs) {
    constants.push(key, value);
    code.push(ABx('GETGLOBAL', 1, 1), ABC('GETTABLE', 1, 1, K(constants.length - 2)),
      ABC('SETTABLE', 0, 1, K(constants.length - 1)));
  }
  code.push(ABx('SETGLOBAL', 0, 0));
  if (list) {
    const [listName, values] = list;
    constants.push(listName);
    const nameIndex = constants.length - 1;
    code.push(ABC('NEWTABLE', 0, values.length, 0));
    values.forEach((value, i) => { constants.push(value); code.push(ABx('LOADK', i + 1, constants.length - 1)); });
    code.push(ABC('SETLIST', 0, values.length, 1), ABx('SETGLOBAL', 0, nameIndex));
  }
  code.push(ABC('RETURN', 0, 1, 0));
  return luaChunk(constants, code);
}

// NAME = { v1, v2, ... } via LOADK + SETLIST.
export function luaList(name, values) {
  const constants = [name, ...values];
  const code = [ABC('NEWTABLE', 0, values.length, 0)];
  values.forEach((_, i) => code.push(ABx('LOADK', i + 1, i + 1)));
  code.push(ABC('SETLIST', 0, values.length, 1), ABx('SETGLOBAL', 0, 0), ABC('RETURN', 0, 1, 0));
  return luaChunk(constants, code);
}

export const DATAINFO = ['luafiles514', 'lua files', 'datainfo'];
const ACTIONS = 40;

// One accessory / robe sprite: 40 actions (stand..attack groups), frame
// counts vary by group, a negative marker layer splits back/front when
// `split` is set.
export function spriteSet({ split = false, wide = false, frames = { 0: 3, 8: 4, 16: 3, 32: 2 } } = {}) {
  const sprFrames = [{ width: wide ? 140 : 12, height: 10 }, { width: 6, height: 6 }];
  const actions = [];
  for (let a = 0; a < ACTIONS; a += 1) {
    const group = Math.floor(a / 8) * 8;
    const count = frames[group] ?? 1;
    const dir = a % 8;
    actions.push({ delay: 100 + group, frames: Array.from({ length: count }, (_, f) => ({
      layers: split
        ? [{ x: -4, y: -60, sprite: 1 }, { sprite: -1 }, { x: dir, y: -70 + f, sprite: 0 }]
        : [{ x: dir, y: -70 + f, sprite: 0 }],
      anchor: [dir - 4, -60 - f],
    })) });
  }
  return { act: actBytes(actions), spr: sprBytes(sprFrames) };
}

export function writeFixture(root, { headViews = { 1: '_a', 2: '_b', 3: '_c' }, robeViews = { 7: 'robea', 8: 'robeb' },
  topLayer = [8], badLua = false } = {}) {
  const ids = Object.keys(headViews).map((v) => [`ACCESSORY_V${v}`, Number(v)]);
  put(root, grfPath(...DATAINFO, 'accessoryid.lub'), luaTable('ACCESSORY_IDs', ids));
  put(root, grfPath(...DATAINFO, 'accname.lub'), badLua
    ? luaChunk(['print'], [ABx('GETGLOBAL', 0, 0), ABC('CALL', 0, 1, 1), ABC('RETURN', 0, 1, 0)])
    : luaNameTable('AccNameTable', 'ACCESSORY_IDs', Object.entries(headViews).map(([v, n]) => [`ACCESSORY_V${v}`, n])));
  const robeIds = Object.keys(robeViews).map((v) => [`ROBE_V${v}`, Number(v)]);
  put(root, grfPath(...DATAINFO, 'spriterobeid.lub'), luaTable('SPRITE_ROBE_IDs', robeIds));
  put(root, grfPath(...DATAINFO, 'spriterobename.lub'), luaNameTable('RobeNameTable', 'SPRITE_ROBE_IDs',
    Object.entries(robeViews).map(([v, n]) => [`ROBE_V${v}`, n]), ['RobeTopLayer', topLayer]));
  for (const [view, name] of Object.entries(headViews))
    for (const sex of ['남', '여']) {
      const set = spriteSet({ split: view === '1', wide: false });
      put(root, grfPath('sprite', '악세사리', sex, `${sex}${name}.act`), set.act);
      put(root, grfPath('sprite', '악세사리', sex, `${sex}${name}.spr`), set.spr);
    }
  // robea: per-job SPR next to each ACT; robeb: only the shared
  // 로브\<name>\<name>.spr (how most client robes ship).
  for (const name of Object.values(robeViews))
    for (const sex of ['남', '여']) {
      const set = spriteSet({ wide: name === 'robeb' });
      put(root, grfPath('sprite', '로브', name, sex, `초보자_${sex}.act`), set.act);
      if (name === 'robeb') put(root, grfPath('sprite', '로브', name, `${name}.spr`), set.spr);
      else put(root, grfPath('sprite', '로브', name, sex, `초보자_${sex}.spr`), set.spr);
    }
  for (const sex of ['남', '여']) {
    const body = spriteSet({ frames: { 0: 1, 8: 8, 16: 1, 32: 2 } });
    put(root, grfPath('sprite', '인간족', '몸통', sex, `초보자_${sex}.act`), body.act);
    put(root, grfPath('sprite', '인간족', '몸통', sex, `초보자_${sex}.spr`), body.spr);
    put(root, grfPath('sprite', '인간족', '머리통', sex, `1_${sex}.act`), body.act);
    put(root, grfPath('sprite', '인간족', '머리통', sex, `1_${sex}.spr`), body.spr);
  }
}
