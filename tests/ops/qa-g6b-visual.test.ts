import {describe, it, expect} from 'vitest';
import {visualSession, viewports, geometry} from '../../scripts/lib/qa-g6b-visual-fixture.mjs';

describe.each(viewports)('G6b presentation $width×$height', viewport => {
  it('Q17 keeps the hunt containers stationary through admission and Native confirmation', async () => {
    const session = await visualSession(viewport);
    try {
      const {page} = session;
      const initial = await geometry(page);
      await Promise.all([
        page.waitForResponse((response: {url(): string}) => response.url().endsWith('/api/automation')),
        page.locator('#start').click(),
      ]);
      const pending = await geometry(page);
      expect(pending.start.disabled).toBe(true);
      expect(pending.containers).toEqual(initial.containers);
      session.confirm();
      await page.waitForFunction(() =>
        document.querySelector('#automationNotice')?.textContent === '' &&
        document.querySelector<HTMLButtonElement>('#start')?.disabled === true);
      const settled = await geometry(page);
      expect(settled.containers).toEqual(initial.containers);
      expect(settled.start.disabled).toBe(true);
      expect(Number(settled.start.opacity)).toBe(0.5);
      expect(session.posts.map((post: {action: string}) => post.action)).toEqual(['start']);
      expect(session.errors).toEqual([]);
    } finally { await session.close(); }
  }, 90_000);
});
