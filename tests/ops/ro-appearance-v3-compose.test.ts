// G8L-211 U4c: v3 root composition keeps the published raw array and takes every v2 field from the new RAP root.
import { test, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { rawBrowserStore } from './fixtures/appearance-raw-browser-case.mjs';
import { composeV3Root, readRootJson } from '../../scripts/lib/ro-appearance-v3-compose.mjs';
import { brotliCompressSync } from 'node:zlib';

const oldV3 = rawBrowserStore().root;
const { raw: _raw, ...v2fields } = oldV3;
const newV2 = { ...v2fields, schema: 'ro-appearance-root-v2', assetSet: 'c'.repeat(64) };

test('keeps raw verbatim, replaces v2 fields, names the file by content hash', () => {
  const r = composeV3Root(newV2, oldV3);
  expect(r.root.raw).toEqual(oldV3.raw);
  expect(r.root.assetSet).toBe('c'.repeat(64));
  expect(r.root.schema).toBe('ro-appearance-root-v3');
  expect(r.rootRel).toBe(`root.${createHash('sha256').update(r.bytes).digest('hex').slice(0, 16)}.json`);
  expect(readRootJson(r.encoded)).toEqual(r.root);
  expect(composeV3Root(newV2, oldV3).rootRel).toBe(r.rootRel); // deterministic
});
test('composing the old v2 fields with the old raw reproduces the published root byte for byte', () => {
  const r = composeV3Root({ ...v2fields, schema: 'ro-appearance-root-v2' }, oldV3);
  expect(r.bytes.equals(Buffer.from(JSON.stringify(oldV3)))).toBe(true);
});
test('rejects wrong schemas, missing/empty raw, and invalid v2 content', () => {
  expect(() => composeV3Root({ ...newV2, schema: 'ro-appearance-root-v3' }, oldV3)).toThrow(/must be v2/);
  expect(() => composeV3Root(undefined, oldV3)).toThrow(/must be v2/);
  expect(() => composeV3Root(newV2, { ...oldV3, schema: 'ro-appearance-root-v2' })).toThrow(/must be v3/);
  expect(() => composeV3Root(newV2, { ...oldV3, raw: undefined })).toThrow(/raw descriptors/);
  expect(() => composeV3Root(newV2, { ...oldV3, raw: [] })).toThrow(/raw descriptors/);
  expect(() => composeV3Root({ ...newV2, assetSet: 'zz' }, oldV3)).toThrow();
  expect(() => composeV3Root(null, null)).toThrow();
});
test('readRootJson refuses oversized decoded roots', () => {
  expect(() => readRootJson(brotliCompressSync(Buffer.from(`"${'x'.repeat(1024 * 1024)}"`)))).toThrow();
});
test('refuses a root whose encoded size exceeds the 16 KiB root budget', () => {
  const hair: Record<string, number> = {};
  for (let i = 0; i < 6000; i++) hair[String(i)] = 1 + ((i * 2654435761) >>> 7);
  const big = { ...newV2, hairMap: { ...newV2.hairMap, M: hair } };
  expect(() => composeV3Root(big, oldV3)).toThrow(/budget root/);
});
