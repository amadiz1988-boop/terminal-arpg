// Offline media inventory and deployment checks. No private assets, HTTP or DB.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {checkDashboardStaticPresence} from './check-dashboard-static-presence.mjs';
import {buildServiceMediaManifest, checkServiceMediaManifest, SERVICE_MEDIA_MANIFEST} from './build-service-media-manifest.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const fixtureRoot = fileURLToPath(new URL('./fixtures/service-media/', import.meta.url));
const fixture = JSON.parse(readFileSync(join(fixtureRoot, 'manifest.json'), 'utf8'));
const payload = readFileSync(join(fixtureRoot, 'payload.txt'));
const sources = fixture.assets.map(({file, service}) => ({file, service, source: 'payload.txt'}));
const webRel = 'ops/ro-stack/dashboard';
function put(base, file, content) {
  const target = join(base, file);
  mkdirSync(dirname(target), {recursive: true});
  writeFileSync(target, content);
}
function scratch(t) {
  const dir = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? resolve(root, '..'), 'service-media-fixture-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  return dir;
}
function finalTree(t, manifest = fixture) {
  const dir = scratch(t), target = join(dir, 'target'), candidate = join(dir, 'candidate');
  mkdirSync(target); mkdirSync(candidate);
  put(candidate, SERVICE_MEDIA_MANIFEST, JSON.stringify(manifest));
  for (const row of manifest.assets) put(candidate, webRel + '/' + row.file, payload);
  return {dir, target, candidate};
}
function presence(tree, files = fixture.assets.map(row => row.file), removedPaths = []) {
  return checkDashboardStaticPresence(join(tree.target, webRel), {files}, {
    repoRoot: tree.target, overlayRoot: tree.candidate, removedPaths,
  });
}

// r5 F3: the candidate, not the checker checkout, owns both names and digests.
test('candidate media bytes and its final manifest are checked together', t => {
  const tree = finalTree(t);
  assert.equal(presence(tree).missing.length, 0);
  for (const row of fixture.assets) {
    put(tree.candidate, webRel + '/' + row.file, 'wrong bytes');
    const result = presence(tree);
    assert.deepEqual(result.missing.map(item => item.file), [row.file]);
    console.log('CANDIDATE corrupt ' + row.service + ' missing=' + result.missing.length);
    put(tree.candidate, webRel + '/' + row.file, payload);
  }
});

test('target, overlay and deletion rules apply to the manifest and every medium', t => {
  const tree = finalTree(t), row = fixture.assets[0];
  put(tree.target, SERVICE_MEDIA_MANIFEST, JSON.stringify({...fixture, assets: []}));
  assert.equal(presence(tree).missing.length, 0, 'candidate overrides target');
  rmSync(join(tree.candidate, SERVICE_MEDIA_MANIFEST));
  put(tree.target, SERVICE_MEDIA_MANIFEST, JSON.stringify(fixture));
  assert.equal(presence(tree).missing.length, 0, 'target manifest is used without overlay');
  assert.throws(() => presence(tree, [row.file], [SERVICE_MEDIA_MANIFEST]), /manifest.*(removed|missing)/i);
  assert.deepEqual(presence(tree, [row.file], [webRel + '/' + row.file]).missing.map(item => item.file), [row.file]);
  put(tree.target, webRel + '/' + row.file, 'bad target');
  assert.equal(presence(tree, [row.file]).missing.length, 0, 'overlay bytes win');
  rmSync(join(tree.candidate, webRel + '/' + row.file));
  assert.equal(presence(tree, [row.file]).missing.length, 1, 'bad target bytes fail');
  const other = finalTree(t, {...fixture, assets: fixture.assets.map(item => ({...item, bytes: item.bytes + 1}))});
  assert.equal(presence(other).missing.length, fixture.assets.length, 'no cross-repo cached rows');
  assert.equal(presence(tree, ['absent.jpg']).missing.length, 1);
  // Old deployment targets without a service list remain compatible for unrelated static files.
  rmSync(join(tree.target, SERVICE_MEDIA_MANIFEST));
  put(tree.target, webRel + '/index.html', '<!doctype html>');
  assert.equal(presence(tree, ['index.html']).missing.length, 0);
  assert.throws(() => presence(tree, [row.file]), /manifest.*(missing|required)/i);
});

test('the generator derives all metadata from the fixture bytes', () => {
  const result = buildServiceMediaManifest(fixtureRoot, {sources});
  assert.deepEqual(result.gaps, []);
  assert.deepEqual(result.manifest.assets, [...fixture.assets].sort((a, b) => a.file.localeCompare(b.file, 'en')));
  assert.deepEqual(checkServiceMediaManifest(JSON.stringify(fixture), {sources, byteRoot: fixtureRoot}), []);
  for (const [field, value, diagnostic] of [
    ['sha256', '0'.repeat(64), 'SHA'], ['bytes', payload.length + 1, 'BYTES'],
    ['hashed', false, 'HASHED'], ['type', 'audio/wav', 'TYPE'],
  ]) {
    const changed = structuredClone(fixture);
    changed.assets[0][field] = value;
    const gaps = checkServiceMediaManifest(JSON.stringify(changed), {sources, byteRoot: fixtureRoot});
    assert.ok(gaps.some(gap => gap.startsWith(diagnostic + ' ')), field + ': ' + gaps.join('; '));
    console.log('VARIANT ' + field + ': ' + gaps.join('; '));
  }
  const missing = checkServiceMediaManifest(JSON.stringify({...fixture, assets: fixture.assets.slice(1)}), {sources, byteRoot: fixtureRoot});
  assert.ok(missing.some(gap => gap.startsWith('MISSING ')));
});

test('an explicit empty byte root cannot pass content verification', t => {
  const empty = scratch(t);
  const gaps = checkServiceMediaManifest(JSON.stringify(fixture), {sources, byteRoot: empty});
  assert.equal(gaps.filter(gap => gap.startsWith('MISSING ')).length, sources.length);
  console.log('VARIANT empty-root: ' + gaps.join('; '));
});

test('CLI reports metadata-only without bytes and exits nonzero for an empty byte root', {timeout: 30_000}, t => {
  const empty = scratch(t);
  for (const [args, expected] of [[[], 0], [['--root', empty], 1]]) {
    const child = spawnSync(process.execPath, ['scripts/build-service-media-manifest.mjs', '--check', ...args], {
      cwd: root, encoding: 'utf8', timeout: 20_000, windowsHide: true,
    });
    assert.equal(child.error, undefined);
    assert.equal(child.status, expected, child.stdout + child.stderr);
    if (expected === 0) {
      assert.match(child.stdout, /metadata-only.*未驗內容/);
      assert.doesNotMatch(child.stdout, /gaps=0/);
    } else assert.match(child.stdout, /MISSING /);
  }
});

test('the public inventory keeps eight services and no private-cache rows', () => {
  const manifest = JSON.parse(readFileSync(join(root, SERVICE_MEDIA_MANIFEST), 'utf8'));
  assert.deepEqual([...new Set(manifest.assets.map(row => row.service))].sort(),
    ['card-alchemist', 'forge', 'heimdall', 'idle-splash', 'kafra', 'merchant', 'service-thumbs', 'valkyrie']);
  assert.equal(manifest.assets.length, 79);
  assert.equal(manifest.assets.filter(row => row.service === 'valkyrie').length, 11);
  assert.ok(manifest.assets.every(row => row.cache === 'public-immutable'));
  const publication = JSON.parse(readFileSync(new URL('./dashboard-static-files.json', import.meta.url), 'utf8'));
  for (const row of manifest.assets) assert.ok(publication.files.includes(row.file), row.file);
  for (const name of ['forge-loop.mp4', 'forge-poster.jpg', 'forge-success.jpg', 'forge-fail.jpg'])
    assert.ok(!publication.files.includes('assets/ui-themes/forge-brothers/' + name), name);
});

// This is the real PowerShell plan path, constrained to a disposable FixtureRoot.
test('deploy dry-run admits final-list mp4 and rejects stray and corrupt bytes', {timeout: 120_000}, t => {
  const tree = finalTree(t), runs = join(tree.dir, 'runs');
  put(tree.target, 'ops/ro-stack/dashboard.mjs', 'export {};');
  put(tree.target, webRel + '/index.html', '<!doctype html><title>fixture</title>');
  // The unchanged target page has no imports; normal asset-version sealing still runs.
  put(tree.candidate, 'ops/ro-stack/dashboard-static-files.mjs',
    'const browserFiles = ' + JSON.stringify(fixture.assets.map(row => row.file)) + ';\n');
  const video = fixture.assets.find(row => row.service === 'valkyrie');
  function dry(id, extra = []) {
    const child = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
      resolve(root, 'ops/ro-stack/deploy-211/deploy-211.ps1'), '-DeployId', id,
      '-FixtureRoot', tree.dir, '-ProductionRoot', tree.target, '-CandidateDir', tree.candidate,
      '-RunRoot', runs, '-SourceCommit', 'a'.repeat(40), ...extra],
    {encoding: 'utf8', timeout: 35_000, windowsHide: true});
    assert.equal(child.error, undefined);
    const plan = JSON.parse(readFileSync(join(runs, id, 'plan.json'), 'utf8'));
    console.log('DRY_RUN ' + id + ' rc=' + child.status + ' blockers=' + JSON.stringify(plan.blockers));
    return {child, plan, blockers: plan.blockers.join('\n')};
  }
  const good = dry('legal-new-row');
  assert.equal(good.child.status, 0, good.child.stdout + good.child.stderr);
  assert.deepEqual(good.plan.blockers, []);
  assert.ok(good.plan.files.some(row => row.rel.replaceAll('\\', '/') === webRel + '/' + video.file && row.action === 'add'));
  assert.equal(good.plan.dryrun_verify, 'FILESYSTEM_ONLY_RUNTIME_NOT_CHECKED');
  assert.equal(good.plan.dashboard_process, null);
  put(tree.candidate, webRel + '/' + video.file, 'bad');
  const bad = dry('corrupt-new-row');
  assert.equal(bad.child.status, 2);
  assert.match(bad.blockers, /STATIC_PUBLICATION_MISSING/);
  assert.ok(bad.blockers.includes(video.file));
  put(tree.candidate, webRel + '/' + video.file, payload);
  put(tree.candidate, webRel + '/stray.mp4', 'not listed');
  const stray = dry('unlisted-video');
  assert.equal(stray.child.status, 2);
  assert.match(stray.blockers, /FILE_TYPE_NOT_IN_211_SCOPE\(ops\\ro-stack\\dashboard\\stray\.mp4\)/);
});
