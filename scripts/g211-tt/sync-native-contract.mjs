// G8L-211 TT-W: copy Native's generated contract files into docs/g211/native-contract/ and write manifest.json (nothing else).
// Usage: node scripts/g211-tt/sync-native-contract.mjs --native <ghost-island-rathena checkout> [--ref origin/main]
// The copies are byte for byte (no EOL conversion: .gitattributes marks the directory -text); the manifest holds the Native sha and
// the sha256 of each copy. A file Native does not have yet (TT-N not merged) is listed as pending, never invented here.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sha256, DERIVED_FILES } from '../lib/g211-tt/pins.mjs';
import { readNativeSources, extract, contractOf, serialize, CONTRACT_NAME } from './extract-standby-reasons.mjs';

// persistent_agent_commands.json is Native's own command registry (its "add ONE entry to commands[]" list, conf/): the Native action names a
// table row may use are measured against it (review M1). The others are generated files of tools/pa-command-contract/.
export const CONTRACT_FILES = Object.freeze(['command-actions.json', 'notify-fields.json', 'persistent_agent_commands.json', 'reason-codes.json', 'reject-sites.json', 'result-sites.json']);
const NATIVE_DIR = 'tools/pa-command-contract';
export const nativePath = name => (name === 'persistent_agent_commands.json' ? `conf/${name}` : `${NATIVE_DIR}/${name}`);
export const COPY_DIR = new URL('../../docs/g211/native-contract/', import.meta.url);

const git = (repo, args) => execFileSync('git', ['-C', repo, ...args], { maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
export function readNativeFiles(repo, ref = 'origin/main') {
  // Resolve once: a shared ref may advance while the copies are being read.
  const sha = git(repo, ['rev-parse', '--verify', `${ref}^{commit}`]).toString().trim();
  const files = new Map();
  for (const name of CONTRACT_FILES) {
    try { files.set(name, git(repo, ['show', `${sha}:${nativePath(name)}`])); } catch { /* not in Native (yet) */ }
  }
  return { files, sha };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const arg = name => process.argv[process.argv.indexOf(name) + 1];
  const repo = process.argv.includes('--native') ? arg('--native') : null;
  if (!repo) { console.error('usage: sync-native-contract.mjs --native <repo> [--ref origin/main]'); process.exit(2); }
  const { files, sha } = readNativeFiles(repo, process.argv.includes('--ref') ? arg('--ref') : 'origin/main');
  // Validate the derived contract before touching any pin or advancing the lock.
  const result = extract(readNativeSources({ repo, ref: sha }).files);
  if (result.errors.length) throw new Error(result.errors.join('\n'));
  const text = serialize(contractOf(result, sha));
  const derived = { [CONTRACT_NAME]: { sha256: sha256(text), nativeSha: sha, by: 'scripts/g211-tt/extract-standby-reasons.mjs' } };
  mkdirSync(COPY_DIR, { recursive: true });
  for (const name of readdirSync(COPY_DIR)) if (name !== 'manifest.json' && !DERIVED_FILES.includes(name)) rmSync(new URL(name, COPY_DIR));
  for (const [name, buffer] of files) writeFileSync(new URL(name, COPY_DIR), buffer);
  writeFileSync(new URL(CONTRACT_NAME, COPY_DIR), text);
  const manifest = {
    _comment: 'Pinned copies of Native tools/pa-command-contract/*.json and conf/persistent_agent_commands.json. Written by scripts/g211-tt/sync-native-contract.mjs; never edit by hand.',
    nativeSha: sha,
    files: Object.fromEntries([...files].map(([name, buffer]) => [name, sha256(buffer)])),
    pending: CONTRACT_FILES.filter(name => !files.has(name)),
    ...(derived ? { derived } : {}),
  };
  writeFileSync(new URL('manifest.json', COPY_DIR), JSON.stringify(manifest, null, 1) + '\n');
  console.log(`synced ${files.size} files from ${sha.slice(0, 9)}; pending: ${manifest.pending.join(', ') || 'none'}`);
}
