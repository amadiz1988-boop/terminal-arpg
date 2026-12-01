// Public browser contract: full-viewport film, dimmed depth, foreground above the UI.
// Acceptance values: G8L-211 shock-frame-edge PLAN (390x844, safe top 59 / bottom 34).
import assert from 'node:assert/strict';
import {withDraconia} from './draconia-check.mjs';

/** @param {import('playwright').Page} page @param {number} time */
async function park(page, time) {
  await page.evaluate(async time => {
    const video = document.querySelector('.lobby-stage video');
    video.pause();
    const seek = new Promise(resolve => video.addEventListener('seeked', resolve, {once: true}));
    const frame = new Promise(resolve => {
      const accept = (_now, meta) => Math.abs(meta.mediaTime - time) < 1 / 30 ? resolve() : video.requestVideoFrameCallback(accept);
      video.requestVideoFrameCallback(accept);
    });
    video.currentTime = time;
    await seek; await frame;
  }, time);
}

/** @param {import('playwright').Page} page */
const look = page => page.evaluate(() => {
  const video = document.querySelector('.lobby-stage video'), front = document.querySelector('body > .lobby-cutout');
  const style = getComputedStyle(video), box = video.getBoundingClientRect();
  return {box: {left: box.left, top: box.top, right: box.right, bottom: box.bottom}, width: innerWidth, height: innerHeight,
    scale: style.scale, filter: style.filter, k: video.style.getPropertyValue('--breakout-k'),
    token: getComputedStyle(document.documentElement).getPropertyValue('--breakout-recede-scale').trim(),
    front: front && {visible: !front.hidden && getComputedStyle(front).display !== 'none', z: +getComputedStyle(front).zIndex,
      mask: getComputedStyle(front).maskImage, composite: getComputedStyle(front).maskComposite,
      feather: getComputedStyle(front).getPropertyValue('--breakout-cutout-feather').trim()}};
});

/** The CSS string is the real stylesheet, loaded by Node's CSS-to-ESM hook; only mutants alter it in memory.
 * @param {string} css
 */
export async function checkFrameEdge(css) {
  await withDraconia(async page => {
    await page.setViewportSize({width: 390, height: 844});
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', {insets: {top: 59, bottom: 34, left: 0, right: 0}});
    // Replace, rather than append to, the actual stylesheet so a deleted declaration cannot fall through to its original.
    await page.locator('link[href*="/lobby-stage.css"]').evaluate((link, css) => {
      const style = document.createElement('style'); style.textContent = css; link.replaceWith(style);
    }, css);
    await page.locator('body > .lobby-cutout').evaluate(image => image.decode());
    for (const [phase, time] of [['idle', 2], ['windup', 5.1], ['enter', 5.24], ['hit', 6], ['leave', 7.2], ['returned', 7.6]]) {
      await park(page, time);
      const state = await look(page), {box} = state;
      console.log('FRAME_EDGE_STATE', phase, JSON.stringify(state));
      assert.equal(state.width, 390); assert.equal(state.height, 844);
      assert.ok(box.left <= 0.01 && box.top <= 0.01 && box.right >= 389.99 && box.bottom >= 843.99,
        `FRAME_COVERS_VIEWPORT ${phase}: ${JSON.stringify(box)}`);
      if (phase === 'hit') {
        assert.equal(state.k, '1.000', 'HIT_USES_FULL_DEPTH');
        assert.equal(state.token, '1', 'DEFAULT_RECEDE_SCALE_IS_ONE');
        // CSS `none` and numeric 1 are the same identity scale; the custom-token assertion below distinguishes missing application.
        assert.equal(state.scale === 'none' ? 1 : +state.scale, 1, 'DEFAULT_COMPUTED_SCALE_IS_ONE');
        assert.equal(state.filter, 'brightness(0.8)', 'HIT_PRESERVES_DIMMING');
        assert.ok(state.front?.visible && state.front.z >= 40, 'CUTOUT_REMAINS_ABOVE_UI');
        assert.equal(state.front.mask.match(/linear-gradient\(/g)?.length, 4, 'CUTOUT_FOUR_EDGE_MASK');
        for (const direction of ['right', 'left', 'bottom', 'top']) {
          // CSSOM omits `to bottom`, the default gradient direction.
          assert.ok(state.front.mask.includes(`to ${direction},`) || (direction === 'bottom' && state.front.mask.includes('linear-gradient(rgba(')), `CUTOUT_MASK_DIRECTION_${direction}`);
        }
        assert.ok(state.front.composite.split(',').every(value => value.trim() === 'intersect'), 'CUTOUT_MASK_INTERSECTION');
        assert.ok(/^\d+(?:\.\d+)?%$/.test(state.front.feather) && parseFloat(state.front.feather) > 0, 'CUTOUT_FEATHER_POSITIVE');
      } else if (phase === 'enter' || phase === 'leave') {
        assert.ok(+state.k > 0 && +state.k < 1, 'PARTIAL_DEPTH_FROM_REAL_FILM_CLOCK');
      } else {
        assert.equal(state.k, '', 'NO_DEPTH_OUTSIDE_CUTOUT_WINDOW');
        assert.equal(state.filter, 'none', 'NO_DIMMING_OUTSIDE_CUTOUT_WINDOW');
        assert.equal(state.front?.visible, false, 'CUTOUT_HIDDEN_OUTSIDE_HIT_WINDOW');
      }
    }
    // Public CSS customization proves the scale declaration still consumes its token.
    await page.evaluate(() => document.documentElement.style.setProperty('--breakout-recede-scale', '1.02'));
    await park(page, 6);
    const custom = await look(page);
    console.log('FRAME_EDGE_STATE custom-token', JSON.stringify(custom));
    assert.equal(+custom.scale, 1.02, 'CUSTOM_RECEDE_SCALE_APPLIED');
    assert.ok(custom.box.left <= 0 && custom.box.top <= 0 && custom.box.right >= 390 && custom.box.bottom >= 844, 'CUSTOM_SCALE_COVERS_VIEWPORT');
    assert.equal(custom.filter, 'brightness(0.8)', 'CUSTOM_SCALE_PRESERVES_DIMMING');
    assert.ok(custom.front?.visible && custom.front.z >= 40, 'CUSTOM_SCALE_PRESERVES_FOREGROUND');
  }, {saved: JSON.stringify({mode: 'npc', sin: 'draconia:v3'})});
}
