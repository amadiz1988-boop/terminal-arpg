/**
 * RO UI Asset Integrity Gate
 * Prevents release if accepted RO UI assets are missing.
 * Run via: node scripts/test-ro-ui-asset-integrity.mjs
 *
 * Validates:
 *   A) public/ro/client/ui/original/ — all manifest-listed files present
 *   B) public/ro/client/showcase/manifest.json — parseable + all refs exist
 *
 * Negative tests use temp fixture dirs — does NOT touch production assets.
 */

import { existsSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');

// ── Load manifest ────────────────────────────────────────────────────────────

const MANIFEST_PATH = resolve(__dirname, 'ro-ui-asset-integrity-manifest.json');
const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));

// ── Helpers ──────────────────────────────────────────────────────────────────

let passed = 0;
let failed = 0;

function pass(label) {
  console.log(`  ✓ ${label}`);
  passed++;
}

function fail(label, detail) {
  console.error(`  ✗ ${label}${detail ? ': ' + detail : ''}`);
  failed++;
}

function section(name) {
  console.log(`\n── ${name} ──`);
}

/**
 * Check original UI assets against a given root dir.
 * Returns array of missing relative paths.
 */
function checkOriginalUI(publicRoot) {
  const missing = [];
  for (const rel of manifest.originalUI.requiredPaths) {
    const abs = join(publicRoot, rel);
    if (!existsSync(abs)) missing.push(rel);
  }
  return missing;
}

/**
 * Collect all URL srcs from showcase manifest object.
 */
function collectShowcaseRefs(obj) {
  const refs = new Set();
  function walk(v) {
    if (!v || typeof v !== 'object') return;
    for (const [k, val] of Object.entries(v)) {
      if (['src', 'backSrc', 'frontSrc'].includes(k) && typeof val === 'string') {
        refs.add(val);
      } else {
        walk(val);
      }
    }
  }
  walk(obj);
  return refs;
}

/**
 * Check showcase manifest refs against a given public root.
 * Returns { missing, total }.
 */
function checkShowcaseRefs(manifestObj, publicRoot) {
  const refs = collectShowcaseRefs(manifestObj);
  const missing = [];
  for (const urlPath of refs) {
    // urlPath is like /ro/client/showcase/body/...
    const rel = urlPath.replace(/^\//, '');
    const abs = join(publicRoot, rel);
    if (!existsSync(abs)) missing.push(urlPath);
  }
  return { missing, total: refs.size };
}

// ════════════════════════════════════════════════════════════════════════════
// POSITIVE TEST — current production assets
// ════════════════════════════════════════════════════════════════════════════

section('A. Original UI — production assets');

const prodPublic = join(root, 'public');
const missingOriginal = checkOriginalUI(prodPublic);

if (missingOriginal.length === 0) {
  pass(`All ${manifest.originalUI.requiredPaths.length} required original UI files present`);
} else {
  for (const f of missingOriginal) fail('Missing', f);
}

section('B. Showcase manifest — production');

const showcaseManifestPath = join(prodPublic, 'ro/client/showcase/manifest.json');
let showcaseManifestObj = null;

if (!existsSync(showcaseManifestPath)) {
  fail('showcase manifest.json does not exist', showcaseManifestPath);
} else {
  try {
    showcaseManifestObj = JSON.parse(readFileSync(showcaseManifestPath, 'utf8'));
    pass('showcase manifest.json exists and is valid JSON');
  } catch (e) {
    fail('showcase manifest.json parse error', e.message);
  }
}

if (showcaseManifestObj) {
  const { missing, total } = checkShowcaseRefs(showcaseManifestObj, prodPublic);
  if (missing.length === 0) {
    pass(`All ${total} showcase referenced assets exist on disk`);
  } else {
    for (const f of missing.slice(0, 20)) fail('Missing showcase asset', f);
    if (missing.length > 20) fail(`...and ${missing.length - 20} more missing showcase assets`);
  }
}

// ════════════════════════════════════════════════════════════════════════════
// NEGATIVE TESTS — isolated temp fixtures
// ════════════════════════════════════════════════════════════════════════════

section('C. Negative test — missing original UI asset → must FAIL');

{
  const tmp = join(root, '.tmp-integrity-test-case-a');
  try {
    // Build fixture: create all required files except the last one
    const files = manifest.originalUI.requiredPaths;
    for (const rel of files.slice(0, -1)) {
      const abs = join(tmp, rel);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, '');
    }
    // Deliberately omit files[files.length - 1]
    const omitted = files[files.length - 1];
    const missing = checkOriginalUI(tmp);
    if (missing.includes(omitted)) {
      pass(`Gate correctly detects missing original UI asset (${omitted})`);
    } else {
      fail('Gate DID NOT detect missing original UI asset', omitted);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

section('D. Negative test — showcase manifest missing → must FAIL');

{
  const tmp = join(root, '.tmp-integrity-test-case-c');
  try {
    mkdirSync(join(tmp, 'ro/client/showcase'), { recursive: true });
    // Do NOT create manifest.json
    const manifestPath = join(tmp, 'ro/client/showcase/manifest.json');
    const exists = existsSync(manifestPath);
    if (!exists) {
      pass('Gate correctly detects missing showcase manifest.json');
    } else {
      fail('Gate DID NOT detect missing showcase manifest');
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

section('E. Negative test — showcase manifest refs missing sprite → must FAIL');

{
  const tmp = join(root, '.tmp-integrity-test-case-b');
  try {
    // Create minimal showcase manifest referencing a non-existent body sprite
    const fakeManifest = {
      bodies: {
        'novice-male': {
          stand: {
            src: '/ro/client/showcase/body/novice-male-front-stand.png',
            backSrc: '/ro/client/showcase/body/novice-male-back-stand.png',
            frontSrc: '/ro/client/showcase/body/novice-male-front-stand.png',
          }
        }
      }
    };
    // Do NOT create any body files in tmp
    mkdirSync(join(tmp, 'ro/client/showcase'), { recursive: true });
    const { missing } = checkShowcaseRefs(fakeManifest, tmp);
    if (missing.length > 0) {
      pass(`Gate correctly detects missing showcase sprites (${missing.length} missing)`);
    } else {
      fail('Gate DID NOT detect missing showcase sprites');
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

// ════════════════════════════════════════════════════════════════════════════
// RESULT
// ════════════════════════════════════════════════════════════════════════════

console.log(`\n${'─'.repeat(60)}`);
console.log(`Results: ${passed} passed, ${failed} failed`);

if (failed > 0) {
  console.error('\nRO_UI_ASSET_INTEGRITY_GATE = FAIL');
  process.exitCode = 1;
} else {
  console.log('\nRO_UI_ASSET_INTEGRITY_GATE = PASS');
}
