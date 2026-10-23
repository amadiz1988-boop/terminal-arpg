// npm builds only in the run directory; promotion and rollback verify every byte.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const names = ['package.json', 'package-lock.json'];
const sha = (file) => fs.existsSync(file) ? hash(fs.readFileSync(file)) : 'ABSENT';
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const requireEqual = (a, b, why) => { if (!equal(a, b)) throw Error(why); };
function noLinks(file) {
  let current = path.resolve(file);
  for (;;) {
    if (fs.existsSync(current) && fs.lstatSync(current).isSymbolicLink()) throw Error(`LINK_REFUSED: ${current}`);
    const parent = path.dirname(current);
    if (parent === current) return;
    current = parent;
  }
}
function tree(dir) {
  noLinks(dir);
  if (!fs.existsSync(dir)) return 'ABSENT';
  const entries = [];
  function walk(current, rel) {
    for (const name of fs.readdirSync(current).sort()) {
      const file = path.join(current, name), key = rel + name, stat = fs.lstatSync(file);
      if (stat.isSymbolicLink()) throw Error(`LINK_REFUSED: ${file}`);
      if (stat.isDirectory()) { entries.push([key + '/', 'directory']); walk(file, key + '/'); }
      else if (stat.isFile()) entries.push([key, sha(file)]);
      else throw Error(`UNSUPPORTED_TREE_ENTRY: ${file}`);
    }
  }
  walk(dir, '');
  return hash(JSON.stringify(entries));
}
const packages = (dir) => names.map((name) => { noLinks(path.join(dir, name)); return sha(path.join(dir, name)); });
const bundle = (dir) => ({ tree: tree(path.join(dir, 'node_modules')), packages: packages(dir) });
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const save = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2));
const inside = (root, file) => { const rel = path.relative(root, file); return rel && !rel.startsWith('..') && !path.isAbsolute(rel); };

function normalizePaths(paths) {
  const encoded = Buffer.from(JSON.stringify(paths)).toString('base64');
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', fileURLToPath(new URL('paths.ps1', import.meta.url)), '-EncodedPaths', encoded], {
    encoding: 'utf8', timeout: 30000, windowsHide: true,
  });
  if (result.error || result.status !== 0) throw Error((result.stderr || result.error?.message || 'PATH_NORMALIZATION_FAILED').trim());
  return JSON.parse(result.stdout);
}
function fixtureRoot(root, target, run, candidate, canonical) {
  noLinks(root);
  if (path.relative(root, canonical) === '' || inside(root, canonical) || inside(canonical, root)) throw Error('FIXTURE_OVERLAPS_PRODUCTION');
  const scan = (dir) => {
    noLinks(dir);
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return;
    for (const name of fs.readdirSync(dir)) scan(path.join(dir, name));
  };
  for (const file of [target, run, candidate].filter(Boolean)) {
    if (!inside(root, file)) throw Error('FIXTURE_PATH_OUTSIDE_ROOT');
    scan(file);
  }
  for (const [a, b] of [[target, run], [target, candidate]].filter((pair) => pair.every(Boolean))) {
    if (path.relative(a, b) === '' || inside(a, b) || inside(b, a)) throw Error('FIXTURE_PATHS_OVERLAP');
  }
  return { filesystem_only: true };
}
function install(stage, run) {
  // cmd is needed for npm.cmd on Windows. No candidate path enters its command string.
  const result = spawnSync(process.platform === 'win32' ? process.env.ComSpec || 'cmd.exe' : 'npm',
    process.platform === 'win32' ? ['/d', '/s', '/c', 'npm ci --omit=dev --no-audit --no-fund'] : ['ci', '--omit=dev', '--no-audit', '--no-fund'],
    { cwd: stage, encoding: 'utf8', timeout: 300000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  fs.writeFileSync(path.join(run, 'npm-ci.log'), (result.stdout || '') + (result.stderr || ''));
  if (result.error || result.status !== 0) throw Error(`NPM_CI_FAILED: ${result.error?.message || result.status}; see npm-ci.log`);
  fs.mkdirSync(path.join(stage, 'node_modules'), { recursive: true });
}
function plan(target, run, candidate, storagePlan) {
  noLinks(candidate);
  const supplied = packages(candidate);
  if (supplied.every((value) => value === 'ABSENT')) return null;
  for (const [a, b] of [[target, run], [target, candidate]]) {
    if (path.relative(a, b) === '' || inside(a, b) || inside(b, a)) throw Error('DEPENDENCY_PATHS_OVERLAP');
  }
  if (supplied.includes('ABSENT')) throw Error('DEPENDENCY_PACKAGE_PAIR_REQUIRED');
  const before = packages(target);
  if (before[1] === supplied[1]) return { changed: false };
  const stage = path.join(run, 'npm-stage'), receipt = path.join(run, 'npm-stage.json');
  const pre = bundle(target);
  let staged;
  if (!fs.existsSync(receipt)) {
    if (fs.existsSync(stage)) throw Error('INCOMPLETE_NPM_STAGE(use a new DeployId)');
    if (!storagePlan) throw Error('NPM_STORAGE_PLAN_REQUIRED');
    const capacity = read(storagePlan);
    if (path.relative(normalizePaths([capacity.outputRoot]).paths[0], stage) !== '' || capacity.operation !== 'build') throw Error('NPM_STORAGE_PLAN_WRONG_OUTPUT');
    const guard = spawnSync(process.execPath, ['--max-old-space-size=512', fileURLToPath(new URL('../../../scripts/storage-budget-guard.mjs', import.meta.url)), '--plan', storagePlan], { encoding: 'utf8', timeout: 30000, windowsHide: true });
    fs.writeFileSync(path.join(run, 'npm-capacity.json'), (guard.stdout || '') + (guard.stderr || ''));
    if (guard.status !== 0) throw Error('NPM_STORAGE_PREFLIGHT_FAILED');
    fs.copyFileSync(storagePlan, path.join(run, 'npm-storage-plan.json'));
    fs.mkdirSync(stage, { recursive: true });
    for (const name of names) fs.copyFileSync(path.join(candidate, name), path.join(stage, name));
    install(stage, run);
    requireEqual(packages(stage), supplied, 'NPM_CHANGED_PACKAGE_FILES');
    staged = { pre, post: bundle(stage), supplied };
    save(receipt, staged);
  } else staged = read(receipt);
  requireEqual(staged.supplied, supplied, 'CANDIDATE_PACKAGES_CHANGED_SINCE_STAGE');
  requireEqual(staged.pre, pre, 'TARGET_DEPENDENCIES_CHANGED_SINCE_STAGE');
  requireEqual(staged.post, bundle(stage), 'STAGE_TREE_CHANGED');
  const state = { changed: true, pre, post: staged.post, stage, actions: ['npm ci --omit=dev', 'backup node_modules + package.json + package-lock.json', 'swap dependency tree', 'verify dependency tree'] };
  return { ...state, fingerprint: hash(JSON.stringify(state)) };
}
function getRecord(run) {
  return read(path.join(run, 'record.json'));
}
function backupDir(record, target) {
  return path.join(target, 'deploy-backups', record.deploy_id, 'prev');
}
function verifyBackup(record, target) {
  const dir = backupDir(record, target);
  requireEqual(bundle(dir), record.dependencies.pre, 'DEPENDENCY_BACKUP_CHANGED');
  return dir;
}
function replaceTree(source, target, expected, phase = 'swap') {
  const next = target + `.g211-${phase}-next`, previous = target + `.g211-${phase}-previous`;
  if (phase === 'restore' && fs.existsSync(next)) {
    tree(next); // Reject links before cleaning this transaction's interrupted copy.
    fs.rmSync(next, { recursive: true });
  }
  if (fs.existsSync(next) || (phase !== 'restore' && fs.existsSync(previous))) throw Error('DEPENDENCY_TEMP_EXISTS');
  try {
    if (expected !== 'ABSENT') {
      fs.cpSync(source, next, { recursive: true, verbatimSymlinks: true });
      requireEqual(tree(next), expected, 'DEPENDENCY_COPY_HASH_MISMATCH');
    }
    if (fs.existsSync(target)) {
      if (fs.existsSync(previous)) fs.rmSync(previous, { recursive: true });
      fs.renameSync(target, previous);
    }
    if (expected !== 'ABSENT') fs.renameSync(next, target);
    requireEqual(tree(target), expected, 'DEPENDENCY_TREE_VERIFY_FAILED');
    fs.rmSync(previous, { recursive: true, force: true });
  } finally {
    fs.rmSync(next, { recursive: true, force: true });
  }
}
function command(mode, target, run, candidate, storagePlan) {
  noLinks(target); noLinks(run);
  if (mode === 'plan') return plan(target, run, candidate, storagePlan);
  const record = mode === 'backup' ? read(path.join(run, 'plan.json')) : getRecord(run);
  const deps = record.dependencies;
  if (!deps?.changed) return null;
  deps.stage = normalizePaths([deps.stage]).paths[0];
  const dir = backupDir(record, target);
  if (mode === 'backup') {
    requireEqual(bundle(target), deps.pre, 'DEPENDENCIES_CHANGED_BEFORE_BACKUP');
    if (deps.pre.tree !== 'ABSENT') fs.cpSync(path.join(target, 'node_modules'), path.join(dir, 'node_modules'), { recursive: true, verbatimSymlinks: true });
    verifyBackup(record, target);
  } else if (mode === 'apply') {
    verifyBackup(record, target);
    requireEqual(bundle(deps.stage), deps.post, 'STAGE_TREE_CHANGED');
    requireEqual(tree(path.join(target, 'node_modules')), deps.pre.tree, 'TARGET_TREE_CHANGED_BEFORE_SWAP');
    replaceTree(path.join(deps.stage, 'node_modules'), path.join(target, 'node_modules'), deps.post.tree);
    requireEqual(bundle(target), deps.post, 'DEPENDENCY_POST_VERIFY_FAILED');
  } else if (mode === 'check-rollback') {
    verifyBackup(record, target);
    const now = bundle(target);
    const interruptedSwap = now.tree === 'ABSENT' && tree(path.join(target, 'node_modules.g211-swap-previous')) === deps.pre.tree;
    const interruptedRestore = now.tree === 'ABSENT' && tree(path.join(target, 'node_modules.g211-restore-previous')) === deps.post.tree;
    if (![deps.pre.tree, deps.post.tree].includes(now.tree) && !interruptedSwap && !interruptedRestore) throw Error('TARGET_TREE_UNKNOWN_STATE');
    for (let i = 0; i < names.length; i++) if (![deps.pre.packages[i], deps.post.packages[i]].includes(now.packages[i])) throw Error('TARGET_PACKAGE_UNKNOWN_STATE');
    return { changed: true, fingerprint: hash(JSON.stringify({ now, deps })), tree: now.tree, previous_tree: deps.pre.tree };
  } else if (mode === 'restore') {
    verifyBackup(record, target);
    const saved = tree(path.join(target, 'node_modules.g211-restore-previous'));
    if (saved !== 'ABSENT' && ![deps.pre.tree, deps.post.tree].includes(saved)) throw Error('RESTORE_PREVIOUS_TREE_UNKNOWN');
    if (tree(path.join(target, 'node_modules')) !== deps.pre.tree) {
      replaceTree(path.join(dir, 'node_modules'), path.join(target, 'node_modules'), deps.pre.tree, 'restore');
    }
    requireEqual(bundle(target), deps.pre, 'DEPENDENCY_RESTORE_VERIFY_FAILED');
  } else throw Error(`UNKNOWN_DEPENDENCY_COMMAND: ${mode}`);
  return { tree: tree(path.join(target, 'node_modules')) };
}
try {
  const [mode, ...args] = process.argv.slice(2);
  const normalized = normalizePaths(args);
  const result = mode === 'fixture'
    ? fixtureRoot(normalized.paths[0], normalized.paths[1], normalized.paths[2], normalized.paths[3], normalized.production_parent)
    : command(mode, ...normalized.paths);
  console.log(JSON.stringify(result));
} catch (error) { console.error(error.message); process.exitCode = 2; }
