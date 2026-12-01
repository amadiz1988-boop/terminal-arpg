import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { test } from 'node:test';

const lib = pathToFileURL(resolve(import.meta.dirname, 'lib/odin-ground-pack.mjs')).href;
const cli = pathToFileURL(resolve(import.meta.dirname, 'generate-odin-ground-pack.mjs')).href;
const suite = resolve(import.meta.dirname, 'test-odin-ground-pack.mjs');
const mutants = [
  ['top-vs-front', lib, 'start + index * 28 + 16', 'start + index * 28 + 20'],
  ['uv-rounded', lib, 'tiles.push([bytes.readUInt16LE(p + 32), ...uv]);', 'tiles.push([bytes.readUInt16LE(p + 32), ...uv.map((v) => Math.round(v * 10000) / 10000)]);'],
  ['negative-up-filled', lib, 'surfaces.push(up < 0 ? -1 : up);', 'surfaces.push(up < 0 ? 0 : up);'],
  ['wrong-gat-ratio', lib, 'gatRatio: 2, textures, tiles, surfaces', 'gatRatio: 1, textures, tiles, surfaces'],
  ['uv-dedup-disabled', lib, 'let id = tileIndexes.get(key);', 'let id;'],
  ['texture-dedup-disabled', lib, 'let textureId = textureIndexes.get(texture.path);', 'let textureId;'],
  ['manifest-hash-unchecked', lib, 'bytes.length === row.bytes && sha256(bytes) === row.sha256', 'true'],
  ['variants-silently-selected', lib, 'new Set(rows.map((r) => `${r.sha256}:${r.bytes}`)).size === 1', 'true'],
  ['wrong-borrowed-map', lib, "dic_dun03: 'dic_dun02'", "dic_dun03: 'dic_dun01'"],
  ['immutable-drift-accepted', cli, '|| !readFileSync(target).equals(bytes)', '|| false'],
];
for (const [name, target, from, to] of mutants) test(`generator mutation killed: ${name}`, { timeout: 60000 }, () => {
  const hook = `import {registerHooks} from 'node:module';registerHooks({load(url,context,next){const r=next(url,context);if(url!==${JSON.stringify(target)})return r;const s=String(r.source),from=${JSON.stringify(from)};if(s.split(from).length!==2)throw Error('MUTATION_ANCHOR_INVALID');console.error('MUTATION_APPLIED:${name}');return {...r,source:s.replace(from,${JSON.stringify(to)})};}});`;
  const result = spawnSync(process.execPath, ['--max-old-space-size=512', '--import', `data:text/javascript,${encodeURIComponent(hook)}`,
    '--test', '--test-timeout=30000', suite], { encoding: 'utf8', timeout: 55000, maxBuffer: 4 * 2 ** 20, windowsHide: true,
      env: { ...process.env, NODE_TEST_CONTEXT: undefined } });
  const output = result.stdout + result.stderr;
  assert.equal(result.error, undefined, output);
  assert.equal(result.signal, null, output); assert.equal(result.status, 1, `${name} survived\n${output}`);
  assert.doesNotMatch(output, /SyntaxError|ReferenceError|testTimeoutFailure|cancelledByParent/);
  assert.ok(output.includes(`MUTATION_APPLIED:${name}`), output);
  assert.ok(!output.includes('MUTATION_ANCHOR_INVALID'), output);
  assert.match(output, /ERR_ASSERTION|AssertionError/);
});
