// Manual mutation driver: load hooks change helper source in memory, never on disk.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const mutations = [
  { name: 'reinstall-unchanged-lock', test: 'unchanged lock', from: "if (before[1] === supplied[1]) return { changed: false };", to: '/* deliberately reinstall unchanged lock */' },
  { name: 'ignore-tree-hashes', test: 'Execute refuses target drift', from: 'return hash(JSON.stringify(entries));', to: "return 'deliberately-ignore-tree-bytes';" },
  { name: 'accept-corrupt-backup', test: 'check-rollback refuses backup', from: "requireEqual(bundle(dir), record.dependencies.pre, 'DEPENDENCY_BACKUP_CHANGED');", to: '/* deliberately accept corrupt backup */' },
  { name: 'omit-tree-restore', test: 'Execute promotes', from: "replaceTree(path.join(dir, 'node_modules'), path.join(target, 'node_modules'), deps.pre.tree, 'restore');", to: '/* deliberately omit tree restore */' },
  { name: 'R1-drop-fixture-outside-root', test: 'outside-root guard', from: "throw Error('FIXTURE_PATH_OUTSIDE_ROOT');", to: ';' },
  { name: 'R2-drop-production-overlap', test: 'production-overlap guard', from: "throw Error('FIXTURE_OVERLAPS_PRODUCTION');", to: ';' },
  { name: 'R3-drop-fixture-scan', test: 'fixture admission rejects an internal directory link', from: '    scan(file);', to: '    /* deliberately omit fixture scan */' },
  { name: 'R4-drop-fixture-paths-overlap', test: 'fixture-overlap guard', from: "throw Error('FIXTURE_PATHS_OVERLAP');", to: ';' },
  { name: 'R5-drop-package-pair-required', test: 'dependency plan requires both package files', from: "throw Error('DEPENDENCY_PACKAGE_PAIR_REQUIRED');", to: ';' },
  { name: 'R6-drop-storage-plan-required', test: 'changed-lock staging requires an explicit capacity plan', from: "throw Error('NPM_STORAGE_PLAN_REQUIRED');", to: ';' },
  { name: 'R7-drop-unknown-target-state', test: 'check-rollback refuses target tree corruption', from: "throw Error('TARGET_TREE_UNKNOWN_STATE');", to: ';' },
  { name: 'R8-drop-temp-exists', test: 'a failed dependency swap', from: "throw Error('DEPENDENCY_TEMP_EXISTS');", to: ';' },
  { name: 'R9-no-interrupted-swap', test: 'rollback recovers an interrupted swap rename', from: "const interruptedSwap = now.tree === 'ABSENT' &&", to: 'const interruptedSwap = false &&' },
  { name: 'R10-drop-restore-previous-unknown', test: 'restore refuses an unknown saved previous tree', from: "throw Error('RESTORE_PREVIOUS_TREE_UNKNOWN');", to: ';' },
  { name: 'R11-drop-dependency-paths-overlap', test: 'dependency plan rejects candidate equal to target', from: "throw Error('DEPENDENCY_PATHS_OVERLAP');", to: ';' },
  { name: 'R12-drop-npm-changed-package-files', test: 'npm lifecycle may not rewrite either staged package file', from: "requireEqual(packages(stage), supplied, 'NPM_CHANGED_PACKAGE_FILES');", to: ';' },
];
const root = fs.mkdtempSync(path.resolve('../g211-npm-mutations-'));
const hook = path.join(root, 'hook.mjs');
const applied = path.join(root, 'applied.txt');
fs.writeFileSync(hook, `import { registerHooks } from 'node:module';
import fs from 'node:fs';
const mutation = JSON.parse(process.env.DEPLOY_211_MUTATION);
registerHooks({ load(url, context, nextLoad) {
  const result = nextLoad(url, context);
  if (!url.endsWith('/deploy-211/dependencies.mjs')) return result;
  const source = String(result.source);
  if (!source.includes(mutation.from)) throw Error('MUTATION_TARGET_MISSING');
  fs.appendFileSync(process.env.DEPLOY_211_MUTATION_APPLIED, String(process.pid) + '\\n');
  return { ...result, source: source.replace(mutation.from, mutation.to) };
} });
`);
let survivors = 0;
try {
  for (const mutation of mutations) {
    fs.rmSync(applied, { force: true });
    const result = spawnSync(process.execPath, ['--max-old-space-size=1024', 'node_modules/vitest/vitest.mjs', 'run', 'tests/ops/deploy-211-dependencies.test.ts', 'tests/ops/deploy-211-path-guards.test.ts', '-t', mutation.test], {
      encoding: 'utf8', timeout: 180000, windowsHide: true, maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, DEPLOY_211_MUTATION: JSON.stringify(mutation), DEPLOY_211_MUTATION_APPLIED: applied, NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --import=${pathToFileURL(hook).href}`.trim() },
    });
    const output = (result.stdout || '') + (result.stderr || '');
    // A test assertion must fail; a loader/startup/timeout failure is not a killed mutation.
    const appliedInProcesses = fs.existsSync(applied) ? fs.readFileSync(applied, 'utf8').trim().split('\n').length : 0;
    const killed = appliedInProcesses > 0 && result.status === 1 && output.includes('AssertionError:') && !/MUTATION_TARGET_MISSING|SyntaxError:|MUTATION_INVALID/.test(output);
    if (!killed) survivors++;
    console.log(JSON.stringify({ mutation: mutation.name, killed, appliedInProcesses, exit: result.status, error: result.error?.message }));
    console.log(output);
  }
} finally { fs.rmSync(root, { recursive: true, force: true }); }
console.log(JSON.stringify({ total: mutations.length, survivors }));
process.exitCode = survivors ? 1 : 0;
