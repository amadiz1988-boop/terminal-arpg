#!/usr/bin/env node
// Like gen-reason-text.mjs: --write regenerates the committed artifact; --check (default) is read-only.
// Only classic scripts and stylesheets. ES module URLs have a separate shared-instance contract.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const DASHBOARD = fileURLToPath(new URL('../ops/ro-stack/dashboard/', import.meta.url));
const attribute = (tag, name) => tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'))?.slice(1).find(value => value !== undefined);

export function dashboardAssetVersions(source, readAsset) {
  const hashes = new Map();
  // Consume comments and whole script elements so markup inside inline JS is never treated as a resource.
  const html = source.replace(/<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script\s*>|<link\b[^>]*>/gi, element => {
    if (element.startsWith('<!--')) return element;
    const tag = element.slice(0, element.indexOf('>') + 1);
    const script = /^<script\b/i.test(tag);
    if (script ? attribute(tag, 'type')?.toLowerCase() === 'module' :
      !attribute(tag, 'rel')?.toLowerCase().split(/\s+/).includes('stylesheet')) return element;
    const name = script ? 'src' : 'href';
    const ref = attribute(tag, name);
    if (!ref || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(ref)) return element;
    const url = new URL(ref.replaceAll('&amp;', '&'), 'https://dashboard.invalid/');
    if (!(script ? /\.js$/i : /\.css$/i).test(url.pathname)) return element;
    const path = decodeURIComponent(url.pathname).slice(1);
    if (!hashes.has(path)) hashes.set(path, createHash('sha256').update(readAsset(path)).digest('hex').slice(0, 16));
    const digest = hashes.get(path);
    const [base, fragment] = ref.split(/#(.*)/s);
    const versioned = /([?&](?:amp;)?v=)[^&#]*/.test(base) ?
      base.replace(/([?&](?:amp;)?v=)[^&#]*/g, (_match, prefix) => prefix + digest) :
      `${base}${base.includes('?') ? '&amp;' : '?'}v=${digest}`;
    const next = versioned + (fragment === undefined ? '' : `#${fragment}`);
    const start = tag.search(new RegExp(`\\s${name}\\s*=`, 'i'));
    const offset = tag.indexOf(ref, start);
    return element.slice(0, offset) + next + element.slice(offset + ref.length);
  });
  return { html, assets: hashes.size };
}

export function syncDashboardAssetVersions(dashboardDir = DASHBOARD, { write = false } = {}) {
  const root = resolve(dashboardDir);
  const index = join(root, 'index.html');
  const source = readFileSync(index, 'utf8');
  const result = dashboardAssetVersions(source, path => {
    const target = resolve(root, path);
    if (!target.startsWith(root + sep)) throw new Error(`Asset outside dashboard: ${path}`);
    return readFileSync(target);
  });
  const changed = result.html !== source;
  if (changed && !write) throw new Error('STALE index.html asset versions: run node scripts/gen-dashboard-asset-versions.mjs --write');
  if (changed) writeFileSync(index, result.html);
  return { changed, assets: result.assets };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: { write: { type: 'boolean' }, check: { type: 'boolean' }, 'dashboard-dir': { type: 'string' } } });
    if (values.write && values.check) throw new Error('Use --write or --check, not both');
    const result = syncDashboardAssetVersions(values['dashboard-dir'], { write: values.write });
    console.log(`dashboard asset versions: ${result.assets} assets, ${result.changed ? 'updated' : 'unchanged'}`);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
