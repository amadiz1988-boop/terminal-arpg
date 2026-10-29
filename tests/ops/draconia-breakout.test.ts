// Acceptance: makeup r2 requires both Draconia cutouts, the shared shock clock and <=0.5px alignment.
import assert from 'node:assert/strict';
import {it} from 'vitest';
import {withDraconia} from '../../scripts/lib/draconia-check.mjs';
import type {Page} from 'playwright';

async function checkBreakout(page: Page, version: string) {
  const front = page.locator('body > .lobby-cutout');
  assert.equal(await front.count(), 1, 'the shared player must mount the Draconia cutout');
  assert.equal(await front.getAttribute('src'), `/api/auction/assets/npcs/makeup-breakout-r2/draconia-${version}-shock-cutout-v3.png`);
  await front.evaluate((image: HTMLImageElement) => image.decode());
  await page.evaluate(async () => {
    const video = document.querySelector<HTMLVideoElement>('.lobby-stage video')!;
    video.pause();
    const seek = new Promise(resolve => video.addEventListener('seeked', resolve, {once: true}));
    const frame = new Promise<void>(resolve => {
      const accept = (_now: number, meta: VideoFrameCallbackMetadata) => Math.abs(meta.mediaTime - 6) < 1 / 30 ? resolve() : video.requestVideoFrameCallback(accept);
      video.requestVideoFrameCallback(accept);
    });
    video.currentTime = 6; await seek; await frame;
  });
  assert.equal(await front.isVisible(), true, 'cutout visible at 6.0s');
  const geometry = await page.evaluate(() => {
    const video = document.querySelector<HTMLVideoElement>('.lobby-stage video')!, front = document.querySelector<HTMLImageElement>('.lobby-cutout')!;
    const receded = video.classList.contains('lobby-film-recede');
    video.classList.remove('lobby-film-recede');
    const box = video.getBoundingClientRect(), [px, py] = video.style.objectPosition.split(' ').map(parseFloat);
    const k = Math.max(box.width / video.videoWidth, box.height / video.videoHeight);
    const width = k * video.videoWidth, height = k * video.videoHeight;
    const error = Math.max(Math.abs(parseFloat(front.style.left) - (box.x + (box.width - width) * px / 100)), Math.abs(parseFloat(front.style.top) - (box.y + (box.height - height) * py / 100)), Math.abs(parseFloat(front.style.width) - width), Math.abs(parseFloat(front.style.height) - height));
    if (receded) video.classList.add('lobby-film-recede');
    return {receded, error, parent: front.parentElement === document.body, z: +getComputedStyle(front).zIndex};
  });
  assert.ok(geometry.receded && geometry.parent && geometry.z >= 40, 'depth separation and foreground use the shared stage');
  assert.ok(geometry.error <= 0.5, `cutout alignment ${geometry.error}px exceeds 0.5px`);
  await page.locator('#game .tabs [data-tab="hunt"]').evaluate((button: HTMLButtonElement) => button.click());
  await page.locator('#hunt.active').waitFor();
  assert.equal(await front.count(), 0, 'leaving lobby disposes the cutout');
}

it.each(['v2', 'v3'])('Draconia %s uses the shared breakout at t=6.0', async version => {
  await withDraconia(page => checkBreakout(page, version), {saved: JSON.stringify({mode: 'npc', sin: 'draconia:' + version})});
}, 60000);

it.each([
  ['missing v3 cutout', '/lobby-showcase-layout.json', (text: string) => { const layout = JSON.parse(text); delete layout.npcs['draconia:v3'].shockCutout; return JSON.stringify(layout); }],
  ['shifted cutout', '/film-stage.mjs', (text: string) => text.replace('left: box.left +', 'left: 8 + box.left +')],
] as const)('kills mutation: %s', async (_name, target, mutate) => {
  let applied = 0;
  await assert.rejects(withDraconia(page => checkBreakout(page, 'v3'), {transform: (pathname, text) => {
    if (pathname !== target) return text;
    const changed = mutate(text); assert.notEqual(changed, text, 'mutation must change the served response'); applied++; return changed;
  }}), error => error instanceof Error && error.name === 'AssertionError');
  assert.ok(applied > 0, 'mutant was served');
}, 60000);
