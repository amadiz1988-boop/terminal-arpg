// G8L-211 TT-W: copy Native's generated contract files into docs/g211/native-contract/ and write manifest.json (nothing else).
// Usage: node scripts/g211-tt/sync-native-contract.mjs --native <ghost-island-rathena checkout> [--ref origin/main] [--check]
// --check writes nothing: it reads the same files at the ref (default: the manifest's nativeSha) and fails if the committed copies or manifest differ.
// The copies are byte for byte (no EOL conversion: .gitattributes marks the directory -text); the manifest holds the Native sha and
// the sha256 of each copy. A file Native does not have yet (TT-N not merged) is listed as pending, never invented here.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sha256 } from '../lib/g211-tt/pins.mjs';
import { STANDBY_FILE, readStandbyArtifact } from '../lib/g211-tt/standby-contract.mjs';

// persistent_agent_commands.json is Native's own command registry (its "add ONE entry to commands[]" list, conf/): the Native action names a
// table row may use are measured against it (review M1). The others are generated files of tools/pa-command-contract/.
// standby-reasons.json is Native's authority-table output (standby-reason-table.json + generator): a plain copy like the rest, not a Web derivation.
export const CONTRACT_FILES = Object.freeze(['command-actions.json', 'notify-fields.json', 'persistent_agent_commands.json', 'reason-codes.json', 'reject-sites.json', 'result-sites.json', STANDBY_FILE]);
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

export function manifestOf(files, sha) {
  return {
    _comment: 'Pinned copies of Native tools/pa-command-contract/*.json and conf/persistent_agent_commands.json. Written by scripts/g211-tt/sync-native-contract.mjs; never edit by hand.',
    nativeSha: sha,
    files: Object.fromEntries([...files].map(([name, buffer]) => [name, sha256(buffer)])),
    pending: CONTRACT_FILES.filter(name => !files.has(name)),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const arg = name => process.argv[process.argv.indexOf(name) + 1];
  const repo = process.argv.includes('--native') ? arg('--native') : null;
  const check = process.argv.includes('--check');
  if (!repo) { console.error('usage: sync-native-contract.mjs --native <repo> [--ref origin/main] [--check]'); process.exit(2); }
  const committed = () => JSON.parse(readFileSync(new URL('manifest.json', COPY_DIR), 'utf8'));
  const ref = process.argv.includes('--ref') ? arg('--ref') : check ? committed().nativeSha : 'origin/main';
  const { files, sha } = readNativeFiles(repo, ref);
  // Validate the standby artifact before touching any pin or advancing the lock; a bad or missing artifact never falls back to C++.
  if (!files.has(STANDBY_FILE)) throw new Error(`STANDBY_ARTIFACT_MISSING:${STANDBY_FILE} is not in Native ${sha}`);
  const { errors } = readStandbyArtifact(files.get(STANDBY_FILE));
  if (errors.length) throw new Error(errors.join('\n'));
  const manifest = manifestOf(files, sha);
  if (check) {
    const failures = [];
    if (JSON.stringify(committed()) !== JSON.stringify(manifest)) failures.push('SYNC_DRIFT:manifest.json differs from what a sync of this ref would write');
    for (const [name, buffer] of files) {
      let have = null;
      try { have = readFileSync(new URL(name, COPY_DIR)); } catch { /* missing copy */ }
      if (!have || !have.equals(buffer)) failures.push(`SYNC_DRIFT:${name} differs from Native ${sha.slice(0, 9)}`);
    }
    for (const name of readdirSync(COPY_DIR)) if (name !== 'manifest.json' && !files.has(name)) failures.push(`SYNC_DRIFT:${name} is not a Native contract file`);
    if (failures.length) { console.error(failures.join('\n')); process.exit(1); }
    console.log(`sync --check: ${files.size} files equal Native ${sha.slice(0, 9)}`);
  } else {
    mkdirSync(COPY_DIR, { recursive: true });
    for (const name of readdirSync(COPY_DIR)) if (name !== 'manifest.json') rmSync(new URL(name, COPY_DIR));
    for (const [name, buffer] of files) writeFileSync(new URL(name, COPY_DIR), buffer);
    writeFileSync(new URL('manifest.json', COPY_DIR), JSON.stringify(manifest, null, 1) + '\n');
    console.log(`synced ${files.size} files from ${sha.slice(0, 9)}; pending: ${manifest.pending.join(', ') || 'none'}`);
  }
}
