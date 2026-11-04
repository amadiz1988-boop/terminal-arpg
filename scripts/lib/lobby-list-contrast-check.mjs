import assert from 'node:assert/strict';
import {withFolderLobby, openFolders} from './lobby-folder-check.mjs';

// A real video frame, not a replacement for the foreground decision or the DOM.
export async function paintLobbyFrame(page, colour) {
  await page.evaluate(async colour => {
    const video = document.querySelector('.lobby-stage video');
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
  }, colour);
}

export async function checkListContrast(options = {}) {
  await withFolderLobby(async page => {
    await openFolders(page);
    const list = page.locator('.lobby-list'), item = list.locator('.lobby-item:not([aria-current])').first();
    const before = await list.boundingBox(), labels = await list.allTextContents();
    for (const [background, colour] of [['#000000', 'rgb(255, 255, 255)'], ['#ffffff', 'rgb(28, 42, 58)'], ['#707070', 'rgb(255, 255, 255)']]) {
      await paintLobbyFrame(page, background);
      assert.equal(await item.evaluate(node => getComputedStyle(node).color), colour, 'foreground on ' + background);
      assert.notEqual(await item.evaluate(node => getComputedStyle(node).textShadow), 'none', 'opaque opposite halo protects local photographic variation');
      assert.deepEqual(await list.boundingBox(), before, 'only ink/shadow changes, not list geometry');
      assert.deepEqual(await list.allTextContents(), labels, 'no text changes');
    }
    await page.locator('[data-group="guardians"]').click();
    assert.equal(await list.locator('.lobby-back').evaluate(node => getComputedStyle(node).color), 'rgb(255, 255, 255)', 'new rows and back navigation adapt too');
    await page.locator('[data-group="culture:east"]').click();
    assert.equal(await list.locator('.lobby-item').first().evaluate(node => getComputedStyle(node).color), 'rgb(255, 255, 255)', 'character rows adapt');
    await page.locator('[data-lobby-back]').click();
    await paintLobbyFrame(page, '#ffffff');
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.lobby-back')).color === 'rgb(28, 42, 58)');
    await page.setViewportSize({width: 412, height: 915});
    assert.equal(await list.locator('.lobby-back').evaluate(node => getComputedStyle(node).color), 'rgb(28, 42, 58)');
  }, options);
}
