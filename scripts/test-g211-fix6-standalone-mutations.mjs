// In-memory, sequential mutations of the owned standalone dependencies and static whitelist.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync, writeFileSync} from 'node:fs';
import {ensureFreeMemory} from './lib/resource-wait.mjs';
import {HANG_CEILING_MS} from './lib/hang-ceiling.mjs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const dashboard = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const cases = [
  ['missing-commands-import', 'service-push.mjs', "import './state-delta-commands.js';", '', 'first accepted full must replay original watched command'],
  ['tracking-after-commands', 'service-push.mjs', "import './command-tracking.js';\nimport './state-delta-commands.js';",
    "import './state-delta-commands.js';\nimport './command-tracking.js';", 'CommandTracking must exist when commands module evaluates'],
  ['missing-tracking-import', 'service-push.mjs', "import './command-tracking.js';", '', 'CommandTracking must exist when commands module evaluates'],
  ['no-first-full-replay', 'service-push.mjs', 'replay?.full(data);', 'void 0;', 'first accepted full must replay original watched command'],
  ['no-lost-replay', 'service-push.mjs', 'replay?.lost();', 'void 0;', 'lost frame must read original watched id exactly once'],
  ['preview-missing-tracking', 'poc/gacha-v1/preview-server.mjs', "'/command-tracking.js', ", '', 'must resolve to real Dashboard module'],
  ['preview-missing-commands', 'poc/gacha-v1/preview-server.mjs', "'/state-delta-commands.js', ", '', 'must resolve to real Dashboard module'],
];
for (const [name, filename, from, to, expected] of cases) {
  test(`standalone mutation ${name} must fail the targeted assertion`, {timeout: HANG_CEILING_MS + 5000}, () => {
    ensureFreeMemory(6.4 * 2 ** 30);
    const target = new URL(filename, dashboard), source = readFileSync(target, 'utf8');
    assert.equal(source.split(from).length, 2, `${name}: unique mutation anchor`);
    // Preview is deliberately never imported (would listen). Mutate its source read before real resolve extraction.
    const hook = filename.endsWith('preview-server.mjs')
      ? `import fs from 'node:fs'; import {syncBuiltinESMExports} from 'node:module';
         const original = fs.readFileSync;
         fs.readFileSync = function(file, ...args) { const result = original.call(this, file, ...args);
           if (String(file) !== ${JSON.stringify(target.href)}) return result;
           const text = String(result), from = ${JSON.stringify(from)};
           if (text.split(from).length !== 2) throw Error('mutation anchor drift');
           return text.replace(from, ${JSON.stringify(to)}); };
         syncBuiltinESMExports();`
      : `import {registerHooks} from 'node:module';
         registerHooks({load(url, context, next) { const result = next(url, context);
           if (url !== ${JSON.stringify(target.href)}) return result;
           const text = String(result.source), from = ${JSON.stringify(from)};
           if (text.split(from).length !== 2) throw Error('mutation anchor drift');
           return {...result, source: text.replace(from, ${JSON.stringify(to)})}; }});`;
    const env = {...process.env};
    delete env.NODE_TEST_CONTEXT; // This is a separate bounded test run, not a recursive test-runner invocation.
    const child = spawnSync(process.execPath, ['--max-old-space-size=2048',
      '--import=data:text/javascript;base64,' + Buffer.from(hook).toString('base64'),
      '--test', `--test-timeout=${HANG_CEILING_MS}`, fileURLToPath(new URL('./test-g211-fix6-standalone.mjs', import.meta.url))],
      {encoding: 'utf8', timeout: HANG_CEILING_MS, windowsHide: true, maxBuffer: 2 * 1024 * 1024, env});
    const output = (child.stdout ?? '') + (child.stderr ?? '');
    if (process.env.G211_STANDALONE_LOG_DIR)
      writeFileSync(path.join(process.env.G211_STANDALONE_LOG_DIR, `standalone-mutation-${name}.log`), output);
    assert.equal(child.error, undefined, `${name}: timeout is not an assertion kill`);
    assert.equal(child.status, 1, `${name}: mutant must fail`);
    assert.ok(!/SyntaxError|ReferenceError|TypeError|mutation anchor drift|ERR_TEST_TIMEOUT/.test(output), `${name}: invalid mutant or timeout`);
    assert.match(output, /AssertionError/);
    assert.ok(output.includes(expected), `${name}: specific regression assertion must fail`);
    console.log(`KILLED ${name} assertionFAIL=1 exit=${child.status}`);
  });
}
