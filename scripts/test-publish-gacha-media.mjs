// G8L-211 C18: scripts/publish-gacha-media.mjs only adds files the record names, never overwrites, and writes nothing without --go.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

const SCRIPT = fileURLToPath(new URL('./publish-gacha-media.mjs', import.meta.url));
const RECORD = fileURLToPath(new URL('../docs/project-control/world-tree-gacha-v1-private-assets.json', import.meta.url));
// The private bytes are not in Git: the script runs beside a small record of its own.
function world(t) {
  const root = mkdtempSync(join(tmpdir(), 'publish-gacha-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const put = (path, text) => { const file = join(root, path); mkdirSync(dirname(file), {recursive: true}); writeFileSync(file, text); };
  put('scripts/publish-gacha-media.mjs', readFileSync(SCRIPT));
  put('docs/project-control/world-tree-gacha-v1-private-assets.json', JSON.stringify({files: [
    {path: 'gods/item-icons/new.webp', bytes: 3, sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'}, // "abc", FIPS 180-2 appendix B.1
    {path: 'gods/pools.json', bytes: 0, sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'}]})); // the empty string
  put('src/gods/item-icons/new.webp', 'abc'); put('src/gods/pools.json', ''); put('dest/gods/pools.json', ''); put('dest/gods/films/other.mp4', 'untouched');
  const run = (...args) => {
    const out = spawnSync(process.execPath, [join(root, 'scripts/publish-gacha-media.mjs'), '--src', join(root, 'src'), '--dest', join(root, 'dest'), ...args], {encoding: 'utf8', timeout: 30_000, env: {...process.env, NODE_TEST_CONTEXT: undefined}});
    return {code: out.status, text: out.stdout + out.stderr};
  };
  return {root, put, run, added: () => existsSync(join(root, 'dest/gods/item-icons/new.webp'))};
}

test('dry run names what it would add and writes nothing; --go adds it; again adds nothing', {timeout: 60_000}, t => {
  const w = world(t);
  assert.deepEqual(JSON.parse(w.run().text), {mode: 'DRY_RUN', add: ['gods/item-icons/new.webp'], present: ['gods/pools.json']});
  assert.equal(w.added(), false);
  assert.equal(w.run('--go').code, 0);
  assert.equal(readFileSync(join(w.root, 'dest/gods/item-icons/new.webp'), 'utf8'), 'abc');
  assert.deepEqual(readdirSync(join(w.root, 'dest/gods/item-icons')), ['new.webp'], 'no part file left');
  assert.equal(readFileSync(join(w.root, 'dest/gods/films/other.mp4'), 'utf8'), 'untouched');
  assert.deepEqual(JSON.parse(w.run('--go').text), {mode: 'ADDED', add: [], present: ['gods/item-icons/new.webp', 'gods/pools.json']});
});

for (const [name, break_, code] of [
  ['other bytes already there are never overwritten', w => w.put('dest/gods/pools.json', 'x'), 'DEST_BYTES_DIFFER'],
  ['a staged file that is not the recorded one', w => w.put('src/gods/item-icons/new.webp', 'abd'), 'STAGED_BYTES_DIFFER'],
  ['a staged file the record does not name', w => w.put('src/gods/secret.txt', 'x'), 'NOT_IN_RECORD'],
  ['a destination that is not there', w => rmSync(join(w.root, 'dest'), {recursive: true}), 'DEST_NOT_A_FOLDER'],
]) test(name + ' stops the run before anything is written', {timeout: 60_000}, t => {
  const w = world(t); break_(w);
  const out = w.run('--go');
  assert.equal(out.code, 1); assert.match(out.text, new RegExp(code)); assert.equal(w.added(), false);
});

test('the coin of the reveal card is in the committed record', () => {
  const row = JSON.parse(readFileSync(RECORD, 'utf8')).files.find(file => file.path === 'gods/item-icons/gacha-currency-288.webp');
  assert.equal(row?.bytes, 20534);
});
