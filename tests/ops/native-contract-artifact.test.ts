import {expect, it} from 'vitest';
import {readFileSync} from 'node:fs';
import {sha256, verifyManifest, compareWithNative} from '../../scripts/lib/g211-tt/pins.mjs';
import {CONTRACT_FILES} from '../../scripts/g211-tt/sync-native-contract.mjs';

const name = 'standby-reasons.json';
const bytes = readFileSync(new URL('../../docs/g211/native-contract/' + name, import.meta.url));
const manifest = JSON.parse(readFileSync(new URL('../../docs/g211/native-contract/manifest.json', import.meta.url), 'utf8'));
it('standby is a Native copy, with full-file hash coverage rather than a Web-derived exemption', () => {
  expect(CONTRACT_FILES).toContain(name);
  expect(manifest.files[name]).toBe(sha256(bytes));
  expect(manifest.derived).toBeUndefined();
  const files = new Map([[name, bytes]]);
  expect(compareWithNative({files, native: files})).toEqual([]);
  const changed = Buffer.concat([bytes, Buffer.from('\n')]);
  expect(compareWithNative({files, native: new Map([[name, changed]])})).toEqual([`PIN_DIFF:${name} differs from Native (sync again)`]);
  expect(verifyManifest({files: new Map([[name, changed]]), manifest: {nativeSha: manifest.nativeSha, files: {[name]: sha256(bytes)}}}))
    .toEqual([`PIN_HASH:${name} differs from the manifest (hand-edited? re-sync with sync-native-contract.mjs)`]);
  expect(verifyManifest({files, manifest: {nativeSha: manifest.nativeSha, files: {}, derived: {[name]: {sha256: sha256(bytes)}}}}))
    .toEqual([`PIN_EXTRA:${name} is not in the manifest`]);
});
