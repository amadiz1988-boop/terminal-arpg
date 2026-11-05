// G8L-94 regression mutations. Same Vite/VM in-memory form as odin-eye-mutants.mjs; no product writes.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { HANG_CEILING_MS } from './lib/hang-ceiling.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const odin = '/ops/ro-stack/dashboard/odin-eye.js';
const app = '/ops/ro-stack/dashboard/app.js';
const missing = 'if (!bodyImg || !hairImg) { unavailable(ctx); return; }';
const heroTest = '主角沒有身體／頭髮圖時只寫';
export const mutants = [
  { name: 'invalid resource escapes', file: '/ops/ro-stack/dashboard/player-web-observability.js', test: 'skips invalid names individually', edits: [['let resource; try { resource = new URL(entry.name).pathname; } catch { return; }', 'const resource = new URL(entry.name).pathname;']] },
  { name: 'failed loader stays latched', file: app, test: 'existing loader releases a failed request', edits: [['.finally(() => { characterShowcase.loading = null; })', '.finally(() => {})']] },
  { name: 'direct LOG omits shared loader', file: app, test: 'loads the shared manifest on opening', edits: [['prepareHero: () => loadCharacterShowcase({ preload: false }),', 'prepareHero: () => null,']] },
  { name: 'opening never prepares hero', file: odin, test: 'retries a failure only on the next opening', edits: [['Promise.resolve(safe(options.prepareHero)).then(() => { st.heroAt = -1e9; }).catch(() => {});', 'Promise.resolve().catch(() => {});']] },
  { name: 'pause leaves post distortion', file: odin, test: 'cleans opening post effects', edits: [['postEnd(); restoreTaken();\n      st.flyers.length', 'restoreTaken();\n      st.flyers.length']] },
  { name: 'document hides without cleanup', file: odin, test: 'cleans opening post effects on document', edits: [["doc.addEventListener?.('visibilitychange', onVisibility);", "doc.addEventListener?.('visibilitychange', () => {});"]] },
  { name: 'resize hides without cleanup', file: odin, test: 'cleans opening post effects on resize', edits: [['st.resize = new root.ResizeObserver(() => {\n            measure();\n            if (!visible()) { pause(); return; }', 'st.resize = new root.ResizeObserver(() => {\n            measure();\n            if (!visible()) return;']] },
  { name: 'frame hides without cleanup', file: odin, test: 'cleans opening post effects on frame', edits: [['if (!visible()) { pause(); return; } // 分頁／文件隱藏', 'if (!visible()) return; // 分頁／文件隱藏']] },
  { name: 'taken retains removed rows', file: odin, test: 'releases captured DOM spans', edits: [
    ['function captureText(t) {\n      st.taken = st.taken.filter((span) => log.contains(span));', 'function captureText(t) {'],
    ['function onRows(records) {\n      st.taken = st.taken.filter((span) => log.contains(span));', 'function onRows(records) {'],
  ] },
  { name: 'hidden kills still produce effects', file: odin, test: 'does not accumulate kills while LOG is hidden', edits: [['measure();\n          if (!visible()) { pause(); return; }', '']] },
  ...[
    ['arbitrary rectangle substitute', 'ctx.fillRect(-4, -9, 8, 18);'],
    ['image substitute', 'ctx.drawImage(st.under, 0, 0, 8, 18);'],
    ['path substitute', 'ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(8, 18); ctx.fill();'],
    ['hair-only accepted', ''],
    ['body-only accepted', ''],
  ].map(([name, drawing]) => ({ name, file: odin, test: heroTest, edits: [[missing,
    drawing ? `if (!bodyImg || !hairImg) { ${drawing} unavailable(ctx); return; }` :
      name === 'hair-only accepted' ? 'if (!hairImg) { unavailable(ctx); return; }' : 'if (!bodyImg) { unavailable(ctx); return; }',
  ]] })),
];

function run(mutant) {
  const result = spawnSync(process.execPath, ['--max-old-space-size=2048', 'node_modules/vitest/vitest.mjs', 'run', '--config', 'scripts/odin-eye-fix-mutant.vitest.config.mjs', ...(mutant ? ['-t', mutant.test] : [])], {
    cwd: root, encoding: 'utf8', timeout: HANG_CEILING_MS, maxBuffer: 4 * 1024 * 1024,
    env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=2048', ODIN_EYE_FIX_MUTANT: JSON.stringify(mutant) },
  });
  const out = result.stdout + result.stderr;
  const killed = result.status === 1 && /AssertionError/u.test(out) && out.includes(mutant?.test ?? '') && !/MUTANT_ANCHOR|ReferenceError|SyntaxError/u.test(out);
  return { name: mutant?.name ?? 'control', code: result.status, killed, error: result.error?.message, out };
}
export function runFixMutants() {
  const control = run(null);
  if (control.code !== 0) return { control, total: 0, survived: ['control failed'], toolErrors: ['control failed'], results: [] };
  const results = mutants.map(run);
  return { control, total: results.length, survived: results.filter(r => !r.killed).map(r => r.name),
    toolErrors: results.filter(r => r.code !== 0 && !r.killed).map(r => r.name), results };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const report = runFixMutants();
  for (const r of report.results) console.log(`${r.killed ? 'KILLED' : 'NOT_KILLED'} ${r.name}\n${r.out}`);
  console.log(JSON.stringify({ total: report.total, survived: report.survived, toolErrors: report.toolErrors }));
  if (report.control.code !== 0) console.log(report.control.out);
  process.exit(report.survived.length || report.toolErrors.length ? 1 : 0);
}
