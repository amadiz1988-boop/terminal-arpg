import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, devices } from 'playwright';
import { loadNpcFixedVoice } from '../ops/ro-stack/npc-fixed-voice.mjs';

const stage = process.argv[2];
if (!stage) throw new Error('Pass the NPC voice fixture staging directory');
const manifest = JSON.parse(await readFile(join(stage, '.local/ro-stack/npc-chat/fixed-voice.json'), 'utf8'));
const lookup = await loadNpcFixedVoice(join(stage, '.local/ro-stack/npc-chat'));
const fixtureIndex = Number(process.argv[3] ?? 0);
const clip = manifest.clips[fixtureIndex];
assert.ok(clip);
const fixed = lookup(clip.npc_id, clip.text);
const url = fixed.audioUrl;
assert.equal(fixed.audioUrl, '/ro/audio/npc-fixed/' + clip.sha256 + '.ogg');
assert.equal(lookup('different-npc', clip.text), undefined);
assert.equal(lookup(clip.npc_id, '……？'), undefined);

const missing = '/ro/audio/npc-fixed/' + '0'.repeat(64) + '.ogg';
const app = './odin-npc-chat.mjs';
const html = `<!doctype html><meta charset=utf-8><link rel=stylesheet href=/game-glass.css><link rel=stylesheet href=/hero-card.css><button id=start>開始聊天</button><div class=odin-explore></div>
<script type=module>
import { openNpcChat } from '${app}';
let id;
const npc = { id: ${JSON.stringify(clip.npc_id)}, name: '居民' };
window.reply = (text, audioUrl, wait, end, help, captionStarts) => window.dispatchEvent(new CustomEvent('native:social', {
  detail: { npcChat: { commandId: id, text, left: 8, audioUrl, wait, end, help, captionStarts } },
}));
window.media = [];
window.samples = [];
new MutationObserver(() => {
  const lines = document.querySelectorAll('.odin-chat-log p.npc:not(.odin-chat-dots)');
  for (const line of lines) if (!line.dataset.seen) {
    line.dataset.seen = '1';
    samples.push({ text: line.textContent, at: performance.now(), started: media.includes('clip-playing') });
  }
}).observe(document.body, { subtree: true, childList: true });
for (const type of ['playing', 'error']) window.addEventListener(type, e => {
  if (e.target instanceof HTMLAudioElement) media.push(type);
}, true);
const AudioElement = window.Audio;
window.Audio = function() {
  const audio = window.clipAudio = new AudioElement();
  if (window.noOpus) audio.canPlayType = () => '';
  audio.addEventListener('playing', () => { media.push('clip-playing'); window.playAt = performance.now(); });
  audio.addEventListener('error', () => media.push('clip-error'));
  return audio;
};
document.querySelector('#start').onclick = () => window.chat = openNpcChat({
  npc, fixedVoice: true, card: location.search ? { face() {}, expand(box) {
    const hero = document.createElement('div');
    hero.className = 'hero-card';
    hero.style.width = '390px';
    const banner = document.createElement('div');
    banner.className = 'hc-chat';
    banner.append(box);
    hero.append(banner);
    document.querySelector('.odin-explore').append(hero);
  } } : null, post: async ({ commandId }) => { id = commandId; }, act() {}, stay() {},
});
</script>`;
const files = new Set(['game-glass.css', 'hero-card.css', 'odin-npc-chat.mjs', 'odin-npc-sys-lines.mjs', 'voice-recording.mjs', 'npc-caption-timing.mjs', 'npc-clips.mjs', 'audio-prefs.mjs']);
const server = createServer(async (req, res) => {
  try {
    if (req.url === '/' || req.url === '/?card') { res.writeHead(200, {'content-type':'text/html; charset=utf-8'}); res.end(html); }
    else if (files.has(req.url.slice(1))) {
      const bytes = await readFile(new URL('../ops/ro-stack/dashboard' + req.url, import.meta.url));
      res.writeHead(200, {'content-type': req.url.endsWith('.css') ? 'text/css' : 'text/javascript'}); res.end(bytes);
    } else if (req.url === url) {
      const bytes = await readFile(join(stage, 'public', url));
      const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
      const start = range ? Number(range[1]) : 0;
      const end = range?.[2] ? Math.min(Number(range[2]),bytes.length - 1) : bytes.length - 1;
      const headers = {'content-type':'audio/ogg','accept-ranges':'bytes'};
      if (start > end) { res.writeHead(416, {...headers,'content-range':`bytes */${bytes.length}`}); res.end(); return; }
      if (range) headers['content-range'] = `bytes ${start}-${end}/${bytes.length}`;
      res.writeHead(range ? 206 : 200, {...headers,'content-length': end-start+1});
      res.end(req.method === 'HEAD' ? undefined : bytes.subarray(start,end+1));
    } else { res.writeHead(404); res.end(); }
  } catch { res.writeHead(500); res.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  for (const profile of [devices['Desktop Edge'], devices['Pixel 7']]) {
    const page = await browser.newPage(profile);
    const errors = [];
    const requests = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', r => { if (r.url().includes('/npc-fixed/')) { requests.push(r.url()); if (r.headers().range) errors.push('Range ' + r.url()); } });
    await page.goto('http://127.0.0.1:' + server.address().port);
    assert.deepEqual(requests, [], 'page load must not request NPC clips');
    await page.click('#start');
    assert.deepEqual(requests, [], 'opening chat must wait for the specific reply');
    const subtitle = page.locator('.odin-chat-log p.npc').last();
    const say = async (text, media) => {
      const previous = await page.evaluate(() => window.samples.length);
      await page.evaluate(([t,u]) => window.reply(t,u), [text,media]);
      await page.waitForFunction(([count,expected]) => samples.length > count && samples.at(-1).text === expected,
        [previous,text]);
      assert.equal(await subtitle.textContent(), text);
    };
    const another = async () => { await page.fill('.odin-chat input', '你好'); await page.click('.odin-chat form button:last-child'); };
    await page.evaluate(([text,url]) => { window.replyAt = performance.now(); window.reply(text,url,1500); }, [clip.text,url]);
    await page.waitForFunction(() => window.samples.length > 0);
    assert.ok(requests.length > 0, 'the spoken reply must request its clip');
    assert.deepEqual([...new Set(requests.map(request => new URL(request).pathname))], [url]);
    const timing = await page.evaluate(() => ({ elapsed: playAt - replyAt, sync: samples[0].at - playAt, started: samples[0].started }));
    assert.equal(await subtitle.textContent(), clip.text);
    assert.ok(timing.started && timing.sync >= 0 && timing.sync < 100 && timing.elapsed < 900, JSON.stringify(timing));
    const visibleCount = () => subtitle.locator('span').evaluateAll(spans =>
      spans.filter(span => getComputedStyle(span).opacity === '1').length);
    const totalChars = [...clip.text].length;
    assert.ok(totalChars > 2);
    await page.waitForFunction(() => Number.isFinite(clipAudio.duration) && clipAudio.duration > 0, undefined, { timeout:10000 });
    await page.waitForFunction(() => clipAudio.currentTime >= clipAudio.duration * 0.25, undefined, { polling: 10 });
    const quarter = await visibleCount();
    assert.ok(quarter > 0 && quarter < totalChars, JSON.stringify({ phase:'quarter', quarter, totalChars }));
    await page.waitForFunction(() => clipAudio.currentTime >= clipAudio.duration * 0.75, undefined, { polling: 10 });
    const later = await visibleCount();
    assert.ok(later > quarter && later < totalChars, JSON.stringify({ phase:'later', later, quarter, totalChars }));
    await page.waitForFunction(() => clipAudio.ended);
    assert.equal(await visibleCount(), totalChars);
    await another();
    if (fixed.captionStarts) {
      await page.evaluate(([text, url, starts]) => window.reply(text, url, 0, false, undefined, starts),
        [clip.text, url, fixed.captionStarts]);
      await page.waitForFunction(() => samples.length >= 2);
      const bounds = await page.evaluate(async starts => {
        const points = [];
        const spans = [...document.querySelectorAll('.odin-chat-log p.npc')].at(-1).children;
        const text = [...spans].map(span => span.textContent);
        return new Promise(resolve => {
          const sample = () => {
            const visible = [...spans].filter(span => span.style.opacity === '1').length;
            for (let i = points.length; i < visible; i++) points.push(clipAudio.currentTime);
            if (clipAudio.ended) {
              resolve(points.flatMap((at, i) => /[，、。！？；]/u.test(text[i]) ? [Math.round(1000 * (at - starts[i]))] : []));
            } else requestAnimationFrame(sample);
          };
          sample();
        });
      }, fixed.captionStarts);
      assert.ok(bounds.length && bounds.every(ms => Math.abs(ms) <= 200), JSON.stringify(bounds));
      console.log('Caption punctuation browser delta ms:', bounds);
    } else {
      await say(clip.text, url);
      await subtitle.click();
      assert.equal(await visibleCount(), totalChars);
    }
    await another();
    assert.ok(await page.evaluate(() => clipAudio.paused));
    const voiceRequests = requests.length;
    await say('……？',url);
    assert.equal(requests.length,voiceRequests);
    assert.ok(await page.evaluate(() => clipAudio.paused));
    await another();
    await say('測試缺檔仍有字幕',missing);
    assert.ok(requests.some(request => request.endsWith(missing)));
    await another();
    await say('這句維持純字幕');
    await another();
    await page.evaluate(url => window.reply('求助測試', url, 1500, false, '求助資訊'), url);
    assert.equal(await page.locator('.odin-chat-log p.help').textContent(), '求助資訊');
    assert.equal(requests.length, voiceRequests + 1);
    await another();
    await page.evaluate(() => localStorage.setItem('ro-audio', JSON.stringify({ muted: true })));
    await say(clip.text,url);
    assert.deepEqual(errors, []);
    assert.equal(requests.length,voiceRequests + 1);
    await page.evaluate(() => localStorage.removeItem('ro-audio'));
    await another();
    await page.evaluate(([text,url]) => window.reply(text,url), [clip.text,url]);
    await page.waitForFunction(() => !clipAudio.paused && clipAudio.currentTime > 0);
    await page.evaluate(() => clipAudio.pause());
    await page.waitForFunction(() => {
      const spans = document.querySelectorAll('.odin-chat-log p.npc:last-child span');
      return spans.length > 0 && [...spans].every(span => span.style.opacity === '1');
    });
    await another();
    const longFarewell = fixed.captionStarts?.at(-1) > 4;
    await page.evaluate(([text,url,starts,unknownDuration]) => {
      if (unknownDuration) Object.defineProperty(clipAudio, 'duration', { get: () => NaN });
      window.reply(text,url,0,true,undefined,starts);
    }, [clip.text,url,fixed.captionStarts,longFarewell]);
    await page.waitForFunction(() => chat.state().over && !clipAudio.paused);
    if (longFarewell) {
      await page.waitForFunction(() => clipAudio.currentTime > 3);
      assert.ok(await page.evaluate(() => chat.state().open && !clipAudio.ended));
      await page.waitForFunction(() => clipAudio.ended);
      assert.ok(await page.evaluate(() => chat.state().open));
      await page.waitForFunction(() => !chat.state().open);
    } else {
      await page.evaluate(() => chat.close());
    }
    assert.ok(await page.evaluate(() => !chat.state().open && clipAudio.paused));
    assert.equal(requests.filter(request => request.endsWith(url)).length, 1, 'the same clip is downloaded once');
    console.log('PASS', profile.viewport, timing, 'Opus decoded, punctuation skipped, missing clip continued');
    await page.close();
    const card = await browser.newPage({ ...profile, viewport: { width: 390, height: 844 } });
    await card.goto('http://127.0.0.1:' + server.address().port + '/?card');
    await card.click('#start');
    await card.evaluate(() => {
      window.noOpus = true;
      window.reply('裝置沒有音訊時仍保留停頓', '/ro/audio/npc-fixed/' + '0'.repeat(64) + '.ogg', 500);
      if (window.chat.state().waiting !== 'open') throw new Error('Opus fallback skipped the pause');
    });
    await card.locator('.odin-chat-log .npc:not(.odin-chat-dots)').waitFor();
    await card.fill('.odin-chat input', '我想問一個問題');
    await card.click('.odin-chat form button:last-child');
    const visible = await card.evaluate(() => {
      const home = document.querySelector('.odin-explore');
      home.dataset.kb = '1';
      home.style.setProperty('--kb', '330px');
      window.reply('這一句會換行，原先會把上方求助資訊捲出去。請先找信得過的人陪你坐一會兒。', undefined, 1500, false,
        '在台灣可以打 1925 安心專線，24 小時都有人接；不在台灣，請打當地的求助專線。');
      const log = document.querySelector('.odin-chat-log');
      const help = log.querySelector('.help');
      const frame = log.getBoundingClientRect();
      const row = help.getBoundingClientRect();
      return help === log.lastElementChild && row.top >= frame.top - 1 && row.bottom <= frame.bottom + 1;
    });
    assert.ok(visible, 'help must be fully visible in the NPC banner immediately');
    await card.close();
  }
} finally {
  await browser.close();
  server.close();
}
