import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { decodeItemInfo, matchCardbmp } from './decode-ro-iteminfo-lub.mjs';

const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const text = (s) => {
  if (s === null) return u32(0);
  const b = Buffer.isBuffer(s) ? s : Buffer.from(s);
  return Buffer.concat([u32(b.length + 1), b, Buffer.from([0])]);
};
const abc = (op, a, b = 0, c = 0) => (op | a << 6 | b << 23 | c << 14) >>> 0;
const abx = (op, a, bx) => (op | a << 6 | bx << 14) >>> 0;
const HEADER = Buffer.from('1b4c75615100010404040800', 'hex');
function chunk(constants, code, { header = HEADER, stack = 8, params = 0, children = 0 } = {}) {
  const serialized = constants.map((v) => {
    if (v === null) return Buffer.from([0]);
    if (typeof v === 'boolean') return Buffer.from([1, Number(v)]);
    if (typeof v === 'number') { const b = Buffer.alloc(9); b[0] = 3; b.writeDoubleLE(v, 1); return b; }
    return Buffer.concat([Buffer.from([4]), text(v)]);
  });
  return Buffer.concat([header, text(null), u32(0), u32(0), Buffer.from([0, params, 2, stack]),
    u32(code.length), ...code.map(u32), u32(constants.length), ...serialized,
    u32(children), u32(0), u32(0), u32(0)]);
}
const constants = [4001, 'identifiedResourceName', 'poring_card', 'tbl'];
const constructor = [abc(10, 0), abc(10, 1), abx(1, 2, 0), abx(1, 3, 1), abx(1, 4, 2),
  abc(9, 1, 3, 4), abc(9, 0, 2, 1), abx(7, 0, 3), abc(30, 0, 1)];
const decode = (k = constants, code = constructor, ids = [4001], opts) => decodeItemInfo(chunk(k, code, opts), ids);
const listing = (stem = 'poring_card', prefix = 'data/texture/ui/cardbmp/', type = 1) => {
  const raw = Buffer.concat([Buffer.isBuffer(prefix) ? prefix : Buffer.from(prefix), Buffer.from(stem + '.bmp')]);
  return `${new TextDecoder('euc-kr').decode(raw)}\t10\t12\t100\t${type}\t46\t${raw.toString('hex')}\n`;
};

test('follows ItemID and field writes, independent of nearby decoy constants', () => {
  const r = decode([...constants, 4002, 'unrelated_art']);
  assert.equal(r.supported, true);
  assert.equal(r.rows[0].identifiedResourceName, 'poring_card');
  assert.deepEqual(r.rows[0].evidence, { itemIdWritePc: 6, itemIdConstantIndex: 0,
    recordNewPc: 1, resourceWritePc: 5, resourceConstantIndex: 2 });
  assert.equal(decode([...constants, 4002], constructor, [4002]).rows[0].mappingStatus, 'missing');
});
test('handles RK constants in SETTABLE', () => {
  const code = [abc(10, 0), abc(10, 1), abc(9, 1, 257, 258), abc(9, 0, 256, 1), abx(7, 0, 3), abc(30, 0, 1)];
  assert.equal(decode(constants, code).rows[0].identifiedResourceName, 'poring_card');
});
test('handles high constant indices loaded into registers', () => {
  const k = Array(300).fill('decoy'); k.push(...constants);
  const code = constructor.map((w) => (w & 63) === 1 || (w & 63) === 7
    ? abx(w & 63, w >>> 6 & 255, (w >>> 14) + 300) : w);
  assert.equal(decode(k, code).rows[0].mappingStatus, 'verified');
});
test('register reuse does not change earlier table bindings', () => {
  const code = [...constructor.slice(0, 7), abc(10, 1), abx(7, 0, 3), abc(30, 0, 1)];
  assert.equal(decode(constants, code).rows[0].identifiedResourceName, 'poring_card');
});
test('record writes after its ItemID binding are followed through the same table', () => {
  const code = [...constructor.slice(0, 5), constructor[6], constructor[5], ...constructor.slice(7)];
  assert.equal(decode(constants, code).rows[0].mappingStatus, 'verified');
});
test('SETLIST and LOADBOOL for unrelated descriptions are supported', () => {
  const extra = [abc(10, 5), abc(2, 6, 1), abx(1, 7, 2), abc(34, 5, 2, 1), abc(9, 1, 260, 5)];
  const r = decode([...constants, 'description'], [...constructor.slice(0, 7), ...extra, ...constructor.slice(7)]);
  assert.equal(r.rows[0].mappingStatus, 'verified');
});
test('SETLIST C=0 consumes its extra word without interpreting it as an opcode', () => {
  const code = [...constructor.slice(0, 7), abc(10, 5), abx(1, 6, 2), abc(34, 5, 1, 0), 1,
    ...constructor.slice(7)];
  assert.equal(decode(constants, code).supported, true);
});
test('duplicate resource writes are ambiguous, including identical writes', () => {
  const code = [...constructor.slice(0, 6), constructor[5], ...constructor.slice(6)];
  assert.equal(decode(constants, code).rows[0].reason, 'DUPLICATE_RESOURCE_WRITE');
});
test('duplicate ItemID writes are ambiguous', () => {
  const code = [...constructor.slice(0, 7), constructor[6], ...constructor.slice(7)];
  assert.equal(decode(constants, code).rows[0].reason, 'DUPLICATE_ITEM_ID_WRITE');
});
test('a missing field is explicitly missing', () => {
  const code = constructor.filter((_, i) => i !== 5);
  assert.equal(decode(constants, code).rows[0].reason, 'RESOURCE_FIELD_MISSING');
});
test('numeric resource fields are unsupported', () => {
  assert.equal(decode([4001, 'identifiedResourceName', 999, 'tbl']).rows[0].reason, 'RESOURCE_NOT_STRING');
});
test('invalid UTF8 resource bytes remain unsupported with raw bytes', () => {
  const row = decode([4001, 'identifiedResourceName', Buffer.from([0xff]), 'tbl']).rows[0];
  assert.equal(row.reason, 'RESOURCE_NOT_UTF8'); assert.equal(row.resourceHex, 'ff');
});
test('path-bearing resource names are unsupported', () => {
  assert.equal(decode([4001, 'identifiedResourceName', '../x', 'tbl']).rows[0].reason, 'UNSUPPORTED_RESOURCE_NAME');
});
for (const [label, op] of [['CALL', 28], ['JMP', 22], ['CLOSURE', 36]]) {
  test(label + ' invalidates all mappings even after an earlier valid binding', () => {
    const r = decode(constants, [...constructor.slice(0, 7), abc(op, 0), ...constructor.slice(7)], [4001, 4002]);
    assert.equal(r.supported, false);
    assert.ok(r.rows.every((row) => row.mappingStatus === 'unsupported'));
    assert.match(r.diagnostics[0], /UNSUPPORTED_OPCODE/);
  });
}
test('LOADBOOL conditional skip and open SETLIST fail closed', () => {
  for (const w of [abc(2, 5, 1, 1), abc(34, 1, 0, 1)])
    assert.equal(decode(constants, [...constructor.slice(0, 7), w, ...constructor.slice(7)]).supported, false);
});
test('invalid constant and undefined register references fail closed', () => {
  const badConstant = [...constructor]; badConstant[2] = abx(1, 2, 999);
  const badRegister = [...constructor]; badRegister[5] = abc(9, 1, 7, 4);
  assert.match(decode(constants, badConstant).diagnostics[0], /CONSTANT_OUT_OF_RANGE/);
  assert.match(decode(constants, badRegister).diagnostics[0], /UNDEFINED_REGISTER/);
});
test('other header layouts and child prototypes are explicitly unsupported', () => {
  const header = Buffer.from(HEADER); header[8] = 8;
  assert.match(decode(constants, constructor, [4001], { header }).diagnostics[0], /UNSUPPORTED_LUA_HEADER/);
  assert.match(decode(constants, constructor, [4001], { children: 1 }).diagnostics[0], /UNSUPPORTED_CHILD/);
  assert.match(decode(constants, constructor, [4001], { params: 1 }).diagnostics[0], /UNSUPPORTED_PROTOTYPE/);
});
test('truncated input and appended bytes produce no verified rows', () => {
  const bytes = chunk(constants, constructor);
  for (const b of [bytes.subarray(0, 10), bytes.subarray(0, bytes.length - 1), Buffer.concat([bytes, Buffer.from([1])])])
    assert.equal(decodeItemInfo(b, [4001]).rows[0].mappingStatus, 'unsupported');
});
test('a different global table cannot serve as tbl', () => {
  assert.match(decode([4001, 'identifiedResourceName', 'poring_card', 'other']).diagnostics[0], /ROOT_TABLE/);
});
test('early RETURN is unsupported', () => {
  assert.match(decode(constants, [...constructor, abc(10, 1)]).diagnostics[0], /UNSUPPORTED_RETURN/);
});
test('invalid or duplicate requested ItemIDs are rejected', () => {
  for (const ids of [[4001, 4001], ['4001'], [0]]) assert.throws(() => decode(constants, constructor, ids), /INVALID_ITEM_IDS/);
});
test('GRF matches exact resource names and preserves encrypted directory metadata', () => {
  const row = matchCardbmp(decode().rows, listing('poring_card', 'cardbmp/', 3)).rows[0];
  assert.equal(row.status, 'verified'); assert.equal(row.cardbmpCandidates[0].type, 3);
  assert.equal(row.cardbmpCandidates[0].sourcePathTextAuthority, false);
});
test('GRF mixed directory encoding is opaque; only exact basename bytes are decoded', () => {
  const prefix = Buffer.concat([Buffer.from([0xff]), Buffer.from('/cardbmp/')]);
  const row = matchCardbmp(decode().rows, listing('poring_card', prefix)).rows[0];
  assert.equal(row.status, 'verified');
  assert.ok(row.cardbmpCandidates[0].sourcePathHex.startsWith('ff'));
});
test('duplicate exact GRF names are ambiguous and fuzzy names never match', () => {
  assert.equal(matchCardbmp(decode().rows, listing() + listing()).rows[0].status, 'ambiguous');
  assert.equal(matchCardbmp(decode().rows, listing('PORING_CARD')).rows[0].status, 'missing');
});
test('corrupt listing metadata and invalid basename bytes fail closed', () => {
  assert.throws(() => matchCardbmp(decode().rows, 'fake\t100\n'), /INVALID_GRF_LISTING/);
  const raw = Buffer.concat([Buffer.from('cardbmp/'), Buffer.from([0xff]), Buffer.from('.bmp')]);
  const line = `${new TextDecoder('euc-kr').decode(raw)}\t1\t1\t1\t1\t1\t${raw.toString('hex')}\n`;
  const bad = matchCardbmp(decode().rows, line);
  assert.equal(bad.unsupportedEntries.length, 1); assert.equal(bad.rows[0].status, 'missing');
});

test('authorized original Client ItemID/resource mapping agrees with prior verified icon records', {
  skip: !process.env.RO_ITEMINFO_LUB || !process.env.RO_ITEM_INDEX,
}, () => {
  const bytes = fs.readFileSync(process.env.RO_ITEMINFO_LUB);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),
    '0c70abe66e6978c55886b9e4acf8a491028f3c439abc1324cef183577a3e2f19');
  const index = JSON.parse(fs.readFileSync(process.env.RO_ITEM_INDEX, 'utf8'));
  const known = [501, 601, 602, 4017].map((id) => index.entries.find((entry) => entry.itemId === id));
  assert.ok(known.every((entry) => entry?.icon?.verified && entry.icon.resourceName));
  const decoded = decodeItemInfo(bytes, known.map((entry) => entry.itemId));
  assert.equal(decoded.supported, true);
  for (const entry of known) {
    const row = decoded.rows.find((r) => r.itemId === entry.itemId);
    const expected = entry.icon.resourceName.replace(/\.bmp$/, '');
    assert.equal(row.mappingStatus, 'verified', String(entry.itemId));
    assert.equal(row.identifiedResourceName, expected, String(entry.itemId));
  }
  const poring = decodeItemInfo(bytes, [4001]).rows[0];
  assert.equal(poring.identifiedResourceName, '이름없는카드');
  assert.equal(poring.displayName, '波利卡片');
  assert.equal(poring.evidence.resourceWritePc, 21452);
  assert.equal(poring.evidence.resourceConstantIndex, 480);
  assert.equal(matchCardbmp([poring], listing('poring_card')).rows[0].status, 'missing',
    'A generic item icon must never be promoted to per-card illustration art');
});
