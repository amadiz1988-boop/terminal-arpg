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
    const result = spawnSync(process.execPath, ['--max-old-space-size=1024', 'node_modules/vitest/vitest.mjs', 'run', 'tests/ops/deploy-211-dependencies.test.ts', '-t', mutation.test], {
      encoding: 'utf8', timeout: 180000, windowsHide: true, maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, DEPLOY_211_MUTATION: JSON.stringify(mutation), DEPLOY_211_MUTATION_APPLIED: applied, NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --import=${pathToFileURL(hook).href}`.trim() },
    });
    const output = (result.stdout || '') + (result.stderr || '');
    // A test assertion must fail; a loader/startup/timeout failure is not a killed mutation.
    const killed = fs.existsSync(applied) && result.status === 1 && output.includes('AssertionError:') && !output.includes('MUTATION_TARGET_MISSING');
    if (!killed) survivors++;
    console.log(JSON.stringify({ mutation: mutation.name, killed, exit: result.status, error: result.error?.message }));
    console.log(output);
  }
} finally { fs.rmSync(root, { recursive: true, force: true }); }
console.log(JSON.stringify({ total: mutations.length, survivors }));
process.exitCode = survivors ? 1 : 0;
