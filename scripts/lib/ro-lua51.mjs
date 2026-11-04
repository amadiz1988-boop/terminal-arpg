// G8L-211 W-ASSET: standard little-endian Lua 5.1 byte code reader plus a
// table-construction-only interpreter for the client's datainfo tables
// (accessoryid/accname, spriterobeid/spriterobename).
//
// The interpreter executes only LOADK, LOADBOOL, LOADNIL, MOVE, NEWTABLE,
// SETTABLE, SETLIST, GETGLOBAL, SETGLOBAL, GETTABLE and RETURN. Any other
// opcode (CALL, CLOSURE, JMP, comparisons, arithmetic, ...) fails the whole
// file with the opcode name and position: the caller gets no partial globals.
// Strings stay raw bytes (latin1 JS strings) until a caller decodes them.

const OPCODES = [
  'MOVE', 'LOADK', 'LOADBOOL', 'LOADNIL', 'GETUPVAL', 'GETGLOBAL', 'GETTABLE',
  'SETGLOBAL', 'SETUPVAL', 'SETTABLE', 'NEWTABLE', 'SELF', 'ADD', 'SUB', 'MUL',
  'DIV', 'MOD', 'POW', 'UNM', 'NOT', 'LEN', 'CONCAT', 'JMP', 'EQ', 'LT', 'LE',
  'TEST', 'TESTSET', 'CALL', 'TAILCALL', 'RETURN', 'FORLOOP', 'FORPREP',
  'TFORLOOP', 'SETLIST', 'CLOSE', 'CLOSURE', 'VARARG',
];
const FIELDS_PER_FLUSH = 50;

export class LuaUnsupportedError extends Error {
  constructor(opcode, path, pc) {
    super(`LUA_UNSUPPORTED_OPCODE ${opcode} at ${path}:${pc}`);
    this.opcode = opcode;
    this.path = path;
    this.pc = pc;
  }
}

export function parseLua51(input) {
  const bytes = Buffer.from(input);
  let offset = 0;
  const take = (length) => {
    if (offset + length > bytes.length) throw new Error('Lua byte碼長度不足');
    const value = bytes.subarray(offset, offset + length);
    offset += length;
    return value;
  };
  const byte = () => take(1)[0];
  if (take(4).toString('binary') !== '\x1bLua') throw new Error('不是 Lua byte碼');
  const version = byte();
  const format = byte();
  const littleEndian = byte() === 1;
  const intSize = byte();
  const sizeTSize = byte();
  const instructionSize = byte();
  const numberSize = byte();
  byte();
  if (version !== 0x51 || format !== 0 || !littleEndian)
    throw new Error('目前只支援標準 little-endian Lua 5.1 byte碼');
  if (intSize !== 4 || instructionSize !== 4 || numberSize !== 8)
    throw new Error('不支援的 Lua 5.1 數值尺寸');
  const unsigned = (size) => {
    let value = 0n;
    const raw = take(size);
    for (let index = 0; index < size; index += 1)
      value |= BigInt(raw[index]) << BigInt(index * 8);
    return Number(value);
  };
  const integer = () => unsigned(intSize);
  const luaString = () => {
    const length = unsigned(sizeTSize);
    if (!length) return null;
    const value = take(length - 1).toString('latin1');
    take(1);
    return value;
  };
  function prototype(path) {
    const source = luaString();
    integer();
    integer();
    const upvalues = byte();
    take(3);
    const codeCount = integer();
    const code = [];
    for (let index = 0; index < codeCount; index += 1)
      code.push(take(4).readUInt32LE(0));
    const constants = [];
    const constantCount = integer();
    for (let index = 0; index < constantCount; index += 1) {
      const type = byte();
      let value = null;
      if (type === 1) value = byte() === 1;
      else if (type === 3) value = take(8).readDoubleLE(0);
      else if (type === 4) value = luaString();
      else if (type !== 0) throw new Error(`未知常數型別 ${type}`);
      constants.push({ type, value });
    }
    const children = [];
    const childCount = integer();
    for (let index = 0; index < childCount; index += 1)
      children.push(prototype(`${path}.${index}`));
    take(integer() * intSize);
    const localCount = integer();
    for (let index = 0; index < localCount; index += 1) {
      luaString();
      integer();
      integer();
    }
    const upvalueCount = integer();
    for (let index = 0; index < upvalueCount; index += 1) luaString();
    return { path, source, upvalues, code, constants, children };
  }
  return prototype('0');
}

// Flat constant list in prototype order (what dump-lua-constants prints).
export function luaConstants(root) {
  const out = [];
  const walk = (proto) => {
    proto.constants.forEach((constant, index) =>
      out.push({ path: proto.path, index, type: constant.type, value: constant.value }));
    proto.children.forEach(walk);
  };
  walk(root);
  return out;
}

// Lua table: Map keyed by number or latin1 string.
export const isLuaTable = (value) => value instanceof Map;

function keyOf(value, where) {
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') return value;
  throw new Error(`LUA_BAD_TABLE_KEY ${typeof value} at ${where}`);
}

// Runs the main chunk of each file in order against one shared globals Map.
// Returns the globals Map. Throws LuaUnsupportedError before touching the
// shared globals if a file uses anything outside the supported subset.
export function runLuaTables(files, globals = new Map(), { allowFunctionDeclarations = false } = {}) {
  for (const input of files) {
    const root = parseLua51(input);
    const staged = new Map(globals);
    execute(root, staged, allowFunctionDeclarations);
    for (const [key, value] of staged) globals.set(key, value);
  }
  return globals;
}

function execute(proto, globals, allowFunctionDeclarations) {
  const registers = [];
  const K = proto.constants;
  const rk = (x) => (x & 0x100 ? K[x & 0xff].value : registers[x]);
  for (let pc = 0; pc < proto.code.length; pc += 1) {
    const instruction = proto.code[pc];
    const op = instruction & 0x3f;
    const A = (instruction >>> 6) & 0xff;
    const C = (instruction >>> 14) & 0x1ff;
    const B = (instruction >>> 23) & 0x1ff;
    const Bx = (instruction >>> 14) & 0x3ffff;
    const name = OPCODES[op] ?? `OP_${op}`;
    const where = `${proto.path}:${pc}`;
    switch (name) {
      case 'MOVE': registers[A] = registers[B]; break;
      case 'LOADK': registers[A] = K[Bx].value; break;
      case 'LOADBOOL':
        registers[A] = B !== 0;
        if (C !== 0) pc += 1;
        break;
      case 'LOADNIL': for (let r = A; r <= B; r += 1) registers[r] = null; break;
      case 'GETGLOBAL': registers[A] = globals.get(K[Bx].value) ?? null; break;
      case 'SETGLOBAL': globals.set(K[Bx].value, registers[A]); break;
      case 'NEWTABLE': registers[A] = new Map(); break;
      case 'GETTABLE': {
        const table = registers[B];
        if (!isLuaTable(table)) throw new Error(`LUA_INDEX_NON_TABLE at ${where}`);
        registers[A] = table.get(keyOf(rk(C), where)) ?? null;
        break;
      }
      case 'SETTABLE': {
        const table = registers[A];
        if (!isLuaTable(table)) throw new Error(`LUA_INDEX_NON_TABLE at ${where}`);
        const value = rk(C);
        const key = keyOf(rk(B), where);
        if (value === null) table.delete(key);
        else table.set(key, value);
        break;
      }
      case 'SETLIST': {
        let block = C;
        if (block === 0) {
          pc += 1;
          block = proto.code[pc];
        }
        if (B === 0) throw new LuaUnsupportedError('SETLIST_MULTRET', proto.path, pc);
        const table = registers[A];
        if (!isLuaTable(table)) throw new Error(`LUA_INDEX_NON_TABLE at ${where}`);
        for (let i = 1; i <= B; i += 1) table.set((block - 1) * FIELDS_PER_FLUSH + i, registers[A + i]);
        break;
      }
      // iteminfo.lub also declares main(); retain it as opaque data, never run
      // client functions. CALL/JMP/etc remain forbidden, including in this mode.
      // Upvalue binding instructions must not be mistaken for table operations.
      case 'CLOSURE':
        if (!allowFunctionDeclarations || proto.children[Bx]?.upvalues !== 0)
          throw new LuaUnsupportedError(name, proto.path, pc);
        registers[A] = Object.freeze({ luaFunction: Bx });
        break;
      case 'RETURN': return;
      default: throw new LuaUnsupportedError(name, proto.path, pc);
    }
  }
}

// Integer-keyed entries of a Lua table as [number, value] sorted by key.
export function numericEntries(table) {
  if (!isLuaTable(table)) return [];
  return [...table].filter(([key]) => typeof key === 'number' && Number.isInteger(key))
    .sort(([a], [b]) => a - b);
}

const cp949 = new TextDecoder('euc-kr');
export const decodeCp949 = (latin1) => cp949.decode(Buffer.from(latin1, 'latin1'));
