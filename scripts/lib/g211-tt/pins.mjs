// G8L-211 TT: the pinned copies of Native's generated contract files (docs/g211/native-contract/). Nobody edits them by hand:
// the manifest holds the Native sha and the sha256 of every copy; with a Native checkout the copies must equal Native's files
// byte for byte (same convention as P-GUARD's NATIVE_REPO / NATIVE_REF). Pure functions over Maps of Buffers.
import { createHash } from 'node:crypto';
import { mutant } from './mutant.mjs';

export const sha256 = buffer => createHash('sha256').update(buffer).digest('hex');

// files: Map name -> Buffer (every file in the directory except manifest.json); manifest: { nativeSha, files:{name:sha256}, pending:[{file,until}] }
export function verifyManifest({ files, manifest }) {
  const failures = [];
  if (!/^[0-9a-f]{7,40}$/.test(String(manifest?.nativeSha ?? ''))) failures.push('PIN_HASH:manifest nativeSha is missing or not a git sha');
  const listed = manifest?.files ?? {};
  for (const [name, hash] of Object.entries(listed)) {
    const buffer = files.get(name);
    if (!buffer) failures.push(`PIN_MISSING:${name} is in the manifest but not in the directory`);
    else if (!mutant('M19') && sha256(buffer) !== hash) failures.push(`PIN_HASH:${name} differs from the manifest (hand-edited? re-sync with sync-native-contract.mjs)`);
  }
  for (const name of files.keys()) if (!Object.hasOwn(listed, name)) failures.push(`PIN_EXTRA:${name} is not in the manifest`);
  return failures;
}

// native: Map name -> Buffer read from NATIVE_REPO@NATIVE_REF (tools/pa-command-contract/<name>); every copy, standby-reasons.json included, must equal Native's file byte for byte.
export function compareWithNative({ files, native }) {
  const failures = [];
  for (const [name, buffer] of files) {
    const theirs = native.get(name);
    if (!theirs) failures.push(`PIN_DIFF:${name} does not exist in Native`);
    else if (!buffer.equals(theirs)) failures.push(`PIN_DIFF:${name} differs from Native (sync again)`);
  }
  return failures;
}
