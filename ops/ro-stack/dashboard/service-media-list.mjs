// Offline deployment inventory only; HTTP serving deliberately stays on main's policy.
import {existsSync, readFileSync} from 'node:fs';
import {isAbsolute, relative, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';

export const SERVICE_MEDIA_MANIFEST = 'ops/ro-stack/dashboard/service-media-manifest.json';

// The one file identity: Windows opens one file under any spelling (deploy-211.ps1 -contains is case-insensitive too).
// Every membership test over deployment/media paths must key through this, never compare raw spellings.
export function fileIdentityKey(path, platform = process.platform) {
  return platform === 'win32' ? path.toLowerCase() : path;
}

// Match deployment's final target + sparse overlay - deletions, including Windows path spelling.
export function finalDeploymentFile(repoRoot, {overlayRoot = null, removedPaths = []} = {}) {
  const repo = resolve(repoRoot);
  const key = fileIdentityKey;
  const targetOf = file => {
    const normalized = file.replaceAll('\\', '/').replace(/^\/+/, '');
    const target = resolve(repo, normalized), rel = relative(repo, target);
    if (/^[a-z]:/i.test(normalized) || !rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel))
      throw Error('Deployment path outside repo: ' + file);
    return target;
  };
  const removed = new Set(removedPaths.map(file => key(targetOf(file))));
  return file => {
    const target = targetOf(file);
    if (removed.has(key(target))) return null;
    const overlay = overlayRoot && resolve(overlayRoot, relative(repo, target));
    return overlay && existsSync(overlay) ? overlay : target;
  };
}

export function readServiceMediaManifest(repoRoot, options = {}) {
  const selected = finalDeploymentFile(repoRoot, options)(SERVICE_MEDIA_MANIFEST);
  if (!selected) throw Error('Service media manifest removed by candidate');
  // An older target may not have adopted the inventory yet. It cannot admit media extensions.
  if (!existsSync(selected)) return null;
  const manifest = JSON.parse(readFileSync(selected, 'utf8'));
  if (manifest.schemaVersion !== 1 || !Array.isArray(manifest.assets)) throw Error('Service media manifest shape');
  const seen = new Set();
  for (const row of manifest.assets) {
    if (typeof row.file !== 'string' || !/^assets\/ui-themes\/[\w./-]+$/.test(row.file) ||
        row.file.split('/').some(part => part === '.' || part === '..') || seen.has(row.file.toLowerCase()) ||
        !/^[0-9a-f]{64}$/.test(row.sha256 ?? '') || !Number.isSafeInteger(row.bytes) || row.bytes < 1 ||
        typeof row.hashed !== 'boolean' || typeof row.type !== 'string' ||
        !['public-immutable', 'private-no-store'].includes(row.cache)) throw Error('Service media manifest invalid row: ' + row.file);
    seen.add(row.file.toLowerCase());
  }
  return manifest;
}

// PowerShell uses this same resolver as presence, not its tool checkout's JSON.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const {values} = parseArgs({options: {'repo-root': {type: 'string'}, 'overlay-root': {type: 'string'},
      'removed-path': {type: 'string', multiple: true}}});
    if (!values['repo-root']) throw Error('--repo-root is required');
    const manifest = readServiceMediaManifest(values['repo-root'], {
      overlayRoot: values['overlay-root'], removedPaths: values['removed-path'],
    });
    console.log(JSON.stringify((manifest?.assets ?? []).map(row => 'ops/ro-stack/dashboard/' + row.file)));
  } catch (error) {console.error(error.message); process.exitCode = 1;}
}
