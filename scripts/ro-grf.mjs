import { closeSync, openSync, readSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

const GRF_HEADER_SIZE = 46;
const FILELIST_TYPE_FILE = 0x01;
const FILELIST_TYPE_ENCRYPT_MIXED = 0x02;
const FILELIST_TYPE_ENCRYPT_HEADER = 0x04;

const mask = new Uint8Array([0x80, 0x40, 0x20, 0x10, 0x08, 0x04, 0x02, 0x01]);
const tmp = new Uint8Array(8);
const tmp2 = new Uint8Array(8);
const clean = new Uint8Array(8);

const initialPermutationTable = new Uint8Array([
  58, 50, 42, 34, 26, 18, 10, 2, 60, 52, 44, 36, 28, 20, 12, 4,
  62, 54, 46, 38, 30, 22, 14, 6, 64, 56, 48, 40, 32, 24, 16, 8,
  57, 49, 41, 33, 25, 17, 9, 1, 59, 51, 43, 35, 27, 19, 11, 3,
  61, 53, 45, 37, 29, 21, 13, 5, 63, 55, 47, 39, 31, 23, 15, 7,
]);

const finalPermutationTable = new Uint8Array([
  40, 8, 48, 16, 56, 24, 64, 32, 39, 7, 47, 15, 55, 23, 63, 31,
  38, 6, 46, 14, 54, 22, 62, 30, 37, 5, 45, 13, 53, 21, 61, 29,
  36, 4, 44, 12, 52, 20, 60, 28, 35, 3, 43, 11, 51, 19, 59, 27,
  34, 2, 42, 10, 50, 18, 58, 26, 33, 1, 41, 9, 49, 17, 57, 25,
]);

const transpositionTable = new Uint8Array([
  16, 7, 20, 21, 29, 12, 28, 17, 1, 15, 23, 26, 5, 18, 31, 10,
  2, 8, 24, 14, 32, 27, 3, 9, 19, 13, 30, 6, 22, 11, 4, 25,
]);

const substitutionBoxTable = [
  new Uint8Array([
    0xef, 0x03, 0x41, 0xfd, 0xd8, 0x74, 0x1e, 0x47, 0x26, 0xef, 0xfb, 0x22, 0xb3, 0xd8, 0x84, 0x1e,
    0x39, 0xac, 0xa7, 0x60, 0x62, 0xc1, 0xcd, 0xba, 0x5c, 0x96, 0x90, 0x59, 0x05, 0x3b, 0x7a, 0x85,
    0x40, 0xfd, 0x1e, 0xc8, 0xe7, 0x8a, 0x8b, 0x21, 0xda, 0x43, 0x64, 0x9f, 0x2d, 0x14, 0xb1, 0x72,
    0xf5, 0x5b, 0xc8, 0xb6, 0x9c, 0x37, 0x76, 0xec, 0x39, 0xa0, 0xa3, 0x05, 0x52, 0x6e, 0x0f, 0xd9,
  ]),
  new Uint8Array([
    0xa7, 0xdd, 0x0d, 0x78, 0x9e, 0x0b, 0xe3, 0x95, 0x60, 0x36, 0x36, 0x4f, 0xf9, 0x60, 0x5a, 0xa3,
    0x11, 0x24, 0xd2, 0x87, 0xc8, 0x52, 0x75, 0xec, 0xbb, 0xc1, 0x4c, 0xba, 0x24, 0xfe, 0x8f, 0x19,
    0xda, 0x13, 0x66, 0xaf, 0x49, 0xd0, 0x90, 0x06, 0x8c, 0x6a, 0xfb, 0x91, 0x37, 0x8d, 0x0d, 0x78,
    0xbf, 0x49, 0x11, 0xf4, 0x23, 0xe5, 0xce, 0x3b, 0x55, 0xbc, 0xa2, 0x57, 0xe8, 0x22, 0x74, 0xce,
  ]),
  new Uint8Array([
    0x2c, 0xea, 0xc1, 0xbf, 0x4a, 0x24, 0x1f, 0xc2, 0x79, 0x47, 0xa2, 0x7c, 0xb6, 0xd9, 0x68, 0x15,
    0x80, 0x56, 0x5d, 0x01, 0x33, 0xfd, 0xf4, 0xae, 0xde, 0x30, 0x07, 0x9b, 0xe5, 0x83, 0x9b, 0x68,
    0x49, 0xb4, 0x2e, 0x83, 0x1f, 0xc2, 0xb5, 0x7c, 0xa2, 0x19, 0xd8, 0xe5, 0x7c, 0x2f, 0x83, 0xda,
    0xf7, 0x6b, 0x90, 0xfe, 0xc4, 0x01, 0x5a, 0x97, 0x61, 0xa6, 0x3d, 0x40, 0x0b, 0x58, 0xe6, 0x3d,
  ]),
  new Uint8Array([
    0x4d, 0xd1, 0xb2, 0x0f, 0x28, 0xbd, 0xe4, 0x78, 0xf6, 0x4a, 0x0f, 0x93, 0x8b, 0x17, 0xd1, 0xa4,
    0x3a, 0xec, 0xc9, 0x35, 0x93, 0x56, 0x7e, 0xcb, 0x55, 0x20, 0xa0, 0xfe, 0x6c, 0x89, 0x17, 0x62,
    0x17, 0x62, 0x4b, 0xb1, 0xb4, 0xde, 0xd1, 0x87, 0xc9, 0x14, 0x3c, 0x4a, 0x7e, 0xa8, 0xe2, 0x7d,
    0xa0, 0x9f, 0xf6, 0x5c, 0x6a, 0x09, 0x8d, 0xf0, 0x0f, 0xe3, 0x53, 0x25, 0x95, 0x36, 0x28, 0xcb,
  ]),
];

const shuffleDecTable = (() => {
  const table = new Uint8Array(256);
  for (let i = 0; i < 256; i += 1) table[i] = i;
  const list = [0x00, 0x2b, 0x6c, 0x80, 0x01, 0x68, 0x48, 0x77, 0x60, 0xff, 0xb9, 0xc0, 0xfe, 0xeb];
  for (let i = 0; i < list.length; i += 2) {
    table[list[i]] = list[i + 1];
    table[list[i + 1]] = list[i];
  }
  return table;
})();

function initialPermutation(src, index) {
  for (let i = 0; i < 64; i += 1) {
    const j = initialPermutationTable[i] - 1;
    if (src[index + ((j >> 3) & 7)] & mask[j & 7]) tmp[(i >> 3) & 7] |= mask[i & 7];
  }
  src.set(tmp, index);
  tmp.set(clean);
}

function finalPermutation(src, index) {
  for (let i = 0; i < 64; i += 1) {
    const j = finalPermutationTable[i] - 1;
    if (src[index + ((j >> 3) & 7)] & mask[j & 7]) tmp[(i >> 3) & 7] |= mask[i & 7];
  }
  src.set(tmp, index);
  tmp.set(clean);
}

function transposition(src, index) {
  for (let i = 0; i < 32; i += 1) {
    const j = transpositionTable[i] - 1;
    if (src[index + (j >> 3)] & mask[j & 7]) tmp[(i >> 3) + 4] |= mask[i & 7];
  }
  src.set(tmp, index);
  tmp.set(clean);
}

function expansion(src, index) {
  tmp[0] = ((src[index + 7] << 5) | (src[index + 4] >> 3)) & 0x3f;
  tmp[1] = ((src[index + 4] << 1) | (src[index + 5] >> 7)) & 0x3f;
  tmp[2] = ((src[index + 4] << 5) | (src[index + 5] >> 3)) & 0x3f;
  tmp[3] = ((src[index + 5] << 1) | (src[index + 6] >> 7)) & 0x3f;
  tmp[4] = ((src[index + 5] << 5) | (src[index + 6] >> 3)) & 0x3f;
  tmp[5] = ((src[index + 6] << 1) | (src[index + 7] >> 7)) & 0x3f;
  tmp[6] = ((src[index + 6] << 5) | (src[index + 7] >> 3)) & 0x3f;
  tmp[7] = ((src[index + 7] << 1) | (src[index + 4] >> 7)) & 0x3f;
  src.set(tmp, index);
  tmp.set(clean);
}

function substitutionBox(src, index) {
  for (let i = 0; i < 4; i += 1) {
    tmp[i] =
      (substitutionBoxTable[i][src[i * 2 + 0 + index]] & 0xf0) |
      (substitutionBoxTable[i][src[i * 2 + 1 + index]] & 0x0f);
  }
  src.set(tmp, index);
  tmp.set(clean);
}

function roundFunction(src, index) {
  for (let i = 0; i < 8; i += 1) tmp2[i] = src[index + i];
  expansion(tmp2, 0);
  substitutionBox(tmp2, 0);
  transposition(tmp2, 0);
  src[index + 0] ^= tmp2[4];
  src[index + 1] ^= tmp2[5];
  src[index + 2] ^= tmp2[6];
  src[index + 3] ^= tmp2[7];
}

function decryptBlock(src, index) {
  initialPermutation(src, index);
  roundFunction(src, index);
  finalPermutation(src, index);
}

function shuffleDec(src, index) {
  tmp[0] = src[index + 3];
  tmp[1] = src[index + 4];
  tmp[2] = src[index + 6];
  tmp[3] = src[index + 0];
  tmp[4] = src[index + 1];
  tmp[5] = src[index + 2];
  tmp[6] = src[index + 5];
  tmp[7] = shuffleDecTable[src[index + 7]];
  src.set(tmp, index);
  tmp.set(clean);
}

function decodeFull(buf, len, entryLen) {
  const nblocks = len >> 3;
  const digits = entryLen.toString().length;
  const cycle = digits < 3 ? 1 : digits < 5 ? digits + 1 : digits < 7 ? digits + 9 : digits + 15;
  let i;
  let j = 0;
  for (i = 0; i < 20 && i < nblocks; i += 1) decryptBlock(buf, i * 8);
  for (i = 20; i < nblocks; i += 1) {
    if (i % cycle === 0) {
      decryptBlock(buf, i * 8);
      continue;
    }
    if (j === 7) {
      shuffleDec(buf, i * 8);
      j = 0;
    }
    j += 1;
  }
}

function decodeHeader(buf, len) {
  const nblocks = len >> 3;
  for (let i = 0; i < 20 && i < nblocks; i += 1) decryptBlock(buf, i * 8);
}

export function openGrf(archive) {
  const fd = openSync(archive, 'r');
  const readAt = (length, position) => {
    const buffer = Buffer.alloc(length);
    const count = readSync(fd, buffer, 0, length, position);
    return buffer.subarray(0, count);
  };
  const header = readAt(GRF_HEADER_SIZE, 0);
  const signature = header.subarray(0, 15).toString('ascii').split('\0')[0];
  if (!['Master of Magic', 'Event Horizon'].includes(signature))
    throw new Error(`GRF header mismatch: ${signature}`);
  const version = header.readUInt32LE(42);
  const tablePosition = GRF_HEADER_SIZE + header.readUInt32LE(30) + (version >= 0x300 ? 4 : 0);
  const tableHeader = readAt(8, tablePosition);
  const table = inflateSync(readAt(tableHeader.readUInt32LE(0), tablePosition + 8));
  const decoder = new TextDecoder('euc-kr');
  const entries = new Map();
  let offset = 0;
  while (offset < table.length) {
    const end = table.indexOf(0, offset);
    if (end < 0 || end + 18 > table.length) break;
    const name = decoder.decode(table.subarray(offset, end));
    offset = end + 1;
    const entry = {
      name,
      packSize: table.readUInt32LE(offset),
      lengthAligned: table.readUInt32LE(offset + 4),
      realSize: table.readUInt32LE(offset + 8),
      type: table[offset + 12],
      offset: table.readUInt32LE(offset + 13),
    };
    offset += 17;
    entries.set(name.toLowerCase(), entry);
  }

  function read(entry) {
    if (!(entry.type & FILELIST_TYPE_FILE))
      throw new Error(`GRF entry is a directory: ${entry.name}`);
    const raw = Buffer.from(readAt(entry.lengthAligned, entry.offset + GRF_HEADER_SIZE));
    if (entry.type & FILELIST_TYPE_ENCRYPT_MIXED)
      decodeFull(raw, entry.lengthAligned, entry.packSize);
    else if (entry.type & FILELIST_TYPE_ENCRYPT_HEADER)
      decodeHeader(raw, entry.lengthAligned);
    const inflated = inflateSync(raw);
    if (entry.realSize && inflated.length !== entry.realSize)
      throw new Error(`GRF size mismatch for ${entry.name}: ${inflated.length} != ${entry.realSize}`);
    return inflated;
  }

  function find(path) {
    return entries.get(path.toLowerCase()) ?? null;
  }

  // Some clients store the localized texture folder name in a legacy
  // codepage that does not round-trip through a single decoder. Index by
  // "<parent-folder>/<basename>" so item/collection/cardbmp lookups do not
  // depend on the exact bytes of the localized parent folder.
  const familyIndex = new Map();
  for (const entry of entries.values()) {
    const parts = entry.name.split(/[\\/]/).filter(Boolean);
    if (parts.length < 2) continue;
    const key = `${parts.at(-2).toLowerCase()}/${parts.at(-1).toLowerCase()}`;
    if (!familyIndex.has(key)) familyIndex.set(key, entry);
  }

  function findByFamily(family, basename) {
    return familyIndex.get(`${String(family).toLowerCase()}/${String(basename).toLowerCase()}`) ?? null;
  }

  return {
    path: archive,
    version,
    entries,
    familyIndex,
    read,
    find,
    findByFamily,
    close() {
      closeSync(fd);
    },
  };
}

export const GRF_CONSTANTS = { GRF_HEADER_SIZE, FILELIST_TYPE_FILE, FILELIST_TYPE_ENCRYPT_MIXED, FILELIST_TYPE_ENCRYPT_HEADER };
