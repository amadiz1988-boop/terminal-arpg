import {describe, it, expect} from 'vitest';
import {visualSession, viewports, geometry} from '../../scripts/lib/qa-g6b-visual-fixture.mjs';

describe.each(viewports)('G6b presentation $width×$height', viewport => {
  it('Q17 keeps the hunt containers stationary through admission and Native confirmation', async () => {
    const session = await visualSession(viewport);
    try {
      const {page} = session;
      const initial = await geometry(page);
      for (const action of ['start', 'stop']) {
        const response = page.waitForResponse(r => r.url().endsWith('/api/automation'));
        await page.locator('#' + action).click();
        await response;
        const pending = await geometry(page);
        expect(pending.start.disabled).toBe(true);
        expect(pending.containers).toEqual(initial.containers);
        session.confirm();
        await page.waitForFunction(a => !document.querySelector(a === 'start' ? '#stop' : '#start').disabled, action);
        const settled = await geometry(page);
        expect(settled.containers).toEqual(initial.containers);
        expect(settled.start.disabled).toBe(action === 'start');
        if (action === 'start') expect(Number(settled.start.opacity)).toBe(0.5);
      }
      expect(session.posts.map(p => p.action)).toEqual(['start', 'stop']);
      expect(session.errors).toEqual([]);
    } finally { await session.close(); }
  }, 90_000);
});
