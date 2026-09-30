// Offline candidate preparation only. No release, authority lock or Production writes.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { validateManifest } from './materialize-web-runtime-assets.mjs';

const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const tree = files => hash(files.map(f => `${f.path}\0${f.size}\0${f.sha256.toLowerCase()}\n`).join(''));
const validPath = p => /^(?:public\/ro\/client\/(?:monster-actions|rift-actions)\/[a-zA-Z0-9_/-]+\.(?:png|json)|ops\/ro-stack\/dashboard\/assets\/odin-eye\/[abc]-closed\.png)$/.test(p) && !p.split('/').includes('..');
const within = (p, root) => p === root || p.startsWith(root + path.sep);
function safeRoot(root) {
  const resolved = fs.realpathSync(root);
  if (resolved.split(/[\\/]/).some(p => p.toLowerCase() === 'ghost-island-production')) throw Error('production_path_forbidden');
  if (fs.lstatSync(root).isSymbolicLink()) throw Error('symlink_forbidden');
  return resolved;
}
function list(root, relative = '') {
  return fs.readdirSync(path.join(root, relative), { withFileTypes: true }).flatMap(entry => {
    const name = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) throw Error('symlink_forbidden');
    if (entry.isDirectory()) return list(root, name);
    if (!entry.isFile()) throw Error('special_file_forbidden');
    return [name];
  });
}
export function prepare({ recordBytes, baseManifest, privateRoot, sourceSha }) {
  const record = JSON.parse(recordBytes), root = safeRoot(privateRoot);
  if (record.record !== 'ODIN_EYE_RIFT_V1_PRIVATE_ASSETS' || record.public_git_tracked !== false ||
      !/^[0-9a-f]{40}$/.test(sourceSha) || !/^[0-9a-f]{64}$/.test(record.source_archive?.sha256 ?? '') || !Array.isArray(record.files)) throw Error('invalid_record');
  let previous = ''; const seen = new Set();
  for (const f of record.files) {
    if (!validPath(f.path) || f.path <= previous || seen.has(f.path.toLowerCase()) ||
        !/^[0-9a-f]{64}$/i.test(f.sha256) || !Number.isSafeInteger(f.size) || f.size < 1) throw Error('invalid_record_file');
    const expectedKind = f.path.startsWith('public/') ? 'AUTHORIZED_CLIENT_DERIVATIVE' : 'USER_PROVIDED_REFERENCE_DERIVATIVE';
    if (f.source_kind !== expectedKind) throw Error('source_kind_mismatch');
    seen.add(f.path.toLowerCase()); previous = f.path;
  }
  if (record.file_count !== record.files.length || record.total_bytes !== record.files.reduce((n,f) => n + f.size, 0) ||
      record.asset_tree_sha256 !== tree(record.files)) throw Error('record_totals_mismatch');
  const all = list(root);
  const allowed = new Set(record.files.map(f => f.path));
  allowed.add('odin-eye-rift-v1-private-assets.json');
  if (all.some(p => !allowed.has(p))) throw Error('unmanifested_private_file');
  for (const f of record.files) {
    const file = path.join(root, f.path);
    if (!fs.existsSync(file) || !within(fs.realpathSync(file), root)) throw Error(`missing_or_escaped:${f.path}`);
    const bytes = fs.readFileSync(file);
    if (bytes.length !== f.size || hash(bytes) !== f.sha256.toLowerCase()) throw Error(`private_hash_mismatch:${f.path}`);
  }
  const metadata = path.join(root, 'odin-eye-rift-v1-private-assets.json');
  if (fs.existsSync(metadata) && JSON.stringify(JSON.parse(fs.readFileSync(metadata))) !== JSON.stringify(record)) throw Error('private_record_mismatch');
  validateManifest(baseManifest);
  const assets = new Map(baseManifest.assets.map(a => [a.relative_path, a]));
  for (const f of record.files) {
    const a = { relative_path: f.path, size: f.size, sha256: f.sha256.toLowerCase(), extension: path.extname(f.path),
      required_for_web_runtime: true, source_class: 'PRIVATE_PACKAGE_REQUIRED', source_provenance: {
        kind: f.source_kind, source_record_sha256: hash(recordBytes), source_web_sha: sourceSha,
        ...(f.source_kind === 'AUTHORIZED_CLIENT_DERIVATIVE' ? { source_archive_sha256: record.source_archive.sha256 } : {}),
      } };
    const old = assets.get(f.path);
    if (old && (old.sha256 !== a.sha256 || old.size !== a.size)) throw Error(`base_asset_conflict:${f.path}`);
    if (!old) assets.set(f.path, a);
  }
  const sorted = [...assets.values()].sort((a,b) => a.relative_path < b.relative_path ? -1 : 1);
  const manifest = { ...baseManifest, asset_count: sorted.length, package_required_asset_count: sorted.length,
    source_class_counts: { AUTHORIZED_CLIENT_SOURCE: 0, PRIVATE_PACKAGE_REQUIRED: 0 }, assets: sorted,
    expected_package_tree_sha256: hash(sorted.map(a => `${a.relative_path}\0${a.size}\0${a.sha256}\n`).join('')) };
  for (const a of sorted) manifest.source_class_counts[a.source_class]++;
  validateManifest(manifest);
  return { manifest, record, report: { result: 'PASS', status: 'DRAFT_NOT_ADMITTED', source_sha: sourceSha,
    source_record_sha256: hash(recordBytes), file_count: record.file_count, total_bytes: record.total_bytes,
    asset_tree_sha256: record.asset_tree_sha256, base_asset_count: baseManifest.asset_count,
    combined_asset_count: manifest.asset_count, combined_tree_sha256: manifest.expected_package_tree_sha256,
    private_release_published: false, authority_lock_changed: false, production_touched: false } };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2), opts = {};
    for (let i=0;i<args.length;i+=2) {
      if (!['--record','--base-manifest','--private-root','--source-sha','--output-root'].includes(args[i]) || !args[i+1]) throw Error('invalid_arguments');
      opts[args[i].slice(2)] = args[i+1];
    }
    const result = prepare({ recordBytes: fs.readFileSync(opts.record), baseManifest: JSON.parse(fs.readFileSync(opts['base-manifest'])), privateRoot: opts['private-root'], sourceSha: opts['source-sha'] });
    if (opts['output-root']) {
      const output = path.resolve(opts['output-root']), parent = safeRoot(path.dirname(output));
      const source = safeRoot(opts['private-root']);
      if (output.split(/[\\/]/).some(p => p.toLowerCase() === 'ghost-island-production') ||
          fs.existsSync(output) || !within(output, parent) || within(output, source) || within(source, output)) throw Error('unsafe_or_existing_output');
      fs.mkdirSync(output);
      for (const f of result.record.files) {
        const target = path.join(output, 'private-delta', f.path);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(path.join(source, f.path), target, fs.constants.COPYFILE_EXCL);
        if (hash(fs.readFileSync(target)) !== f.sha256.toLowerCase()) throw Error('staged_hash_mismatch');
      }
      for (const [name, data] of [['combined-manifest-proposal.json',result.manifest],['odin-private-record.json',result.record],['preparation-report.json',result.report]])
        fs.writeFileSync(path.join(output, name), JSON.stringify(data,null,2)+'\n', { flag: 'wx' });
    }
    console.log(JSON.stringify(result.report));
  } catch (e) { console.error(JSON.stringify({ result:'FAIL',firstBrokenLayer:'DATA_INDEX',error:e.message })); process.exitCode=1; }
}
