import {describe, it, expect} from 'vitest';
import {visualSession, viewports} from '../../scripts/lib/qa-g6b-visual-fixture.mjs';

// Hold only the minimap painter, not layout/ResizeObserver, Playwright's frame
// checks or the real entry/network path. This is scheduler fault injection only.
const holdAnimations = `
  const scheduleFrame = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = callback => callback.name === 'paintMinimap' ? 0 : scheduleFrame(callback);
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

describe.each(viewports)('minimap ready $width×$height', viewport => {
  it('has its final square fallback dimensions at first-playable, before any animation callback', async () => {
    const session = await visualSession(viewport, {
      transformAsset: (path: string, source: string) => path === '/app.js' ? holdAnimations + source : source,
    });
    try {
      const samples = await session.page.evaluate('window.__minimapReadySamples');
      const first = samples.find((sample: {ready: string}) => sample.ready === 'first-playable');
      expect(first).toBeDefined();
      console.log('MINIMAP_FIRST_PLAYABLE', JSON.stringify({viewport, first}));
      // The fixture has no map field/original image: the fallback must be square,
      // with a matching backing store and displayed height before readiness.
      expect(first.height).toBe(first.width);
      expect(first.displayHeight).toBe(first.height);
      expect(session.errors).toEqual([]);
    } finally { await session.close(); }
  }, 90_000);
});
