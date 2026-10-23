// Focused mutation smoke, not a replacement for a general mutation framework.
import { readFile, writeFile, unlink, mkdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
const logDir = process.argv[2];
if (!logDir) throw new Error('Pass an existing task evidence directory');
await mkdir(resolve(logDir), { recursive: true });
const root = fileURLToPath(new URL('../', import.meta.url));
const sourcePath = join(root, 'ops/ro-stack/character-backup.mjs');
const source = await readFile(sourcePath, 'utf8');
const tests = await Promise.all(['test-character-backup.mjs', 'test-character-backup-adapter.mjs', 'test-character-backup-cli.mjs'].map(async name => ({ name, text: await readFile(join(root, 'scripts', name), 'utf8') })));
const mutants = [
  ['numeric-as-text', 'HEX(CAST(${ident(c.name)} AS BINARY))', 'HEX(${ident(c.name)})'],
  ['writers', 'if (options.confirmWritersStopped !== true)', 'if (false)'],
  ['hash', 'if (sha(bytes) !== options.expectedSha256)', 'if (false)'],
  ['target', 'if (!equal(saved.target, target))', 'if (false)'],
  ['no-client-defaults', "['host', 'database', 'user'].some(key => typeof target[key] !== 'string')", 'false'],
  ['is-test', "if (flags.length !== 1 || flags[0].is_test !== enc(1))", 'if (false)'],
  ['online', 'if (data.char.some(r => r.online !== enc(0)))', 'if (false)'],
  ['shared-neighbor-guard', 'if (!equal(saved.guards, current.guards))', 'if (false)'],
  ['scope', 'if (rows.some(r => !selected(r, savedPlan[name])))', 'if (false)'],
  ['relations', 'if (RELATIONS.some(key => savedChar[0][key] !== currentChar[key]))', 'if (false)'],
  ['unknown-scope', "fail('UNKNOWN_SCOPE');", 'void 0;'],
  ['preimage', 'await durable(options.preimage, current);', 'void 0;'],
  ['pet-shared', "fail('SCOPE_PET_SHARED');", 'void 0;'],
  ['companion', "if (id && id !== enc(0) && !(data[table] ?? []).some(r => r[key] === id && r.char_id === cid))", 'if (false)'],
  ['delete-boundary', 'DELETE FROM ${ident(name)} WHERE ${clauses.map(c => `(${c})`).join(\' OR \')}', 'DELETE FROM ${ident(name)}'],
];
let killed = 0;
for (const [name, from, to] of mutants) {
  if (source.split(from).length !== 2) throw new Error(`Mutation anchor must be unique: ${name}`);
  const tag = `.c-mutant-${process.pid}-${name}.mjs`;
  const mutantPath = join(root, 'ops/ro-stack', tag);
  const testPaths = tests.map((_, i) => join(root, 'scripts', `.c-mutant-${process.pid}-${name}-${i}.mjs`));
  try {
    await writeFile(mutantPath, source.replace(from, to), { flag: 'wx' });
    for (let i = 0; i < tests.length; i++) await writeFile(testPaths[i], tests[i].text.replace('../ops/ro-stack/character-backup.mjs', `../ops/ro-stack/${tag}`), { flag: 'wx' });
    const result = spawnSync(process.execPath, ['--max-old-space-size=2048', '--test', ...testPaths],
      { cwd: root, encoding: 'utf8', timeout: 30000, maxBuffer: 1024 * 1024, windowsHide: true });
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
    await writeFile(join(resolve(logDir), `C-mutation-${name}.log`), output);
    const caught = !result.error && result.status === 1 && /(?:ℹ|#) fail [1-9]/.test(output) && !/SyntaxError|ERR_MODULE_NOT_FOUND/.test(output);
    console.log(`${name} ${caught ? 'KILLED' : 'SURVIVED_OR_INVALID'} exit=${result.status}`);
    if (caught) killed++;
  } finally { await Promise.all([mutantPath, ...testPaths].map(path => unlink(path).catch(() => {}))); }
}
console.log(`mutations=${mutants.length} killed=${killed} survivors=${mutants.length - killed}`);
if (killed !== mutants.length) process.exitCode = 1;
