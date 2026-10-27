// R1 (PR395 review): one Windows file under two spellings must still enter the SHA/bytes check. Offline, fixtures only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {checkDashboardStaticPresence} from './check-dashboard-static-presence.mjs';
import {fileIdentityKey, finalDeploymentFile} from '../ops/ro-stack/dashboard/service-media-list.mjs';
import {SERVICE_MEDIA_MANIFEST} from './build-service-media-manifest.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const fixtureRoot = fileURLToPath(new URL('./fixtures/service-media/', import.meta.url));
const fixture = JSON.parse(readFileSync(join(fixtureRoot, 'manifest.json'), 'utf8'));
const payload = readFileSync(join(fixtureRoot, 'payload.txt'));
const webRel = 'ops/ro-stack/dashboard';
const win = process.platform === 'win32';
const row = fixture.assets.find(item => item.service === 'valkyrie');
const upper = row.file.replace('fixture.', 'FIXTURE.');
function put(base, file, content) {
  const target = join(base, file);
  mkdirSync(dirname(target), {recursive: true});
  writeFileSync(target, content);
}
// manifest lists `listed`; the file on disk is written once under `onDisk`; publication names `published`.
function check(t, {listed, onDisk, published, bytes}) {
  const dir = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? resolve(root, '..'), 'service-media-casekey-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const target = join(dir, 'target'), candidate = join(dir, 'candidate');
  mkdirSync(target); mkdirSync(candidate);
  put(candidate, SERVICE_MEDIA_MANIFEST, JSON.stringify({...fixture, assets: [{...row, file: listed}]}));
  put(candidate, webRel + '/' + onDisk, bytes);
  return checkDashboardStaticPresence(join(target, webRel), {files: [published]}, {repoRoot: target, overlayRoot: candidate});
}

test('file identity is one case-insensitive key on Windows only', () => {
  assert.equal(fileIdentityKey('Assets/A.MP4', 'win32'), fileIdentityKey('assets/a.mp4', 'win32'));
  assert.notEqual(fileIdentityKey('Assets/A.MP4', 'linux'), fileIdentityKey('assets/a.mp4', 'linux'));
});

test('same file with different case enters the SHA and bytes check', t => {
  const bad = 'wrong bytes';
  // Manifest keeps lower case, publication uses upper case; and the reverse.
  for (const [listed, published] of [[row.file, upper], [upper, row.file]])
    assert.deepEqual(check(t, {listed, onDisk: listed, published, bytes: bad}).missing.map(item => item.file), [published],
      `bad bytes must be red: listed=${listed} published=${published}`);
  // Same size, different content: SHA alone must catch it.
  assert.equal(check(t, {listed: row.file, onDisk: row.file, published: upper, bytes: 'x'.repeat(payload.length)}).missing.length, 1);
});

test('same file with different case and good bytes stays green on Windows', t => {
  const result = check(t, {listed: row.file, onDisk: row.file, published: upper, bytes: payload});
  assert.equal(result.missing.length, win ? 0 : 1);
});

test('control: identical spelling keeps its verdicts', t => {
  assert.equal(check(t, {listed: row.file, onDisk: row.file, published: row.file, bytes: payload}).missing.length, 0);
  assert.equal(check(t, {listed: row.file, onDisk: row.file, published: row.file, bytes: 'wrong bytes'}).missing.length, 1);
});

test('deletions and overlay share the same identity key', t => {
  const dir = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? resolve(root, '..'), 'service-media-casekey-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  put(dir, 'a/File.txt', 'x');
  const final = finalDeploymentFile(dir, {removedPaths: ['a/FILE.txt']});
  assert.equal(final('a/File.txt') === null, win);
});

const mutants = [
  {name: 'raw-key', module: 'ops/ro-stack/dashboard/service-media-list.mjs',
    edits: [["return platform === 'win32' ? path.toLowerCase() : path;", 'return path;']]},
  {name: 'raw-lookup', module: 'scripts/check-dashboard-static-presence.mjs',
    edits: [["byFile.get(fileIdentityKey(file.replaceAll('\\\\', '/')))", "byFile.get(file.replaceAll('\\\\', '/'))"]]},
  {name: 'raw-map', module: 'scripts/check-dashboard-static-presence.mjs',
    edits: [['[fileIdentityKey(row.file), row]', '[row.file, row]']]},
];
for (const item of win ? mutants : []) {
  test(item.name + ' is killed by the case-key contract', {timeout: 30_000}, () => {
    const url = new URL('../' + item.module, import.meta.url).href;
    const hook = `import {registerHooks} from 'node:module';
      registerHooks({load(url, context, next) {
        const loaded = next(url, context);
        if (url !== ${JSON.stringify(url)}) return loaded;
        let source = String(loaded.source);
        for (const [from, to] of ${JSON.stringify(item.edits)}) {
          if (source.split(from).length !== 2) throw Error('mutation anchor drift');
          source = source.replace(from, to);
        }
        console.log('MUTANT_APPLIED ${item.name}');
        return {...loaded, source};
      }});`;
    const child = spawnSync(process.execPath, ['--max-old-space-size=1024', '--import',
      'data:text/javascript,' + encodeURIComponent(hook), '--test', '--test-timeout=20000',
      '--test-name-pattern', 'different case enters|deletions and overlay', fileURLToPath(import.meta.url)],
    {encoding: 'utf8', timeout: 25_000, windowsHide: true, maxBuffer: 1024 * 1024,
      env: {...process.env, NODE_TEST_CONTEXT: undefined}});
    const output = (child.stdout ?? '') + (child.stderr ?? '');
    assert.equal(child.error, undefined, output);
    assert.match(output, new RegExp('MUTANT_APPLIED ' + item.name));
    assert.doesNotMatch(output, /SyntaxError|ReferenceError|mutation anchor drift|testTimeoutFailure|cancelledByParent/);
    assert.equal(child.status, 1, 'mutant survived\n' + output);
    assert.match(output, /AssertionError/);
    console.log('KILLED ' + item.name + ' exit=' + child.status);
  });
}
