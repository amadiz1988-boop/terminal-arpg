#!/usr/bin/env node
// Run the companion Native fixture without a runtime or a visible window.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
const args = process.argv.slice(2);
const option = key => args[args.indexOf(key) + 1];
if (args.length !== 4 || args.indexOf('--native-root') < 0 || args.indexOf('--output') < 0) {
  throw new Error('USAGE: --native-root <Native-checkout> --output <fresh-nonproduction-directory>');
}
const nativeRoot = resolve(option('--native-root'));
const output = resolve(option('--output'));
const runner = join(nativeRoot, 'tools', 'pa-command-contract', 'test-afk-loop.py');
if (!existsSync(runner) || /ghost-island-production/i.test(nativeRoot + output)) {
  throw new Error('NATIVE_FIXTURE_CHECKOUT_REQUIRED');
}
const result = spawnSync('python', [runner, '--output', output], {
  cwd: nativeRoot, stdio: 'inherit', windowsHide: true,
});
if (result.error) throw result.error;
process.exit(result.status ?? 1);
