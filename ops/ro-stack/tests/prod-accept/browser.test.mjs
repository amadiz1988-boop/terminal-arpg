import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { executeStep } from './prod-accept.mjs';
import { loadScenario } from './scenario.mjs';

test('offline browser: assertions work with production CSP and fail on false evidence', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.route('https://prod-accept.invalid/**', route => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8',
      headers: { 'Content-Security-Policy': "script-src 'self'" },
      body: '<html data-ui-theme="heroine-eris"><body><b id="number">7</b><button role="radio" aria-checked="true">艾莉絲</button></body></html>' }));
    await page.goto('https://prod-accept.invalid/');
    const context = { identity: { characterId: 123 }, row: {} };
    await executeStep(page, { action: 'eval_assert', expression: "document.documentElement.dataset.uiTheme === 'heroine-eris' && identity.characterId === 123" }, context);
    await executeStep(page, { action: 'assert_text', target: { selector: 'button:visible' }, expected: '艾莉絲' }, context);
    await executeStep(page, { action: 'assert_attr', target: { text: '艾莉絲' }, attr: 'aria-checked', expected: 'true' }, context);
    await executeStep(page, { action: 'assert_number', target: { selector: '#number' }, expected: 6, compare: 'gte' }, context);
    assert.equal(context.row.actual, 7);
    await assert.rejects(executeStep(page, { action: 'eval_assert', expression: 'false', timeout: 80 }, context));
    await assert.rejects(executeStep(page, { action: 'assert_attr', target: { text: '艾莉絲' }, attr: 'aria-checked', expected: 'false', timeout: 80 }, context));
  } finally { await browser.close(); }
});

test('g178 sound assertion requires audible playing from both detached Audio elements without errors', async () => {
  const desktop = loadScenario(fileURLToPath(new URL('./scenarios/g178-draw-desktop.json', import.meta.url)));
  const phone = loadScenario(fileURLToPath(new URL('./scenarios/g178-draw-phone.json', import.meta.url)));
  assert.deepEqual(desktop.steps, phone.steps);
  const observe = desktop.steps.find(s => s.id === 'sound-observe');
  const played = { ...desktop.steps.find(s => s.id === 'sound-played'), timeout: 80 };
  assert.ok(desktop.steps.indexOf(observe) < desktop.steps.findIndex(s => s.id === 'draw-once'));
  assert.ok(desktop.steps.findIndex(s => s.id === 'result-shown') < desktop.steps.findIndex(s => s.id === 'sound-played'));
  // A short generated PCM tone exercises real browser media events without private assets.
  const wav = Buffer.alloc(44 + 1600);
  wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(1600, 40);
  for (let i = 0; i < 800; i++) wav.writeInt16LE(Math.round(1000 * Math.sin(2 * Math.PI * 440 * i / 8000)), 44 + 2 * i);
  const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
  try {
    const page = await browser.newPage();
    await page.route('**/*', route => route.fulfill(route.request().url().endsWith('/')
      ? { contentType: 'text/html', headers: { 'Content-Security-Policy': "script-src 'self'" }, body: '<html><body></body></html>' }
      : { contentType: 'audio/wav', body: wav }));
    await page.goto('https://prod-accept.invalid/');
    const context = { identity: {}, row: {} };
    await executeStep(page, observe, context);
    await executeStep(page, observe, context); // Polling the installer must be idempotent.
    await page.evaluate(async () => {
      window.sounds = ['EFF32-high-kept-650Hz.wav', 'EFF33.MP3'].map(src => new Audio('/' + src));
      for (const sound of window.sounds) { sound.volume = 0; await sound.play(); sound.pause(); sound.currentTime = 0; }
    });
    assert.equal(await page.evaluate(() => performance.getEntriesByType('resource').filter(e => /EFF3[23]/i.test(e.name)).length), 2);
    await assert.rejects(executeStep(page, played, context), /EVAL_ASSERT_FALSE/);
    await page.evaluate(() => { for (const sound of window.sounds) { sound.volume = 0.65; sound.dispatchEvent(new Event('play')); } });
    await assert.rejects(executeStep(page, played, context), /EVAL_ASSERT_FALSE/);
    await page.evaluate(async () => { await window.sounds[0].play(); });
    await assert.rejects(executeStep(page, played, context), /EVAL_ASSERT_FALSE/);
    await page.evaluate(async () => { await window.sounds[1].play(); });
    await executeStep(page, played, context);
    await page.evaluate(() => window.sounds[1].dispatchEvent(new Event('error')));
    await assert.rejects(executeStep(page, played, context), /EVAL_ASSERT_FALSE/);
    await page.evaluate(async () => {
      window.__g178SoundEvents.length = 0;
      for (const sound of window.sounds) { sound.pause(); sound.currentTime = 0; sound.muted = true; await sound.play(); }
    });
    await assert.rejects(executeStep(page, played, context), /EVAL_ASSERT_FALSE/);
  } finally { await browser.close(); }
});
