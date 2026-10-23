// The cache token must name the bytes serveFile actually returns.
// production-item-drop-files.mjs redirects some URLs to the frozen archive;
// hashing the same-named dashboard file would publish a token for bytes nobody receives.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { productionItemDropFile } from '../ops/ro-stack/production-item-drop-files.mjs';
import { syncDashboardAssetVersions } from './gen-dashboard-asset-versions.mjs';
import { generatedDashboardHtml, dashboardAssetUrl } from './lib/dashboard-asset-version-test.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dash = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const hash = bytes => createHash('sha256').update(bytes).digest('hex').slice(0, 16);

const MAPPED = '/rainbow-item-search.js';

test('mapped classic URL version equals the frozen file the server sends, not the dashboard copy', () => {
  const served = productionItemDropFile(root, MAPPED);
  assert.ok(served, 'mapping must name the file serveFile returns');
  assert.notEqual(resolve(served), resolve(root, 'ops/ro-stack/dashboard/rainbow-item-search.js'));
  const frozen = hash(readFileSync(served));
  const dashboardCopy = hash(readFileSync(new URL('rainbow-item-search.js', dash)));
  assert.notEqual(frozen, dashboardCopy, 'the two copies must differ or this test proves nothing');
  // Build output and the shared URL helper must both name the mapped served bytes.
  assert.equal(dashboardAssetUrl(MAPPED.slice(1)), `${MAPPED}?v=${frozen}`);
  const token = generatedDashboardHtml()
    .match(/src="\/rainbow-item-search\.js\?v=([^"&]+)/)?.[1];
  assert.equal(token, frozen, MAPPED);
});

// Temp repo whose dashboard copy differs from the frozen archive. The generator
// must stamp the archive bytes, because that is what serveFile returns.
test('generator hashes the mapped file: a dashboard-only hash leaves the served token stale', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rainbow-served-version-'));
  const dashboard = join(dir, 'ops/ro-stack/dashboard');
  const index = join(dashboard, 'index.html');
  const dashboardCopy = 'dashboard copy, not served\n';
  try {
    mkdirSync(dashboard, { recursive: true });
    // Copy only the one frozen file: a junction to the real archive/ could be walked by the cleanup rm,
    // and cross-volume junctions under the Windows temp dir cannot be removed at all.
    const frozen = join(dir, relative(root, productionItemDropFile(root, MAPPED)));
    mkdirSync(dirname(frozen), { recursive: true });
    copyFileSync(productionItemDropFile(root, MAPPED), frozen);
    writeFileSync(index, '<script src="/rainbow-item-search.js?v=old" defer></script>');
    writeFileSync(join(dashboard, 'rainbow-item-search.js'), dashboardCopy);
    const result = syncDashboardAssetVersions(dashboard, { write: true, repoRoot: dir });
    assert.equal(result.changed, true);
    const served = productionItemDropFile(dir, MAPPED);
    assert.ok(served.startsWith(join(dir, 'archive')));
    const written = readFileSync(index, 'utf8');
    assert.match(written, new RegExp(`src="/rainbow-item-search\\.js\\?v=${hash(readFileSync(served))}"`));
    assert.doesNotMatch(written, new RegExp(`v=${hash(dashboardCopy)}`));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
