// G8L-211 W-UI (contract v0.4 §12.3, flow-verify P10): world-tree-return.mjs must be one module instance in the page.
// A different ?v= string is a different module URL, so two copies run and their teleport locks block each other
// ("另一個世界樹傳送正在進行（hub-return）" on every return). Static check over every dashboard source.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { readDashboardTestFile as readFileSync } from './lib/dashboard-asset-version-test.mjs';
import { join } from 'node:path';
import { dashboardModuleUrl, dashboardModuleScriptUrl } from './lib/dashboard-asset-version-test.mjs';

const dashboard = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const specifier = /(?:\bfrom\s+|\bimport\s*\(\s*|\bsrc\s*=\s*|\bimport\s+)(['"])([^'"]*world-tree-return\.mjs[^'"]*)\1/g;
const found = [];
for (const name of readdirSync(dashboard)) {
  if (!/\.(?:mjs|js|html)$/.test(name)) continue;
  const text = readFileSync(join(dashboard.pathname.replace(/^\/(?=[A-Za-z]:)/, ''), name), 'utf8');
  for (const match of text.matchAll(specifier)) found.push({ file: name, url: match[2] });
}
console.log(JSON.stringify(found));

// 1. The three known loaders are all present (a rename must update this test and the loaders together).
for (const file of ['gacha-shell.mjs', 'index.html', 'app.js'])
  assert.ok(found.some(row => row.file === file), `${file} loads world-tree-return.mjs`);

// 2. Every loader resolves to the same module URL: same path, same version string, and a version string at all.
const html = readFileSync(new URL('index.html', dashboard), 'utf8');
const resolveModule = row => row.file === 'index.html'
  ? dashboardModuleScriptUrl(html, 'world-tree-return.mjs')
  : dashboardModuleUrl(row.url, html, `/${row.file}`);
const resolved = new Set(found.map(resolveModule));
assert.equal(resolved.size, 1, `world-tree-return.mjs is loaded as ${resolved.size} different modules: ${JSON.stringify(found)}`);
for (const row of found) assert.match(resolveModule(row), /world-tree-return\.mjs\?v=[a-f0-9]{16}$/, `${row.file} pins a content version`);

console.log(`W_UI_SINGLE_MODULE_PASS loaders=${found.length} urls=${resolved.size}`);
