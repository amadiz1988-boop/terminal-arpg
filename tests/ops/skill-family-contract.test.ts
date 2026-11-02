import {expect, it} from 'vitest';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dashboard = new URL('../../ops/ro-stack/dashboard/', import.meta.url);

// R6 m1 explicitly guards the duplicated lazy-binding key declarations, not source layout.
it('core lazy authority keys equal the skill family keys', () => {
  const keys = (filename: string) => {
    const source = readFileSync(new URL(filename, dashboard), 'utf8');
    const declaration = source.match(/const skillKeys = (\[[^;]+\]);/);
    expect(declaration, `${filename} declares authority keys`).not.toBeNull();
    return Array.from(vm.runInNewContext(declaration![1]) as string[]);
  };
  expect(keys('state-delta.js')).toEqual(keys('skill-family.js'));
});

it('preview missing skill module is killed by the real standalone resolver assertion', () => {
  const preview = new URL('poc/gacha-v1/preview-server.mjs', dashboard);
  const from = "'/skill-family.js', ";
  expect(readFileSync(preview, 'utf8').split(from)).toHaveLength(2);
  const hook = `import fs from 'node:fs'; import {syncBuiltinESMExports} from 'node:module';
    const original = fs.readFileSync;
    fs.readFileSync = function(file, ...args) {
      const result = original.call(this, file, ...args);
      if (String(file) !== ${JSON.stringify(preview.href)}) return result;
      const source = String(result), from = ${JSON.stringify(from)};
      if (source.split(from).length !== 2) throw Error('MUTATION_ANCHOR');
      return source.replace(from, '');
    };
    syncBuiltinESMExports();`;
  const run = (preload?: string) => {
    const env = {...process.env};
    delete env.NODE_TEST_CONTEXT;
    return spawnSync(process.execPath, ['--max-old-space-size=512',
      ...(preload ? ['--import=data:text/javascript;base64,' + Buffer.from(preload).toString('base64')] : []),
      '--test', '--test-timeout=60000', 'scripts/test-g211-fix6-standalone.mjs'],
    {cwd: root, env, encoding: 'utf8', timeout: 90000, windowsHide: true, maxBuffer: 2 * 1024 * 1024});
  };
  const control = run();
  expect(control.error).toBeUndefined();
  expect(control.status, control.stdout + control.stderr).toBe(0);
  expect(control.stdout).toMatch(/tests 9/);
  const mutant = run(hook), output = mutant.stdout + mutant.stderr;
  expect(mutant.error).toBeUndefined();
  expect(mutant.status, output).toBe(1);
  expect(output).toContain('AssertionError');
  expect(output).toContain('/skill-family.js must map to its real imported module');
  expect(output).not.toMatch(/TypeError|ReferenceError|SyntaxError|MUTATION_ANCHOR|ERR_TEST_TIMEOUT/);
}, 240000);
