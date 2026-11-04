import assert from 'node:assert/strict';
import {withFolderLobby, openFolders} from './lobby-folder-check.mjs';

// A real video frame, not a replacement for the foreground decision or the DOM.
export async function paintLobbyFrame(page, colour, selector = '.lobby-stage video:not(.lobby-film-reaction)') {
  await page.evaluate(async ({colour, selector}) => {
    const video = document.querySelector(selector);
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 128;
    const context = canvas.getContext('2d'); context.fillStyle = colour; context.fillRect(0, 0, 128, 128);
    const stream = canvas.captureStream(0), track = stream.getVideoTracks()[0];
    const ready = new Promise(resolve => video.addEventListener('loadeddata', resolve, {once: true}));
    video.contrastFrame?.stream.getTracks().forEach(track => track.stop());
    video.srcObject = stream; track.requestFrame(); await video.play(); await ready;
    video.pause(); video.dispatchEvent(new Event('seeked'));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    // Keep the source alive until the page closes.
    video.contrastFrame = {canvas, stream};
  }, {colour, selector});
}

export async function checkListContrast(options = {}) {
  await withFolderLobby(async page => {
    const list = page.locator('.lobby-list'), item = list.locator('.lobby-item:not([aria-current])').first();
    let before, labels;
    for (const [background, colour] of [['#000000', 'rgb(255, 255, 255)'], ['#ffffff', 'rgb(28, 42, 58)'], ['#707070', 'rgb(255, 255, 255)']]) {
      if (await list.isVisible()) await page.locator('.lobby-show').click();
      await paintLobbyFrame(page, background);
      await openFolders(page);
      before ??= await list.boundingBox(); labels ??= await list.allTextContents();
      assert.equal(await item.evaluate(node => getComputedStyle(node).color), colour, 'foreground on ' + background);
      const glyphs = await list.locator('.lobby-item-label,.lobby-item-now,.lobby-item-more,.lobby-back-arrow,.lobby-back-name').evaluateAll(nodes => nodes.map(node => {
        const style = getComputedStyle(node);
        return {colour: style.color, shadows: [...style.textShadow.matchAll(/(rgba?\([^)]+\)) (-?[\d.]+)px (-?[\d.]+)px ([\d.]+)px/g)].map(m => [m[1], +m[2], +m[3], +m[4]])};
      }));
      for (const glyph of glyphs) {
        const halo = glyph.colour === 'rgb(255, 255, 255)' ? 'rgb(0, 0, 0)' : 'rgb(255, 255, 255)';
        assert.deepEqual(glyph.shadows, [[-1,-1],[0,-1],[1,-1],[-1,0],[1,0],[-1,1],[0,1],[1,1]].map(([x,y]) => [halo,x,y,0]), 'each descendant needs a continuous opposite opaque halo, not a soft glow');
      }
      assert.deepEqual(await list.boundingBox(), before, 'only ink/shadow changes, not list geometry');
      assert.deepEqual(await list.allTextContents(), labels, 'no text changes');
    }
    await page.locator('[data-group="guardians"]').click();
    assert.equal(await list.locator('.lobby-back').evaluate(node => getComputedStyle(node).color), 'rgb(255, 255, 255)', 'new rows and back navigation adapt too');
    await page.locator('[data-group="culture:east"]').click();
    assert.equal(await list.locator('.lobby-item').first().evaluate(node => getComputedStyle(node).color), 'rgb(255, 255, 255)', 'character rows adapt');
    await page.locator('[data-lobby-back]').click();
    await page.locator('.lobby-show').click();
    await paintLobbyFrame(page, '#ffffff');
    await openFolders(page);
    await page.locator('[data-group="guardians"]').click();
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.lobby-back')).color === 'rgb(28, 42, 58)');
    await page.setViewportSize({width: 412, height: 915});
    assert.equal(await list.locator('.lobby-back').evaluate(node => getComputedStyle(node).color), 'rgb(28, 42, 58)');
    await page.evaluate(() => {
      const video = document.createElement('video'); video.muted = true; video.playsInline = true;
      video.className = 'lobby-film-reaction is-on'; document.querySelector('.lobby-stage').append(video);
    });
    await paintLobbyFrame(page, '#000000', '.lobby-stage video.lobby-film-reaction.is-on');
    assert.equal(await list.locator('.lobby-back').evaluate(node => getComputedStyle(node).color), 'rgb(255, 255, 255)', 'sample the visible reaction, not the earlier white base video');
    await page.locator('.lobby-film-reaction.is-on').evaluate(node => node.classList.remove('is-on'));
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.lobby-back')).color === 'rgb(28, 42, 58)');
  }, options);
}
