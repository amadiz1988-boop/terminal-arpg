import {describe, it, expect} from 'vitest';
import {visualSession, viewports} from '../../scripts/lib/qa-g6b-visual-fixture.mjs';

// MutationObserver runs at the visibility task's microtask checkpoint, before
// the browser can paint. No delay or interception of the renderer is needed.
//
// G8L-211 P1-C: login lands in the lobby, where the hunt page is hidden. Before
// login the prelude switches to hunt through the product's own tab button, so
// entry makes the hunt page visible exactly as these measurements assume.
const recordReadiness = `
  document.addEventListener('DOMContentLoaded', () =>
    document.querySelector('#game .tabs > button[data-tab="hunt"]').click());
  window.__minimapReadySamples = [];
  new MutationObserver(records => {
    for (const record of records) {
      if (record.target.id !== 'game' || record.attributeName !== 'data-hydration-state') continue;
      const canvas = document.querySelector('#minimap');
      window.__minimapReadySamples.push({
        ready: record.target.dataset.hydrationState,
        width: canvas.width, height: canvas.height,
        displayHeight: canvas.getBoundingClientRect().height,
        inlineHeight: canvas.style.height,
      });
    }
  }).observe(document.documentElement, {subtree: true, attributes: true, attributeFilter: ['data-hydration-state']});
`;

// Mutations exist only in the served response, never in product files on disk.
function transformAsset(path: string, source: string) {
  if (path !== '/app.js') return source;
  const mutant = process.env.MINIMAP_READY_MUTANT;
  if (mutant === 'defer-to-paint') {
    source = source.replaceAll("    syncMinimapCanvas($('#minimap'));\n", '');
  } else if (mutant === 'no-resize-callback') {
    source = source.replace("new ResizeObserver(() => {\n  cancelAnimationFrame(minimapFrame);\n  minimapFrame = requestAnimationFrame((now) => {\n    minimapLastPaint = 0;\n    if (!minimapLive) syncMinimapCanvas($('#minimap'));\n    paintMinimap(now);\n  });",
      'new ResizeObserver(() => {');
  } else if (mutant) throw new Error(`Unknown minimap mutant: ${mutant}`);
  return recordReadiness + source;
}

const sessionOptions = {anonymous: false, transformAsset};

describe.each(viewports)('minimap ready $width×$height', viewport => {
  it('has square fallback dimensions when made visible after switching to hunt, before first paint, and at first-playable', async () => {
    const session = await visualSession(viewport, sessionOptions);
    try {
      const samples = await session.page.evaluate('window.__minimapReadySamples');
      // Bootstrap is recorded in the same task that makes the game visible;
      // first-playable follows the real asynchronous entry response.
      for (const ready of ['bootstrap', 'first-playable']) {
        const first = samples.find((sample: {ready: string}) => sample.ready === ready);
        expect(first).toBeDefined();
        console.log('MINIMAP_READY', JSON.stringify({viewport, first}));
        // This fixture has no field/original image: fallback is square, with
        // a matching backing store and displayed height before readiness.
        expect(first.height).toBe(first.width);
        expect(first.displayHeight).toBe(first.height);
      }
      expect(session.errors).toEqual([]);
    } finally { await session.close(); }
  }, 90_000);

  it('sizes a container resize during entry before any live state arrives, after switching to hunt', async () => {
    const options = {anonymous: false, transformAsset(path: string, source: string) {
      const asset = transformAsset(path, source);
      if (path !== '/app.js') return asset;
      // Yield at the real visibility boundary, before entry HTTP or SSE starts.
      return asset.replace("  show($('#game'));\n", `  show($('#game'));
  await new Promise(resolve => {
    const wrap = $('#minimap').closest('.minimap-wrap');
    const observer = new ResizeObserver(() => {
      observer.disconnect();
      requestAnimationFrame(() => {
        const canvas = $('#minimap');
        window.__entryResizeSample = {live: minimapLive, width: canvas.width,
          height: canvas.height, displayHeight: canvas.getBoundingClientRect().height};
        resolve();
      });
    });
    observer.observe(wrap);
    wrap.style.boxSizing = 'content-box';
    wrap.style.width = '300px';
  });
`);
    }};
    const session = await visualSession(viewport, options);
    try {
      const sample = await session.page.evaluate('window.__entryResizeSample');
      console.log('MINIMAP_ENTRY_RESIZE', JSON.stringify({viewport, sample}));
      expect(sample).toEqual({live: null, width: 300, height: 300, displayHeight: 300});
      expect(session.errors).toEqual([]);
    } finally { await session.close(); }
  }, 90_000);

  it('tracks container-only resizes without a window resize or push', async () => {
    const session = await visualSession(viewport, sessionOptions);
    try {
      for (const width of [300, 340]) {
        const size = await session.page.evaluate((width: number) => new Promise(resolve => {
          const wrap = document.querySelector<HTMLElement>('.minimap-wrap')!;
          const canvas = document.querySelector<HTMLCanvasElement>('#minimap')!;
          const observer = new ResizeObserver(() => {
            observer.disconnect();
            // Product's observer registered first: its resize frame precedes
            // this measurement frame, without a duration-based wait.
            requestAnimationFrame(() => resolve({width: canvas.width, height: canvas.height,
              displayWidth: canvas.getBoundingClientRect().width,
              displayHeight: canvas.getBoundingClientRect().height}));
          });
          observer.observe(wrap);
          wrap.style.boxSizing = 'content-box';
          wrap.style.width = `${width}px`;
        }), width);
        console.log('MINIMAP_CONTAINER_RESIZE', JSON.stringify({viewport, width, size}));
        expect(size).toEqual({width, height: width, displayWidth: width, displayHeight: width});
      }
      expect(session.errors).toEqual([]);
    } finally { await session.close(); }
  }, 90_000);
});
