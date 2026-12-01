import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {runtimeFiles} from './lib/web-manifest-runtime.mjs';

const git = (repo, ...args) => execFileSync('git', ['-C', repo, ...args], {
  windowsHide:true, maxBuffer:64 << 20, stdio:['pipe', 'pipe', 'pipe'],
});
const sha16 = bytes => createHash('sha256').update(Buffer.from(bytes.toString('latin1').replaceAll('\r', ''), 'latin1')).digest('hex').slice(0, 16);
function staticFiles(snapshot, required = false) {
  const catalog = 'scripts/dashboard-static-files.json';
  if (required && !snapshot.tree.has(catalog)) throw Error('STATIC_CATALOG_REQUIRED');
  const files = snapshot.tree.has(catalog) ? JSON.parse(snapshot.read(catalog)).files : [];
  if (!Array.isArray(files) || files.some(p => typeof p !== 'string' || !safePath(p))) throw Error('STATIC_CATALOG_INVALID');
  return new Set(files.map(p => 'ops/ro-stack/dashboard/' + p));
}
// Registered ops scripts are placed by deploy-211 as an ops item (RUNBOOK.md "ops 項"), not left as TOOL/SERVER.
function opsScripts(snapshot) {
  const registry = 'ops/ro-stack/deploy-211/ops-lifecycle-scripts.json';
  if (!snapshot.tree.has(registry)) return new Set();
  return new Set(JSON.parse(snapshot.read(registry)).scripts.map(p => 'ops/ro-stack/' + p));
}
const safePath = p => !/[\t\r\n\\]/.test(p) && !p.startsWith('/') && !p.split('/').includes('..');
function snapshot(repo, ref) {
  const sha = git(repo, 'rev-parse', '--verify', `${ref}^{commit}`).toString('utf8').trim();
  const entries = git(repo, 'ls-tree', '-rz', sha).toString('utf8').split('\0').filter(Boolean);
  const tree = new Map(entries.map(row => {
    const at = row.indexOf('\t');
    const [mode, type, oid] = row.slice(0, at).split(' '), name = row.slice(at + 1);
    if (!safePath(name)) throw Error('UNSAFE_GIT_PATH');
    return [name, {mode, type, oid}];
  }));
  const cache = new Map();
  return {sha, tree, read(name) {
    const entry = tree.get(name);
    if (!entry || entry.type !== 'blob' || !['100644', '100755'].includes(entry.mode)) throw Error('REGULAR_GIT_FILE_REQUIRED: ' + name);
    if (!cache.has(entry.oid)) cache.set(entry.oid, git(repo, 'cat-file', 'blob', entry.oid));
    return cache.get(entry.oid);
  }};
}

// Git-only inventory: no checkout, Production, config, private tree or runtime IO.
export function makeWebManifest(repo, target, base, {registryRef} = {}) {
  const before = snapshot(repo, base), after = snapshot(repo, target);
  const registryText = registryRef ? snapshot(repo, registryRef).read('ops/ro-stack/gacha-media.mjs').toString('utf8') : undefined;
  const runtime = runtimeFiles([...after.tree.keys()], p => after.read(p), {registryText});
  // Historical bases predate the registry convention; still collect their declared payload.
  const previous = runtimeFiles([...before.tree.keys()], p => before.read(p), {validateReads:false});
  const currentStatic = staticFiles(after, true), previousStatic = staticFiles(before);
  const staticPath = p => currentStatic.has(p) || p.startsWith('public/');
  const wasStatic = p => previousStatic.has(p) || p.startsWith('public/');
  const changes = new Map();
  const diff = git(repo, 'diff', '--no-renames', '--name-status', '-z', before.sha, after.sha).toString('utf8').split('\0');
  for (let i = 0; i + 1 < diff.length; i += 2) changes.set(diff[i + 1], diff[i]);
  const wanted = new Set(runtime.files), ops = opsScripts(after);
  for (const p of changes.keys()) {
    if (staticPath(p) || p.startsWith('ops/ro-stack/') && !p.includes('/tests/') ||
        !after.tree.has(p) && (previous.files.has(p) || wasStatic(p))) wanted.add(p);
  }
  const rows = [];
  for (const p of [...wanted].sort()) {
    const old = before.tree.get(p), current = after.tree.get(p);
    const isRuntime = runtime.files.has(p), isStatic = staticPath(p);
    let category = ops.has(p) ? 'OPS' : isRuntime ? isStatic ? 'SERVER+STATIC' : 'SERVER' : isStatic ? 'STATIC' : 'TOOL';
    const status = changes.get(p) || '=';
    if (!current) category = previous.files.has(p) || wasStatic(p) ? 'REMOVE' : 'TOOL';
    else if (old?.oid === current.oid) category = 'SKIP-已上';
    rows.push([category, status, p, before.sha, old ? sha16(before.read(p)) : 'ABSENT',
      after.sha, current ? sha16(after.read(p)) : 'DELETED', '-']);
  }
  const header = ['類別', '狀態', '路徑', '正式機預期 commit', '預期 sha256(LF)', '目標 commit', '目標 sha256(LF)', 'PR'];
  return [header, ...rows].map(row => row.join('\t')).join('\n') + '\n';
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [target, base, flag, registryRef, ...extra] = process.argv.slice(2);
    if (!target || !base || flag && (flag !== '--registry-ref' || !registryRef) || extra.length) {
      throw Error('Usage: REPO=<git repo> bash scripts/make-web-manifest.sh <target> <base> [--registry-ref <commit>]');
    }
    process.stdout.write(makeWebManifest(process.env.REPO || path.resolve(import.meta.dirname, '..'), target, base, {registryRef}));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
