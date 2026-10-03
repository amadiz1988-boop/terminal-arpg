// Source-only data-constructor analysis, never Lua execution. Reader layout adapted
// from inspect-ro-item-lub.mjs; semantics: lua.org/source/5.1/{lundump.c,lopcodes.h,lvm.c}.html.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HEADER = Buffer.from('1b4c75615100010404040800', 'hex');
const OPS = { LOADK: 1, LOADBOOL: 2, SETGLOBAL: 7, SETTABLE: 9,
  NEWTABLE: 10, RETURN: 30, SETLIST: 34 };
const FIELD = Buffer.from('identifiedResourceName').toString('hex');
const NAME = Buffer.from('identifiedDisplayName').toString('hex');
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const fail = (code, detail = '') => { throw new Error(code + (detail ? ': ' + detail : '')); };

function readConstructor(bytes) {
  let offset = 0;
  const take = (n) => {
    if (!Number.isSafeInteger(n) || n < 0 || offset + n > bytes.length)
      fail('TRUNCATED_LUB', String(offset));
    const value = bytes.subarray(offset, offset + n); offset += n; return value;
  };
  const byte = () => take(1)[0];
  const uint32 = () => take(4).readUInt32LE();
  const count = () => { const n = uint32(); if (n > 2_000_000) fail('COUNT_LIMIT'); return n; };
  const string = () => {
    const size = uint32(); if (!size) return null;
    const value = take(size);
    if (value[size - 1] !== 0) fail('INVALID_STRING_TERMINATOR');
    return value.subarray(0, -1);
  };
  if (bytes.length > 32 * 2 ** 20) fail('LUB_SIZE_LIMIT');
  if (!take(12).equals(HEADER)) fail('UNSUPPORTED_LUA_HEADER');
  const source = string(); uint32(); uint32();
  const upvalues = byte(), params = byte(), vararg = byte(), stack = byte();
  if (upvalues || params || ![0, 2].includes(vararg) || stack < 2)
    fail('UNSUPPORTED_PROTOTYPE');
  const instructionCount = count(), code = take(instructionCount * 4);
  const constants = [];
  for (let i = 0, n = count(); i < n; i++) {
    const type = byte(); let value;
    if (type === 0) value = null;
    else if (type === 1) { const v = byte(); if (v > 1) fail('INVALID_BOOLEAN'); value = Boolean(v); }
    else if (type === 3) { value = take(8).readDoubleLE(); if (!Number.isFinite(value)) fail('NONFINITE_NUMBER'); }
    else if (type === 4) { value = string(); if (value === null) fail('INVALID_STRING_CONSTANT'); }
    else fail('UNSUPPORTED_CONSTANT_TYPE', String(type));
    constants.push({ value, constantIndex: i });
  }
  if (count() !== 0) fail('UNSUPPORTED_CHILD_PROTOTYPES');
  const lineCount = count(); take(lineCount * 4);
  for (let i = 0, n = count(); i < n; i++) { string(); uint32(); uint32(); }
  for (let i = 0, n = count(); i < n; i++) string();
  if (offset !== bytes.length) fail('TRAILING_LUB_BYTES');
  return { code, constants, stack, instructionCount, sourceHex: source?.toString('hex') ?? null };
}

function keyOf(value) {
  if (Buffer.isBuffer(value)) return 's:' + value.toString('hex');
  if (typeof value === 'number' || typeof value === 'boolean') return typeof value + ':' + value;
  fail('UNSUPPORTED_TABLE_KEY');
}

function traceTable(p) {
  const registers = new Array(p.stack), globals = new Map(), histogram = {};
  const reg = (i) => {
    if (i >= p.stack || registers[i] === undefined) fail('UNDEFINED_REGISTER', String(i));
    return registers[i];
  };
  const setReg = (i, v) => { if (i >= p.stack) fail('REGISTER_OUT_OF_RANGE'); registers[i] = v; };
  const constant = (i) => {
    if (i >= p.constants.length) fail('CONSTANT_OUT_OF_RANGE'); return p.constants[i];
  };
  const rk = (i) => i & 256 ? constant(i & 255) : reg(i);
  const table = (i) => {
    const value = reg(i).value;
    if (!value?.fields) fail('TABLE_REQUIRED'); return value;
  };
  const write = (t, k, v, pc) => {
    const key = keyOf(k.value), previous = t.fields.get(key);
    t.fields.set(key, { ...v, pc, keyConstantIndex: k.constantIndex ?? null,
      duplicate: previous !== undefined });
  };
  let ended = false;
  for (let pc = 0; pc < p.instructionCount; pc++) {
    const word = p.code.readUInt32LE(pc * 4), op = word & 63;
    const a = word >>> 6 & 255, b = word >>> 23 & 511, c = word >>> 14 & 511, bx = word >>> 14;
    histogram[op] = (histogram[op] ?? 0) + 1;
    if (op === OPS.LOADK) setReg(a, constant(bx));
    else if (op === OPS.LOADBOOL) {
      if (b > 1 || c !== 0) fail('UNSUPPORTED_LOADBOOL_SKIP', 'pc=' + pc);
      setReg(a, { value: Boolean(b) });
    } else if (op === OPS.NEWTABLE) setReg(a, { value: { fields: new Map(), newPc: pc } });
    else if (op === OPS.SETTABLE) write(table(a), rk(b), rk(c), pc);
    else if (op === OPS.SETLIST) {
      if (b === 0) fail('UNSUPPORTED_OPEN_SETLIST', 'pc=' + pc);
      let block = c;
      if (block === 0) {
        if (++pc >= p.instructionCount) fail('TRUNCATED_SETLIST_WORD');
        block = p.code.readUInt32LE(pc * 4);
        if (block < 1 || block > 40_000) fail('UNSUPPORTED_SETLIST_BLOCK');
      }
      const t = table(a);
      for (let i = 1; i <= b; i++) write(t, { value: (block - 1) * 50 + i }, reg(a + i), pc);
    } else if (op === OPS.SETGLOBAL) {
      const key = keyOf(constant(bx).value);
      if (globals.has(key)) fail('AMBIGUOUS_GLOBAL_WRITE');
      globals.set(key, reg(a));
    } else if (op === OPS.RETURN) {
      // Accepted client shape publishes tbl and returns no values at the very end.
      if (b !== 1 || c !== 0 || pc !== p.instructionCount - 1) fail('UNSUPPORTED_RETURN');
      ended = true;
    } else fail('UNSUPPORTED_OPCODE', 'op=' + op + ', pc=' + pc);
  }
  const root = globals.get('s:' + Buffer.from('tbl').toString('hex'))?.value;
  if (!ended || globals.size !== 1 || !root?.fields) fail('UNSUPPORTED_ROOT_TABLE');
  return { root, histogram };
}

function decodeText(bytes) {
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
}

// All-or-nothing constructor support: no earlier mapping survives unknown control flow.
export function decodeItemInfo(bytes, itemIds) {
  if (!Array.isArray(itemIds) || itemIds.some((id) => !Number.isSafeInteger(id) || id <= 0)
      || new Set(itemIds).size !== itemIds.length) fail('INVALID_ITEM_IDS');
  let prototype, traced;
  try { prototype = readConstructor(bytes); traced = traceTable(prototype); }
  catch (error) {
    return { supported: false, diagnostics: [error.message],
      rows: itemIds.map((itemId) => ({ itemId, mappingStatus: 'unsupported', reason: error.message })) };
  }
  const rows = itemIds.map((itemId) => {
    const entry = traced.root.fields.get('number:' + itemId), record = entry?.value;
    const row = { itemId, mappingStatus: 'missing', reason: 'ITEM_ID_NOT_IN_TABLE' };
    if (!entry) return row;
    if (entry.duplicate) return { ...row, mappingStatus: 'ambiguous', reason: 'DUPLICATE_ITEM_ID_WRITE' };
    if (!record?.fields) return { ...row, mappingStatus: 'unsupported', reason: 'ITEM_RECORD_NOT_TABLE' };
    const field = record.fields.get('s:' + FIELD);
    if (!field) return { ...row, reason: 'RESOURCE_FIELD_MISSING' };
    if (field.duplicate) return { ...row, mappingStatus: 'ambiguous', reason: 'DUPLICATE_RESOURCE_WRITE' };
    if (!Buffer.isBuffer(field.value)) return { ...row, mappingStatus: 'unsupported', reason: 'RESOURCE_NOT_STRING' };
    let resource;
    try { resource = decodeText(field.value); }
    catch { return { ...row, mappingStatus: 'unsupported', reason: 'RESOURCE_NOT_UTF8', resourceHex: field.value.toString('hex') }; }
    if (!resource || /[\x00-\x1f/\\:]/.test(resource) || resource === '.' || resource === '..')
      return { ...row, mappingStatus: 'unsupported', reason: 'UNSUPPORTED_RESOURCE_NAME' };
    let displayName = null;
    const display = record.fields.get('s:' + NAME);
    if (Buffer.isBuffer(display?.value) && !display.duplicate) {
      try { displayName = decodeText(display.value); } catch { /* presentation label remains unknown */ }
    }
    return { itemId, mappingStatus: 'verified', identifiedResourceName: resource, displayName,
      resourceHex: field.value.toString('hex'), resourceEncoding: 'utf-8',
      evidence: { itemIdWritePc: entry.pc, itemIdConstantIndex: entry.keyConstantIndex,
        recordNewPc: record.newPc, resourceWritePc: field.pc,
        resourceConstantIndex: field.constantIndex ?? null } };
  });
  return { supported: true, diagnostics: [], instructionCount: prototype.instructionCount,
    constantCount: prototype.constants.length, sourceHex: prototype.sourceHex,
    opcodeHistogram: traced.histogram, rows };
}

// Consume the tracked index-ro-grf.mjs listing with RO_GRF_SHOW_HEX=1.
// Compare exact decoded stems and retain bytes; no translated-name or fuzzy matching.
export function matchCardbmp(rows, listing) {
  const entries = new Map(), unsupportedEntries = [];
  for (const line of listing.split(/\r?\n/).filter(Boolean)) {
    const [name, compressed, aligned, size, type, offset, rawHex, ...extra] = line.split('\t');
    if (extra.length || !rawHex || !/^(?:[a-f0-9]{2})+$/i.test(rawHex)
        || [compressed, aligned, size, type, offset].some((v) => !/^\d+$/.test(v)))
      fail('INVALID_GRF_LISTING');
    const raw = Buffer.from(rawHex, 'hex');
    if (new TextDecoder('euc-kr').decode(raw) !== name) fail('GRF_PATH_ENCODING_MISMATCH');
    const parts = raw.toString('latin1').split(/[\\/]/);
    // Directory encodings in this archive are mixed. Its raw path is authority;
    // only the exact basename is decoded, without repairing or inventing prefixes.
    if (parts.length < 2 || parts.at(-2) !== 'cardbmp')
      fail('UNSUPPORTED_GRF_DIRECTORY');
    let basename;
    try { basename = new TextDecoder('euc-kr', { fatal: true }).decode(Buffer.from(parts.at(-1), 'latin1')); }
    catch { unsupportedEntries.push({ sourcePath: name, sourcePathHex: rawHex, reason: 'GRF_BASENAME_NOT_EUC_KR' }); continue; }
    const match = /^([^/\\\x00]+)\.bmp$/.exec(basename);
    // Type 3/5 still identify directory entries; encrypted payloads are not read.
    if (!match || ![1, 3, 5].includes(Number(type))) fail('UNSUPPORTED_GRF_ENTRY');
    const stem = match[1], matches = entries.get(stem) ?? [];
    matches.push({ archive: 'data.grf', sourcePath: name, sourcePathHex: rawHex,
      sourcePathTextAuthority: false, basenameEncoding: 'euc-kr',
      uncompressedBytes: Number(size), compressedBytes: Number(compressed),
      alignedBytes: Number(aligned), dataOffset: Number(offset), type: Number(type) });
    entries.set(stem, matches);
  }
  const matchedRows = rows.map((row) => {
    if (row.mappingStatus !== 'verified') return { ...row, status: row.mappingStatus, cardArtStatus: 'not_evaluated' };
    const matches = entries.get(row.identifiedResourceName) ?? [];
    const status = matches.length === 1 ? 'verified' : matches.length ? 'ambiguous' : 'missing';
    return { ...row, status, cardArtStatus: status === 'verified' ? 'catalog_match' : status,
      cardbmpCandidates: matches, reason: status === 'verified' ? undefined
        : matches.length ? 'MULTIPLE_EXACT_CARDBMP_ENTRIES' : 'NO_EXACT_CARDBMP_ENTRY_IN_SUPPORTED_CATALOG' };
  });
  return { rows: matchedRows, unsupportedEntries };
}

function main(args) {
  if (args.length !== 6 || args[0] !== '--lub' || args[2] !== '--pools' || args[4] !== '--cardbmp-list')
    fail('USAGE', '--lub <authorized LUB> --pools <pools.json> --cardbmp-list <hex listing.tsv>');
  const inputs = [args[1], args[3], args[5]].map((p) => {
    if (fs.statSync(p).size > 32 * 2 ** 20) fail('INPUT_SIZE_LIMIT');
    return { path: path.resolve(p), bytes: fs.readFileSync(p) };
  });
  const pools = JSON.parse(inputs[1].bytes.toString('utf8'));
  if (pools.schema !== 'ghost-island-card-synthesis-pools/2') fail('UNSUPPORTED_POOL_SCHEMA');
  const poolById = new Map();
  for (const pool of ['NORMAL', 'BOSS', 'MVP']) {
    if (!Array.isArray(pools.pools?.[pool]?.cards)) fail('INVALID_POOL');
    for (const id of pools.pools[pool].cards) {
      if (poolById.has(id)) fail('DUPLICATE_POOL_ITEM_ID'); poolById.set(id, pool);
    }
  }
  const decoded = decodeItemInfo(inputs[0].bytes, [...poolById.keys()]);
  const catalog = matchCardbmp(decoded.rows, inputs[2].bytes.toString('utf8'));
  const rows = catalog.rows
    .map((row) => ({ ...row, pool: poolById.get(row.itemId) }));
  const counts = {}, mappingCounts = { verified: 0, missing: 0, ambiguous: 0, unsupported: 0 };
  for (const row of rows) {
    const c = counts[row.pool] ??= { eligible: 0, verified: 0, missing: 0, ambiguous: 0, unsupported: 0 };
    c.eligible++; c[row.status]++; mappingCounts[row.mappingStatus]++;
  }
  const { rows: ignored, ...analysis } = decoded;
  const reusePath = new URL('./inspect-ro-item-lub.mjs', import.meta.url);
  const output = { schema: 'g106-card-art-mapping-candidate/1', sourceOnly: true,
    evidenceLimit: 'Static ItemID/resource relation and exact data.grf directory match only. No image decoding, asset admission, archive load-order, Player Browser or Production verification.',
    sources: inputs.map(({ path: p, bytes }) => ({ path: p, bytes: bytes.length, sha256: hash(bytes) })),
    parser: { path: fileURLToPath(import.meta.url), sha256: hash(fs.readFileSync(fileURLToPath(import.meta.url))),
      readerAdaptedFrom: fileURLToPath(reusePath), readerSha256: hash(fs.readFileSync(reusePath)),
      references: ['https://www.lua.org/source/5.1/lundump.c.html',
        'https://www.lua.org/source/5.1/lopcodes.h.html', 'https://www.lua.org/source/5.1/lvm.c.html'] },
    analysis, catalogUnsupportedEntries: catalog.unsupportedEntries,
    mappingCounts, counts, eligible: rows.length, rows };
  process.stdout.write(JSON.stringify(output) + '\n');
  if (!decoded.supported) process.exitCode = 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 2; }
}
