import { describe, expect, it } from 'vitest';
import { deflateSync, inflateSync } from 'node:zlib';
import { parseRathenaMapCache, validFld2 } from '../../ops/ro-stack/dashboard/map-field-format.mjs';

function cacheEntry(name: string, width: number, height: number, terrain: Buffer) {
  const compressed = deflateSync(terrain);
  const header = Buffer.alloc(20);
  header.write(name, 0, 12, 'ascii');
  header.writeInt16LE(width, 12);
  header.writeInt16LE(height, 14);
  header.writeInt32LE(compressed.length, 16);
  return Buffer.concat([header, compressed]);
}

function mapCache(entries: Buffer[]) {
  const header = Buffer.alloc(8);
  header.writeUInt16LE(entries.length, 4);
  return Buffer.concat([header, ...entries]);
}

describe('runtime map binary formats', () => {
  it('accepts exact FLD2 dimensions and rejects short, empty or trailing payloads', () => {
    const field = Buffer.from([2, 0, 2, 0, 0, 1, 2, 3]);
    expect(validFld2(field)).toBe(true);
    expect(validFld2(field.subarray(0, 3))).toBe(false);
    expect(validFld2(Buffer.alloc(4))).toBe(false);
    expect(validFld2(field.subarray(0, -1))).toBe(false);
    expect(validFld2(Buffer.concat([field, Buffer.from([0])]))).toBe(false);
  });

  it('retains each map name, dimensions and complete compressed terrain', () => {
    const first = Buffer.from([0, 1, 2, 3]);
    const second = Buffer.from([1, 0, 1]);
    const maps = parseRathenaMapCache(mapCache([
      cacheEntry('prontera', 2, 2, first),
      cacheEntry('prt_fild08', 3, 1, second),
    ]));
    expect([...maps.keys()]).toEqual(['prontera', 'prt_fild08']);
    expect(maps.get('prontera')).toMatchObject({ width: 2, height: 2 });
    expect(maps.get('prt_fild08')).toMatchObject({ width: 3, height: 1 });
    expect(inflateSync(maps.get('prontera').compressed)).toEqual(first);
    expect(inflateSync(maps.get('prt_fild08').compressed)).toEqual(second);
  });

  it('keeps a valid predecessor when the following cache entry is truncated', () => {
    const first = cacheEntry('prontera', 1, 1, Buffer.from([0]));
    const second = cacheEntry('prt_fild08', 1, 1, Buffer.from([1]));
    for (const partial of [second.subarray(0, 10), second.subarray(0, -1)]) {
      expect([...parseRathenaMapCache(mapCache([first, partial])).keys()]).toEqual(['prontera']);
    }
  });

  it('rejects incomplete headers, empty names and invalid entry sizes', () => {
    expect(parseRathenaMapCache(Buffer.alloc(7)).size).toBe(0);
    expect(parseRathenaMapCache(mapCache([cacheEntry('', 1, 1, Buffer.from([0]))])).size).toBe(0);
    for (const [offset, value] of [[12, 0], [14, -1], [16, 0], [16, -1], [16, 10000]]) {
      const entry = cacheEntry('prontera', 1, 1, Buffer.from([0]));
      if (offset === 16) entry.writeInt32LE(value, offset);
      else entry.writeInt16LE(value, offset);
      expect(parseRathenaMapCache(mapCache([entry])).size).toBe(0);
    }
  });
});
