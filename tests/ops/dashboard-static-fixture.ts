import {cpSync, mkdirSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {pathToFileURL} from 'node:url';

// Copy only the entry, frontend tree and startup data. Imports still resolve to
// the real source modules; HTTP parsing, auth, readFile and cache stay unchanged.
export function copyDashboardStaticFixture(source: string, root: string,
  frontend = 'ops/ro-stack/dashboard/app.js') {
  for (const path of [
    frontend,
    'ops/ro-stack/dashboard.mjs',
    'ops/ro-stack/persistent-agent/quest-sequences/eden-course-a.json',
    'ops/ro-stack/persistent-agent/quest-sequences/novice-onboarding.json',
    'ops/ro-stack/persistent-agent/quest-content/novice-onboarding.allowlists.json',
    'ops/ro-stack/persistent-agent/quest-content/first-job.json',
    'ops/ro-stack/persistent-agent/standard-farm-map-release-registry.json',
    'ops/ro-stack/persistent-agent/world-map-teleport-source.json',
    'ops/ro-stack/web-experience/action-registry.json',
    'ops/ro-stack/web-experience/production-telemetry.mjs',
    'public/ro/data/map-info.json',
    'public/ro/data/map-names.json',
    'public/ro/data/skill-trees.json',
    'archive/G8L-236-production-payload/ops/ro-stack/dashboard/rainbow-item-search.js',
  ]) {
    const target = join(root, path);
    mkdirSync(dirname(target), {recursive: true});
    cpSync(join(source, path), target, {recursive: true});
  }
  for (const [path, content] of [
    ['.local/ro-stack/secrets.json', '{"databasePassword":"fixture"}'],
    ['.local/ro-stack/openkore/tables/portals.txt', ''],
  ]) {
    const target = join(root, path);
    mkdirSync(dirname(target), {recursive: true});
    writeFileSync(target, content, {flag: 'wx'});
  }
  return {
    entry: join(root, 'ops/ro-stack/dashboard.mjs'),
    webRoot: join(root, 'ops/ro-stack/dashboard'),
    importRedirect: `
  if (context.parentURL === ${JSON.stringify(pathToFileURL(join(root, 'ops/ro-stack/dashboard.mjs')).href)})
    return next(specifier, {...context, parentURL: ${JSON.stringify(pathToFileURL(join(source, 'ops/ro-stack/dashboard.mjs')).href)}});
`,
  };
}
