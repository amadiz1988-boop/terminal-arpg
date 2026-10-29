import {describe, expect, it} from 'vitest';
import {mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {buildDashboardAssetVersions, checkDashboardAssetSources, checkDashboardCandidateVersions} from '../../scripts/gen-dashboard-asset-versions.mjs';

// ASSET-CONTRACT §2: root and app start in the same wave; no mutable alias in source.
describe('appearance candidate preload', () => {
  it('pins the immutable root in built HTML without changing author HTML', () => {
    const temp = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? tmpdir(), 'appearance-preload-'));
    const repo = join(temp, 'source'), out = join(temp, 'candidate');
    const dashboard = join(repo, 'ops/ro-stack/dashboard');
    mkdirSync(dashboard, {recursive: true});
    const source = '<!doctype html><html><head><title>fixture</title></head><body></body></html>';
    writeFileSync(join(dashboard, 'index.html'), source);
    const rootUrl = '/ro/client/appearance/root.0123456789abcdef.json';
    try {
      const build = {repoRoot: repo, outputDir: out, appearanceRootUrl: rootUrl};
      buildDashboardAssetVersions(build);
      const html = readFileSync(join(out, 'ops/ro-stack/dashboard/index.html'), 'utf8');
      expect(html).toContain(`<link rel="preload" as="fetch" href="${rootUrl}" crossorigin="anonymous" data-appearance-root>`);
      expect(readFileSync(join(dashboard, 'index.html'), 'utf8')).toBe(source);
      expect(checkDashboardAssetSources(dashboard, {repoRoot: repo}).changed).toBe(false);
      expect(checkDashboardCandidateVersions(repo, out, [], {appearanceRootUrl: rootUrl}).changed).toBe(false);
      writeFileSync(join(out, 'ops/ro-stack/dashboard/index.html'), html.replace(rootUrl, rootUrl.replace('0123', 'abcd')));
      expect(() => checkDashboardCandidateVersions(repo, out, [], {appearanceRootUrl: rootUrl})).toThrow(/STALE/);
      for (const bad of ['/ro/client/appearance/root.json', 'https://other.invalid/root.0123456789abcdef.json', rootUrl + '?v=x', '/ro/client/appearance/../root.0123456789abcdef.json']) {
        const invalid = {...build, appearanceRootUrl: bad};
        expect(() => buildDashboardAssetVersions(invalid)).toThrow(/appearance root/i);
      }
    } finally { rmSync(temp, {recursive: true, force: true}); }
  });
});
