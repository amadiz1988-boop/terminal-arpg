/**
 * RO UI Asset Integrity Gate
 *
 * Release safety check: confirms every asset actually referenced by the
 * frontend (CSS url(), HTML src/data-game-src, showcase manifest) exists
 * on disk.  Only ACTUAL_FRONTEND_REFERENCE or ACTUAL_MANIFEST_REFERENCE
 * assets are checked — guessed filenames never cause a FAIL.
 *
 * Usage:
 *   node scripts/test-ro-ui-asset-integrity.mjs
 *   node scripts/test-ro-ui-asset-integrity.mjs --fixture <dir>
 *
 * Exit 0 = PASS, Exit 1 = FAIL
 */

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const worktreeRoot = resolve(__dirname, '..');

// Allow --fixture <dir> override for negative tests (points at a temp public root)
const fixtureArg = process.argv.indexOf('--fixture');
const publicRoot =
  fixtureArg !== -1
    ? resolve(process.argv[fixtureArg + 1])
    : join(worktreeRoot, 'public');

const dashboardDir = join(worktreeRoot, 'ops', 'ro-stack', 'dashboard');

// ─── 1. Extract actual frontend references ───────────────────────────────────

/** Parse url('…') / url("…") from CSS text, return paths starting with /ro/ */
function extractCssUrls(css) {
  const urls = [];
  const re = /url\(\s*['"]?([^'")\s]+)['"]?\s*\)/g;
  let m;
  while ((m = re.exec(css)) !== null) {
    if (m[1].startsWith('/ro/')) urls.push(m[1]);
  }
  return urls;
}

/** Parse src="…" and data-game-src="…" from HTML, return paths starting with /ro/ */
function extractHtmlSrcs(html) {
  const urls = [];
  const re = /(?:src|data-game-src)=['"]([^'"]+)['"]/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    if (m[1].startsWith('/ro/')) urls.push(m[1]);
  }
  return urls;
}

const sourceFiles = [
  { file: join(dashboardDir, 'styles.css'),    extract: extractCssUrls },
  { file: join(dashboardDir, 'ro-ui-kit.css'), extract: extractCssUrls },
];

// HTML: the served index.html is generated; check the template/source in dashboard dir
const indexCandidates = [
  join(dashboardDir, 'index.html'),
  join(worktreeRoot, 'app', 'index.html'),
  join(worktreeRoot, 'index.html'),
];
for (const p of indexCandidates) {
  if (existsSync(p)) {
    sourceFiles.push({ file: p, extract: extractHtmlSrcs });
    break;
  }
}

const referencedPaths = new Set();
const referenceOrigins = {};  // path → file:line

for (const { file, extract } of sourceFiles) {
  if (!existsSync(file)) continue;
  const text = readFileSync(file, 'utf8');
  const urls = extract(text);
  const lines = text.split('\n');
  for (const url of urls) {
    referencedPaths.add(url);
    if (!referenceOrigins[url]) {
      // find line number
      const lineIdx = lines.findIndex(l => l.includes(url));
      referenceOrigins[url] =
        `${file.replace(worktreeRoot + '\\', '').replace(worktreeRoot + '/', '')}:${lineIdx + 1}`;
    }
  }
}

// Filter to /ro/client/ui/original/* for the UI gate
const requiredOriginalUIPaths = [...referencedPaths].filter(p =>
  p.startsWith('/ro/client/ui/original/'),
);

// ─── 2. Showcase manifest integrity ──────────────────────────────────────────

const manifestPath = join(publicRoot, 'ro', 'client', 'showcase', 'manifest.json');

let manifestExists = false;
let manifestValid = false;
let manifestReferencedFiles = [];
let manifestParseError = null;

if (existsSync(manifestPath)) {
  manifestExists = true;
  try {
    const raw = readFileSync(manifestPath, 'utf8');
    const manifest = JSON.parse(raw);
    manifestValid = true;

    // Collect all file references inside body / hair
    const showcaseBase = join(publicRoot, 'ro', 'client', 'showcase');

    function collectSrcs(obj, acc) {
      if (!obj || typeof obj !== 'object') return;
      for (const [k, v] of Object.entries(obj)) {
        if (typeof v === 'string' && (v.endsWith('.png') || v.endsWith('.jpg'))) {
          acc.push(v);
        } else if (typeof v === 'object') {
          collectSrcs(v, acc);
        }
      }
    }

    const rawSrcs = [];
    if (manifest.body) collectSrcs(manifest.body, rawSrcs);
    if (manifest.hair) collectSrcs(manifest.hair, rawSrcs);

    // Resolve relative paths against showcase base
    manifestReferencedFiles = rawSrcs.map(src => ({
      src,
      absolutePath: src.startsWith('/')
        ? join(publicRoot, src)
        : join(showcaseBase, src),
    }));
  } catch (e) {
    manifestParseError = e.message;
  }
}

// ─── 3. Check files on disk ──────────────────────────────────────────────────

const missingOriginalUI = [];
for (const urlPath of requiredOriginalUIPaths) {
  // Strip leading slash, resolve against publicRoot
  const diskPath = join(publicRoot, urlPath.slice(1).replace(/\//g, require_sep()));
  if (!existsSync(diskPath)) {
    missingOriginalUI.push({ urlPath, diskPath, origin: referenceOrigins[urlPath] ?? '?' });
  }
}

function require_sep() { return process.platform === 'win32' ? '\\' : '/'; }

// Re-do disk check with proper separator
const missingOriginalUI2 = [];
for (const urlPath of requiredOriginalUIPaths) {
  const rel = urlPath.slice(1).split('/').join(require_sep());
  const diskPath = join(publicRoot, rel);
  if (!existsSync(diskPath)) {
    missingOriginalUI2.push({ urlPath, diskPath, origin: referenceOrigins[urlPath] ?? '?' });
  }
}

const missingManifestRefs = [];
for (const { src, absolutePath } of manifestReferencedFiles) {
  if (!existsSync(absolutePath)) {
    missingManifestRefs.push({ src, absolutePath });
  }
}

// ─── 4. Report ───────────────────────────────────────────────────────────────

const totalOriginalUI = requiredOriginalUIPaths.length;
const totalManifestRefs = manifestReferencedFiles.length;
const missingUI = missingOriginalUI2.length;
const missingManifest = missingManifestRefs.length;

console.log('');
console.log('══════════════════════════════════════════════════════');
console.log('  RO UI ASSET INTEGRITY GATE');
console.log('══════════════════════════════════════════════════════');
console.log(`  public root : ${publicRoot}`);
console.log('');
console.log(`  [UI/original] actual frontend references : ${totalOriginalUI}`);
console.log(`  [UI/original] missing on disk            : ${missingUI}`);
console.log('');

if (missingUI > 0) {
  console.log('  MISSING ORIGINAL UI ASSETS:');
  for (const { urlPath, origin } of missingOriginalUI2) {
    console.log(`    ✗  ${urlPath}  (ref: ${origin})`);
  }
  console.log('');
}

console.log(`  [showcase manifest] exists               : ${manifestExists}`);
console.log(`  [showcase manifest] valid JSON           : ${manifestValid}`);
if (manifestParseError) console.log(`  [showcase manifest] parse error          : ${manifestParseError}`);
console.log(`  [showcase manifest] referenced files     : ${totalManifestRefs}`);
console.log(`  [showcase manifest] missing on disk      : ${missingManifest}`);
console.log('');

if (missingManifest > 0) {
  const shown = missingManifestRefs.slice(0, 20);
  console.log('  MISSING MANIFEST-REFERENCED FILES (first 20):');
  for (const { src } of shown) {
    console.log(`    ✗  ${src}`);
  }
  if (missingManifestRefs.length > 20) {
    console.log(`    … and ${missingManifestRefs.length - 20} more`);
  }
  console.log('');
}

// ─── 5. Gate decision ────────────────────────────────────────────────────────

const fail =
  missingUI > 0 ||
  !manifestExists ||
  !manifestValid ||
  missingManifest > 0;

if (fail) {
  const reasons = [];
  if (missingUI > 0)       reasons.push(`${missingUI} referenced UI asset(s) missing`);
  if (!manifestExists)     reasons.push('showcase manifest missing');
  if (!manifestValid)      reasons.push('showcase manifest invalid JSON');
  if (missingManifest > 0) reasons.push(`${missingManifest} manifest-referenced file(s) missing`);
  console.log(`  ✗ RO_UI_ASSET_INTEGRITY_FAIL`);
  console.log(`    Reasons: ${reasons.join(' | ')}`);
  console.log('');
  console.log('══════════════════════════════════════════════════════');
  process.exitCode = 1;
} else {
  console.log('  ✓ RO_UI_ASSET_INTEGRITY_PASS');
  console.log('    All referenced original UI assets present.');
  console.log('    Showcase manifest valid and all references resolve.');
  console.log('');
  console.log('══════════════════════════════════════════════════════');
  process.exitCode = 0;
}
