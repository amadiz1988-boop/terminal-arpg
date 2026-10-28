// W1 realign2: use the real PR276 graph and origin/main shrink rule, not a renamed/rekeyed exception.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { mainBaselineSha } from './lib/main-baseline.mjs';
import { analyze, check, loadTree, readBaseAllowlist, ALLOWLIST_PATH } from './check-no-handler-native-wait.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
test('W1 preserveTrip integration adds no handler Native wait edges and never loosens main', () => {
  const result = check(analyze(loadTree(root), { root }), JSON.parse(readFileSync(new URL(`../${ALLOWLIST_PATH}`, import.meta.url))),
    { base: readBaseAllowlist(root, mainBaselineSha(root)) });
  for (const [kind, rows] of Object.entries(result)) assert.deepEqual(rows, [], `${kind}: ${JSON.stringify(rows)}`);
});
