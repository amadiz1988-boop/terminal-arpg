// Local offline inputs only. This does not admit assets for a Production release.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertDeployablePath } from '../ops/ro-stack/local-ingest-policy.mjs';
import { HEIMDALL_ASSETS } from '../ops/ro-stack/dashboard/heimdall-media.mjs';
import { canonicalManifestBytes, materializePackage, validateManifest } from './materialize-web-runtime-assets.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const json = file => JSON.parse(readFileSync(file, 'utf8'));

function localEntryInfo(path, lstat) {
  try { return lstat(path, { throwIfNoEntry: false }); }
  catch (error) {
    if (error?.code !== 'ENOENT') throw error;
    return undefined;
  }
}

export function safeLocalPath(value, productionRoot, io = {}) {
  const path = resolve(value);
  const lstat = io.lstatSync ?? lstatSync;
  const readlink = io.readlinkSync ?? readlinkSync;
  // Reject links before any guard follows them (assertDeployablePath uses realpath).
  // Windows by-name lstat may report a dangling link as missing. readlink opens
  // the reparse point itself, honoring native aliases and directory case rules.
  for (let parent = path; ; parent = dirname(parent)) {
    let info = localEntryInfo(parent, lstat);
    if (info === undefined) {
      let link = false;
      try { readlink(parent); link = true; }
      catch (error) {
        if (error?.code !== 'ENOENT') throw error;
      }
      if (link) throw Error('asset_symlink_forbidden');
      // Recheck a path that may have appeared between the two missing queries.
      info = localEntryInfo(parent, lstat);
    }
    if (info?.isSymbolicLink()) throw Error('asset_symlink_forbidden');
    if (dirname(parent) === parent) break;
  }
  assertDeployablePath(path);
  if (path.replaceAll('\\', '/').split('/').some(part => part.toLowerCase() === 'ghost-island-production'))
    throw Error('production_path_forbidden');
  if (productionRoot) {
    const rel = relative(resolve(productionRoot).toLowerCase(), path.toLowerCase());
    if (!rel || (!rel.startsWith('..') && !isAbsolute(rel))) throw Error('production_path_forbidden');
  }
  return path;
}

function recordedInputs(checkout, assets, productionRoot) {
  safeLocalPath(checkout, productionRoot);
  const seen = new Set();
  return assets.map(asset => {
    if (typeof asset.path !== 'string' || isAbsolute(asset.path) || /[:\\]/.test(asset.path) ||
        asset.path.split('/').some(part => !part || part === '.' || part === '..') ||
        seen.has(asset.path.toLowerCase()) || !/^[0-9a-f]{64}$/i.test(asset.sha256))
      throw Error('invalid_recorded_asset');
    seen.add(asset.path.toLowerCase());
    const source = safeLocalPath(asset.source, productionRoot);
    const target = safeLocalPath(join(checkout, asset.path), productionRoot);
    const bytes = readFileSync(source);
    const matches = value => (asset.size === undefined || value.length === asset.size) &&
      digest(value) === asset.sha256.toLowerCase();
    if (!matches(bytes)) throw Error(`private_source_mismatch: ${asset.path}`);
    const present = existsSync(target);
    if (present && !matches(readFileSync(target))) throw Error(`private_target_conflict: ${asset.path}`);
    return { target, bytes, present };
  });
}

export function materializeRecordedAssets(checkout, assets, { productionRoot, verifyOnly = false } = {}) {
  // Validate the entire input/target set before writing any of it. Existing bytes
  // are never overwritten, including when preparing an already populated clone.
  const inputs = recordedInputs(checkout, assets, productionRoot);
  if (verifyOnly) return 0;
  let copied = 0;
  for (const { target, bytes, present } of inputs) {
    if (present) continue;
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes, { flag: 'wx' });
    copied++;
  }
  return copied;
}

export function prepareOfflineAssets(sourcesFile = process.env.WEB_OFFLINE_ASSET_SOURCES) {
  if (!sourcesFile) throw Error('WEB_OFFLINE_ASSET_SOURCES or --sources FILE is required');
  const manifestFile = join(root, 'docs/project-control/web-runtime-assets-manifest-v1.json');
  const manifest = json(manifestFile);
  const productionRoot = manifest.production_evidence_root;
  safeLocalPath(root, productionRoot);
  const configFile = safeLocalPath(sourcesFile, productionRoot);
  const config = json(configFile);
  const location = key => {
    if (typeof config[key] !== 'string' || !config[key].trim()) throw Error(`private_source_required: ${key}`);
    return safeLocalPath(resolve(dirname(configFile), config[key]), productionRoot);
  };
  const packageRoot = location('assetPackage');
  const lofiRoot = location('lofiRoot');
  const rainbowArt = location('rainbowArt');
  const audioRoot = location('audioRoot');
  const heimdallRoot = location('heimdallRoot');
  const assets = [];
  for (const file of json(join(root, 'docs/project-control/login-background-lofi-v1-private-assets.json')).files)
    assets.push({ ...file, source: join(lofiRoot, file.path) });
  for (const file of json(join(root, 'docs/project-control/g111-rainbow-private-assets.json')).assets)
    assets.push({ path: `public/${file.path}`, size: file.bytes, sha256: file.sha256, source: rainbowArt });
  // Same source-basename mapping as the existing audio/browser fixtures, but the
  // containing directory is supplied explicitly rather than taken from old PCs.
  for (const file of json(join(root, 'docs/ro-user-map-music-g108.json')).assets)
    assets.push({ path: `public${file.url}`, size: file.bytes, sha256: file.sha256,
      source: join(audioRoot, basename(file.source.replaceAll('\\', '/'))) });
  const art = HEIMDALL_ASSETS.art;
  assets.push({ path: `ops/ro-stack/dashboard${art.url}`, sha256: art.sha256,
    source: join(heimdallRoot, basename(art.url)) });
  materializeRecordedAssets(root, assets, { productionRoot, verifyOnly: true });

  const lock = json(join(root, 'docs/project-control/web-runtime-asset-package-lock-v1.json'));
  if (digest(canonicalManifestBytes(readFileSync(manifestFile))) !== lock.manifest_sha256)
    throw Error('manifest_hash_mismatch');
  const tree = validateManifest(manifest);
  // The package reader rejects links during enumeration, after hashing known
  // files. Check every known source/target first, including dangling links.
  for (const name of ['manifest.json', 'asset-package.json', 'provenance.json', 'assets'])
    safeLocalPath(join(packageRoot, name), productionRoot);
  for (const asset of manifest.assets) {
    safeLocalPath(join(packageRoot, 'assets', asset.relative_path), productionRoot);
    safeLocalPath(join(root, asset.relative_path), productionRoot);
  }
  const tracked = new Set(execFileSync('git', ['ls-files', '-z'], { cwd: root, timeout: 30000, windowsHide: true })
    .toString('utf8').split('\0').filter(Boolean));
  // These exact-byte records are the only post-package inputs accepted by the
  // official materializer's unmanifested-file guard. Never change its manifest.
  for (const asset of assets) tracked.add(asset.path);
  const result = materializePackage(packageRoot, root, manifest, tree, lock, tracked);
  if (!result.ok) throw Error(`private_package_invalid: ${JSON.stringify(result)}`);
  const copied = materializeRecordedAssets(root, assets, { productionRoot });
  const receipt = { scope: 'OFFLINE_SOURCE_ONLY', packageAssets: manifest.asset_count,
    privateAssets: assets.length, copied, productionTouched: false };
  console.log(JSON.stringify(receipt));
  return receipt;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.length && (args.length !== 2 || args[0] !== '--sources')) throw Error('usage: [--sources FILE]');
    prepareOfflineAssets(args[1]);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
