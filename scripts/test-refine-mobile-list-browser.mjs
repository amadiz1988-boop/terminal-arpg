// G8L-211 UI-3: on a phone the 精煉 page's 可精煉裝備 list reaches the top edge of the bottom menu and scrolls to its last item.
// Existing notify lane entry: install engines with `npx playwright install chromium webkit`.
import test from 'node:test';
import {runRefineMobileListChecks} from './lib/refine-mobile-list-check.mjs';

// REFINE_LIST_CPU_RATE (Chromium only) slows the page's CPU for the load re-runs; the checks wait on conditions, not on time.
const cpuRate = Number(process.env.REFINE_LIST_CPU_RATE || 1);
for (const engine of ['chromium', 'webkit'])
  await test(`${engine}: 可精煉裝備 list ends at the bottom menu's top edge and its last row is reachable`, {timeout: 480000}, async () => {
    const results = await runRefineMobileListChecks({engine, cpuRate, shotDir: process.env.REFINE_LIST_SHOT_DIR || null, label: process.env.REFINE_LIST_SHOT_LABEL || ''});
    for (const r of results) console.log(`REFINE_LIST ${r.engine} ${r.viewport} navTop=${r.open.navTop} visibleBottom=${r.open.visibleBottom} gap=${r.open.gap} rows=${r.open.rowsClientHeight}/${r.open.rowsScrollHeight} endGap=${r.end.gap}`);
  });
