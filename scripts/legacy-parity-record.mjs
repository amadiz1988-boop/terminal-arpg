#!/usr/bin/env node
// G8L-211 G4: re-measures and rewrites the two measured lists of docs/g211/legacy-parity.json - knownDiffs (paperdoll cells that differ from
// Legacy) and iosFlush (flush-model cells and the static scan). The legal update after a fix (U4): run this, review the JSON diff, commit.
// The test (scripts/test-g211-legacy-parity-paperdoll.mjs) holds a ceiling the lists may not grow past, so recording a new difference is a
// reviewed test change, not this command. Causes: each differing cell is measured again with even-sized frames (no half-pixel centring);
// what is left is attributed by rule below and listed in `causes`.
//   node scripts/legacy-parity-record.mjs            print what would be written
//   node scripts/legacy-parity-record.mjs --write    write docs/g211/legacy-parity.json
// Borrowed from: scripts/legacy-parity-lock.mjs (same file, --write split), scripts/gen-rbl-vendor.mjs:161-180.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { PARITY } from './legacy-parity-lock.mjs';
import { scanDashboard } from './lib/legacy-parity-flush-scan.mjs';
import { FLUSH_TINT, cases, flushCases, loadParity, measureCases, measureFlush, openParityPage, synthetic } from './lib/legacy-parity-paperdoll.mjs';

export const CAUSES = Object.freeze({
  halfPixel: 'odd-sized frame lands 1px right/down: paintCommand draws at (-w/2, -h/2) (appearance-paperdoll.mjs paintCommand), Legacy at '
    + '(-size >> 1) after truncating the layer origin (vendor/rbl/Renderer/SpriteRenderer.js:345-347,383-386); gone when every frame is even-sized',
  shieldOrder: 'shield drawn after the body in every direction; Legacy draws it before the robe and body when 1 < direction < 6 '
    + '(vendor/rbl/Renderer/Entity/EntityRender.js:366-385 `behind`, :456-458)',
  attackGroup: "paperdoll 'attack' plays ACT group 32-39 (PROFILE.groups.attack, appearance-pack.mjs); Legacy setAction(ATTACK) plays "
    + 'ATTACK1/2/3 by weapon (DB.getWeaponAction) and the attack slice frame (vendor/rbl/Renderer/Entity/EntityAction.js:94-112). Open on purpose: '
    + 'the group map is the shipped pack contract (PROFILE.groups in appearance-pack.mjs / ro-appearance-consumer.mjs / ro-appearance-pack.mjs, built-pack goldens, '
    + 'appearance-raw-* use attack=32 as READYFIGHT), so moving it to ATTACK1 (40) plus weapon-chosen ATTACK2/3 is a pack-format change outside U4',
  unexplained: 'left after the rules above; read the cell',
});

const layerOf = layers => (layers.length === 1 ? 'body' : layers.length === 2 ? layers[1] : 'all');

export async function measureAll() {
  const list = cases(), byId = new Map(list.map(item => [item.id, item]));
  const run = async (sets, measure, input, options) => {
    const page = await openParityPage();
    try { await loadParity(page.page, sets); const rows = await measure(page.page, input, options); if (page.errors.length) throw new Error(page.errors.join(' | ')); return rows; }
    finally { await page.close(); }
  };
  const parity = JSON.parse(readFileSync(PARITY, 'utf8'));
  const rows = await run(synthetic(), measureCases, list, { tolerance: parity.tolerance });
  const even = new Map((await run(synthetic({ even: true }), measureCases, list, { tolerance: parity.tolerance })).map(row => [row.id, row]));
  const knownDiffs = rows.filter(row => row.diff > 0).map(row => {
    const item = byId.get(row.id), causes = [];
    if (even.get(row.id).diff !== row.diff) causes.push('halfPixel');
    if (even.get(row.id).diff > 0) {
      if (item.layers.includes('shield') && item.action !== 'attack' && item.dir > 1 && item.dir < 6) causes.push('shieldOrder');
      if (item.action === 'attack') causes.push('attackGroup');
      if (causes.length === (causes.includes('halfPixel') ? 1 : 0)) causes.push('unexplained');
    }
    return { cell: row.id, layer: layerOf(item.layers), action: item.action, dir: item.dir, diffPixels: row.diff, maxDelta: row.maxDelta, causes };
  });
  const flush = await run(synthetic({ tint: FLUSH_TINT }), measureFlush, flushCases(), { tolerance: parity.tolerance });
  const staticScan = scanDashboard();
  const assessed = new Map((parity.iosFlush?.staticViolations ?? []).map(v => [`${v.file}|${v.fn}|${v.canvas}`, v.assessment]));
  return { knownDiffs, iosFlush: {
    model: 'scripts/lib/legacy-parity-page.mjs flush model: 2D commands queued per context, a drawImage source canvas read at flush (WebKit); vendor/rbl/Renderer/SpriteRenderer.js:345-350',
    tint: FLUSH_TINT,
    cells: flush.map(row => ({ cell: row.id, legacyLost: row.legacy.diff, oursLost: row.ours.diff })),
    staticViolations: staticScan.map(v => ({ ...v, assessment: assessed.get(`${v.file}|${v.fn}|${v.canvas}`) ?? 'unassessed' })),
  } };
}

export async function run(argv = process.argv.slice(2), log = console.log) {
  const parity = JSON.parse(readFileSync(PARITY, 'utf8')), measured = await measureAll();
  const next = { ...parity, causes: CAUSES, knownDiffs: measured.knownDiffs, iosFlush: measured.iosFlush };
  if (argv.includes('--write')) writeFileSync(PARITY, `${JSON.stringify(next, null, 1)}\n`);
  log(`legacy-parity-record: ${measured.knownDiffs.length} known cells, ${measured.knownDiffs.reduce((n, d) => n + d.diffPixels, 0)} pixels; `
    + `flush cells ${measured.iosFlush.cells.filter(c => c.oursLost).length}; static ${measured.iosFlush.staticViolations.length}${argv.includes('--write') ? ' (written)' : ''}`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await run();
