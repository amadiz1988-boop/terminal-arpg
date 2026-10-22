// G8L-211 TT: the pinned copies of Native's generated contract files (docs/g211/native-contract/). Nobody edits them by hand:
// the manifest holds the Native sha and the sha256 of every copy; with a Native checkout the copies must equal Native's files
// byte for byte (same convention as P-GUARD's NATIVE_REPO / NATIVE_REF). Pure functions over Maps of Buffers.
import { createHash } from 'node:crypto';
import { mutant } from './mutant.mjs';

export const sha256 = buffer => createHash('sha256').update(buffer).digest('hex');

// Web-derived files in the same directory: Native has no such table, so a Web script derives it from Native source and records it in
// manifest.derived {name:{sha256, nativeSha, by}}. Same rules as a copy (no hand edits, hash checked); its generator compares it with Native.
// standby-reasons.json: every code live_standby_reason can push (scripts/g211-tt/extract-standby-reasons.mjs).
export const DERIVED_FILES = Object.freeze(['standby-reasons.json']);

// files: Map name -> Buffer (every file in the directory except manifest.json); manifest: { nativeSha, files:{name:sha256}, pending:[{file,until}], derived }
export function verifyManifest({ files, manifest }) {
  const failures = [];
  if (!/^[0-9a-f]{7,40}$/.test(String(manifest?.nativeSha ?? ''))) failures.push('PIN_HASH:manifest nativeSha is missing or not a git sha');
  const listed = manifest?.files ?? {};
  for (const [name, hash] of Object.entries(listed)) {
    const buffer = files.get(name);
    if (!buffer) failures.push(`PIN_MISSING:${name} is in the manifest but not in the directory`);
    else if (!mutant('M19') && sha256(buffer) !== hash) failures.push(`PIN_HASH:${name} differs from the manifest (hand-edited? re-sync with sync-native-contract.mjs)`);
  }
  const derived = Object.fromEntries(Object.entries(manifest?.derived ?? {}).filter(([name]) => DERIVED_FILES.includes(name)));
  for (const [name, entry] of Object.entries(derived)) {
    const buffer = files.get(name);
    if (!buffer) failures.push(`PIN_MISSING:${name} is in the manifest but not in the directory`);
    else if (!mutant('M19') && sha256(buffer) !== entry?.sha256) failures.push(`PIN_HASH:${name} differs from the manifest (hand-edited? re-run ${entry?.by ?? 'its generator'} --write)`);
  }
  for (const name of files.keys()) if (!Object.hasOwn(listed, name) && !Object.hasOwn(derived, name)) failures.push(`PIN_EXTRA:${name} is not in the manifest`);
  return failures;
}

// native: Map name -> Buffer read from NATIVE_REPO@NATIVE_REF (tools/pa-command-contract/<name>). A derived file is not a Native file.
export function compareWithNative({ files, native }) {
  const failures = [];
  for (const [name, buffer] of files) {
    if (DERIVED_FILES.includes(name)) continue;
    const theirs = native.get(name);
    if (!theirs) failures.push(`PIN_DIFF:${name} does not exist in Native`);
    else if (!buffer.equals(theirs)) failures.push(`PIN_DIFF:${name} differs from Native (sync again)`);
  }
  return failures;
}
