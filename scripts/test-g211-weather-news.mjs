// G8L-211 氣象跑馬燈與主播語音（odin-weather-news.mjs、.css）：真瀏覽器、真的遊戲頁（index.html 全部程式），只有伺服器時間、語音檔是假的（自造的正弦波）。
// 期望值來自 docs/cloud/weather-1-news.md。WEATHER_SHOTS=資料夾：另存截圖。
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { allOn } from './lib/weather-all-on.mjs';
import * as E from '../ops/ro-stack/dashboard/odin-weather-events.mjs';
import { LINES, shownText } from '../ops/ro-stack/dashboard/odin-weather-spots.mjs';
import { charsAt, flightText, timingFits, variantOf, voiceFor, weatherSetting } from '../ops/ro-stack/dashboard/odin-weather-news.mjs';
import { createDashboardFixture } from './lib/dashboard-browser-fixture.mjs';
import { PUSH_A, openPage } from './lib/top-bar-browser-checks.mjs';

const SHOTS = process.env.WEATHER_SHOTS, MIN = 60e3, FROM = Date.UTC(2026, 11, 29), PER = 0.05; // 假語音每字 0.05 秒
const TALL = { width: 390, height: 844, mobile: true, insets: { top: 47, bottom: 34, left: 0, right: 0 } }, WIDE = { width: 844, height: 390, mobile: true, insets: { top: 0, bottom: 21, left: 47, right: 47 } };
const NOTICES = E.noticesBetween(FROM, FROM + 30 * 24 * 60 * MIN), find = (kind, moment, ok = () => true) => NOTICES.find(n => n.event.kind === kind && n.moment === moment && ok(n));
const lone = n => NOTICES.every(o => o === n || o.event === n.event || Math.abs(o.at - n.at) > 4 * MIN) && E.eventsAt(n.at, 0).current.length === 1; // 前後 4 分鐘沒有別則
function wav(seconds) { // 8 kHz 單聲道 16 位元
  const n = Math.round(seconds * 8000), b = Buffer.alloc(44 + n * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / 8) * 6000), 44 + i * 2); return b;
}
const id = i => `weather-${String(i + 1).padStart(3, '0')}`, HOSTS = Array.from({ length: 7 }, (_, v) => ({ voice_id: `voice-${v}`, name: `主播${v}`, color: '#a0343c', img: 'face.svg', size: [240, 200], face: [240, 200], patch: { 'm-c': [[100, 100, 40, 20], [0, 0]], 'm-a': [[100, 100, 40, 20], [0, 0]], 'm-e': [[100, 100, 40, 20], [0, 0]], 'm-o': [[100, 100, 40, 20], [0, 0]], 'm-s': [[100, 100, 40, 20], [0, 0]] } })), INDEX = { lines: LINES.map((l, i) => ({ id: id(i), section: l.kind, text: l.text, variants: Array.from({ length: 7 }, (_, v) => ({ voice_id: `voice-${v}`, audio: `audio/${id(i)}/v${v + 1}.wav`, timing: `audio/${id(i)}/v${v + 1}.wav.timing.json`, ready: true })) })) };

let fixture; before(async () => { fixture = await createDashboardFixture(); if (SHOTS) mkdirSync(SHOTS, { recursive: true }); }); after(async () => { await fixture?.close(); });

const sharp = browser => ({ newPage: o => browser.newPage({ ...o, deviceScaleFactor: 2 }), newContext: o => browser.newContext({ ...o, deviceScaleFactor: 2 }) }); // 給人看的截圖用兩倍解析度
// at：伺服器時刻從哪裡開始走；missing(path)：哪些語音檔 404；tap：先點一下頁面（手機要有手勢才准播）
async function stage(size, at, script, { missing = () => false, tap = true, setting = { on: true, index: '/weather-voice/index.json' }, before: prepare = null, hosts = false, visit = null, solo = null } = {}) {
  const page = await openPage(SHOTS ? sharp(fixture.browser) : fixture.browser, fixture.server, size), asked = [], all = [];
  page.on('request', r => { const p = new URL(r.url()).pathname; if (!p.startsWith('/api/auction/assets/')) all.push(p); }); // 首頁自己慢慢載的圖不算：電腦忙的時候會晚到
  await page.route('**/odin-weather-spots.mjs*', async route => { const r = await route.fetch(); await route.fulfill({ response: r, body: allOn(await r.text()) }); }); // 頁面和這裡用同一份排程
  await page.route('**/weather-voice/**', route => {
    const path = new URL(route.request().url()).pathname.replace('/weather-voice/', ''); asked.push(path); if (missing(path)) return route.fulfill({ status: 404, body: '' });
    if (path === 'index.json') return route.fulfill({ json: hosts ? { hosts: HOSTS.toReversed(), lines: INDEX.lines.map(l => ({ ...l, variants: l.variants.filter(v => solo?.text !== l.text || v.voice_id === solo.voice).map(v => ({ voice_id: v.voice_id, audio: v.audio, ready: true, starts: Array.from({ length: [...l.text].length }, (_, i) => i * PER) })) })) } : INDEX });
    if (path === 'face.svg') return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="200"><circle cx="120" cy="110" r="88" fill="#fc9"/></svg>' });
    const text = INDEX.lines.find(l => path.includes(l.id)).text, n = [...text].length;
    return path.endsWith('.json') ? route.fulfill({ json: { text, sha256: 'x', starts: Array.from({ length: n }, (_, i) => i * PER) } }) : route.fulfill({ contentType: 'audio/wav', body: wav(n * PER) });
  });
  try {
    await page.evaluate(p => { setCharacterHeader(p.c, p.derived); document.querySelector('#game .tabs > button[data-tab="hunt"]').click(); }, PUSH_A);
    if (tap) await page.mouse.click(200, 400); if (prepare) await page.evaluate(prepare); all.length = 0;
    await page.evaluate(async ([ms, raw, trip]) => {
      const { createWeatherNews } = await import('/odin-weather-news.mjs'), t0 = performance.now(); window.skip = 0; window.sounds = [];
      window.news = createWeatherNews({ now: () => ms + performance.now() - t0 + window.skip, makeAudio: () => { const a = new Audio(); window.sounds.push(a); return a; }, visit: trip && (e => ({ ...trip, go: () => { window.went = e.id; } })) }); if (raw) news.set(raw);
    }, [at, setting, visit]);
    const bar = () => page.evaluate(() => { const r = document.querySelector('.weather-news'); if (!r || r.hidden) return null; const b = r.getBoundingClientRect(); return { id: r.dataset.notice, grade: r.dataset.grade, tag: r.querySelector('.wn-tag').textContent, said: r.querySelector('.wn-said').textContent, rest: r.querySelector('.wn-rest').textContent, box: { left: b.left, top: b.top, right: b.right, bottom: b.bottom }, t: window.sounds[0]?.currentTime ?? 0, sound: window.sounds[0]?.getAttribute('src') ?? null, playing: Boolean(window.sounds[0] && !window.sounds[0].paused) }; });
    const until = async (ok, what, ms = 12000) => { const end = Date.now() + ms; let last; while (Date.now() < end) { last = await bar(); if (ok(last)) return last; await page.waitForTimeout(40); } assert.fail(`等不到：${what}；現在 ${JSON.stringify(last)}`); };
    const see = hidden => page.evaluate(h => { Object.defineProperty(document, 'hidden', { configurable: true, value: h }); Object.defineProperty(document, 'visibilityState', { configurable: true, value: h ? 'hidden' : 'visible' }); document.dispatchEvent(new Event('visibilitychange')); }, hidden);
    const shot = name => (SHOTS ? page.screenshot({ path: join(SHOTS, name) }) : null);
    await script({ page, bar, until, see, asked, all, shot }); assert.deepEqual(page.errors, [], '頁面沒有錯');
  } finally { await page.close(); }
}
const pathOf = n => { const i = LINES.findIndex(l => l.text === n.words.find(w => w.voice).text); return `/weather-voice/audio/${id(i)}/v${n.host + 1}.wav`; };
// 看得到、按得到的東西有沒有被蓋住
const covered = page => page.evaluate(() => {
  const bar = document.querySelector('.weather-news').getBoundingClientRect(), out = [];
  for (const e of document.querySelectorAll('#game button, #game a, #topBar *, .odin-minimap, .odin-explore-zone, .hc-tag')) { const r = e.getBoundingClientRect(); if (!r.width || !r.height || getComputedStyle(e).visibility === 'hidden' || e.closest('.weather-news')) continue; if (r.left < bar.right - 0.5 && r.right > bar.left + 0.5 && r.top < bar.bottom - 0.5 && r.bottom > bar.top + 0.5) out.push(e.id || e.className || e.tagName); }
  return out;
});
// 全螢幕狩獵（橫式會自己進全螢幕，那時第一顆鈕是「隱藏介面」，不能按）：真的圓鈕列與小地圖，底下一塊假的遊戲畫面
const immersive = async () => {
  const win = document.querySelector('#hunt .combat-window'), canvas = document.createElement('canvas'); canvas.width = 780; canvas.height = 1688; canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%'; win.append(canvas);
  const g = canvas.getContext('2d'), sky = g.createLinearGradient(0, 0, 780, 1688); sky.addColorStop(0, '#7fa36a'); sky.addColorStop(1, '#3f6b4a'); g.fillStyle = sky; g.fillRect(0, 0, 780, 1688);
  const { createOdinMinimap } = await import('/odin-minimap.mjs'), { createOdinFullscreen } = await import('/odin-fullscreen.mjs'); createOdinFullscreen({ win, canvas: () => canvas });
  createOdinMinimap({ win }); win.classList.add('odin-eye-full'); win.dataset.odinEye = 'open'; await new Promise(r => setTimeout(r, 100)); if (!document.documentElement.classList.contains('odin-fs')) document.querySelector('.odin-fs-bar > button:not([hidden])').click(); await new Promise(r => setTimeout(r, 400));
};

void test('純函式：設定預設關、索引只收自己網站；字數照時間表；時間表對不上不用；主播照索引順位', () => {
  assert.deepEqual([undefined, {}, { on: 1 }, { on: 'true' }].map(x => weatherSetting(x).on), [false, false, false, false]); assert.deepEqual(['https://x.example/i.json', '//x/i.json', '/\\x', 'i.json', '/v/i.json'].map(index => weatherSetting({ on: true, index }).index), [null, null, null, null, '/v/i.json']);
  assert.deepEqual([-1, 0, 0.4, 0.5, 9].map(t => charsAt([0, 0.5, 0.5, 1.2], t)), [0, 1, 1, 3, 4]);
  assert.ok(timingFits({ text: '浪高', starts: [0, 0.2] }, '浪高')); for (const bad of [null, { text: '浪低', starts: [0, 1] }, { text: '浪高', starts: [0] }, { text: '浪高', starts: [1, 0] }, { text: '浪高', starts: [0, null] }]) assert.equal(timingFits(bad, '浪高'), false);
  assert.equal(variantOf(INDEX, LINES[4].text, 'voice-3').voice_id, 'voice-3'); assert.equal(variantOf(INDEX, '沒有這句', 'voice-3'), null); assert.equal(variantOf({ lines: [{ text: 'a', variants: [{ voice_id: 'v', audio: 'x', timing: 'y', ready: false }] }] }, 'a', 'v'), null); assert.equal(variantOf(null, 'a', 'v'), null);
});
void test('航班：開放時刻、起飛時刻與倒數照時鐘算；時間到了不會出現負數', () => {
  const at = new Date(2026, 11, 30, 14, 25).getTime(), open = { step: 'open', at, ship: false, from: '艾音布羅克', to: '朱諾', arrive: at + 250e3 };
  assert.deepEqual(flightText(open, at - 582e3), { when: '14:25 起飛', left: '剩 9:42' }); assert.deepEqual(flightText(open, at - 581.2e3).left, '剩 9:42'); assert.deepEqual(flightText({ ...open, step: 'last' }, at - 8e3), { when: '14:25 停止登艇', left: '剩 0:08' });
  assert.deepEqual(flightText({ ...open, step: 'soon', ship: true }, at - 60e3), { when: '14:25 開放登船', left: '剩 1:00' }); assert.deepEqual(flightText(open, at + 5e3), { when: '飛往朱諾', left: '約 4 分後抵達' });
  assert.deepEqual(flightText({ ...open, step: 'gone', next: '下一班 朱諾 14:50' }, at + 8e3), { when: '飛往朱諾', left: '約 4 分後抵達' }); assert.deepEqual(flightText({ ...open, step: 'gone', next: '朱諾 → 里希塔樂 14:50' }, at + 15e3), { when: '下一班', left: '朱諾 → 里希塔樂 14:50' }); assert.deepEqual(flightText({ ...open, step: 'gone', ship: true, to: '依斯魯得' }, at + 270e3), { when: '航向依斯魯得', left: '已抵達' });
});
void test('登船廣播一句只錄一位：不管輪到誰都用錄好的那位；同一則後面的句子也是他，他沒錄就只有字', () => {
  const v = (voice_id, ready = true) => ({ voice_id, ready, audio: `${voice_id}.ogg`, starts: [0] }), said = text => ({ text, voice: true });
  const index = { lines: [{ text: '共用', variants: ['a', 'b', 'c'].map(x => v(x)) }, { text: '登艇', variants: [v('c')] }, { text: '只有甲', variants: [v('a')] }, { text: '還沒好', variants: [v('b', false)] }] };
  for (let host = 0; host < 7; host++) {
    assert.equal(voiceFor(index, [said('登艇'), said('共用')], host), 'c'); assert.equal(variantOf(index, '登艇', 'c').audio, 'c.ogg'); assert.equal(variantOf(index, '只有甲', 'c'), null, '不換別人的聲音');
    for (const first of ['共用', '還沒好', '沒有這句']) assert.equal(voiceFor(index, [{ text: '登艇', voice: false }, said(first)], host), ['a', 'b', 'c'][host % 3]);
  }
  assert.equal(voiceFor(null, [said('登艇')], 3), null);
});
void test('關著：頁面零變化、零請求；沒有事件：零下載', async () => {
  const quietAt = (() => { for (let t = FROM; ; t += MIN) if (!E.eventsAt(t, 0).current.length && E.nextNotice(t).at - t > 5 * MIN) return t; })(), n = find('tornado', 'now');
  const same = () => [document.documentElement.outerHTML.includes('weather'), document.documentElement.className, document.head.children.length, document.body.children.length];
  await Promise.all([[quietAt, { on: true, index: '/weather-voice/index.json' }], [n.at, { on: false, index: '/weather-voice/index.json' }], [n.at, null]].map(([at, setting]) => stage(TALL, at, async ({ page, bar, asked, all }) => {
    const was = await page.evaluate(same); await page.waitForTimeout(1200); assert.equal(await bar(), null); assert.deepEqual(asked, []); assert.deepEqual(all.filter(p => p.endsWith('.css')), []); assert.deepEqual(await page.evaluate(same), was);
  }, { setting })));
});
void test('直式：到時間才播、那一句對應的主播、字跟著聲音走；不擋按鈕；播完收掉、版面還原', async () => {
  const n = find('tornado', 'now', lone), voiced = [...n.words[0].text].length, whole = shownText(n.words.map(w => w.text).join(''));
  await stage(TALL, n.at, async ({ page, bar, until, asked, shot }) => {
    const first = await until(b => b?.playing && b.t > 0.3, '開始念'); assert.equal(first.tag, '大型警報'); assert.equal(first.grade, 'red'); assert.equal(first.said + first.rest, whole); assert.ok(asked.some(p => `/weather-voice/${p}` === pathOf(n))); assert.deepEqual(await covered(page), []);
    for (let i = 0; i < 5; i++) { const b = await bar(); if (!b.playing) break; const gap = Math.floor(b.t / PER) + 1 - [...b.said].length; assert.ok(gap >= -1 && gap <= 6, `聲音到第 ${Math.floor(b.t / PER) + 1} 字，畫面到第 ${[...b.said].length} 字`); await page.waitForTimeout(150); }
    await shot('portrait-hunt.png'); await until(b => [...b.said].length > voiced, '接著念收尾語、跑時間那段'); await page.click('.wn-line'); assert.equal(await page.textContent('.wn-track'), whole); assert.match(await page.textContent('.wn-where'), /・.+約\d+分/); await shot('portrait-open.png'); await page.click('.wn-shut');
    await until(b => b === null, '播完收掉', 20000); assert.equal(await page.evaluate(() => document.documentElement.classList.contains('weather-news-on')), false);
  });
});
void test('主播的臉：內嵌時間表就不抓時間檔；念的時候嘴會換、停了就閉；內容往下讓、播完還原；飛到現場那顆鈕', async () => {
  const n = find('tornado', 'now', lone), top = page => page.evaluate(() => Math.round(document.querySelector('#game > .panel.active').getBoundingClientRect().top)), mouth = page => page.evaluate(() => [...document.querySelectorAll('.wn-face b.on')].map(b => b.style.cssText.length + ':' + [...b.parentNode.children].indexOf(b)).join());
  const who = i => (i ? (n.host + 3) % 7 : n.host); // 橫式那次：這一句只有別人錄過，臉和名字也要跟著換成他；索引裡的臉故意倒著排
  await Promise.all([TALL, WIDE].map((size, i) => stage(size, n.at, async ({ page, until, asked, bar, shot }) => {
    await until(b => b?.id === n.id && b.playing && b.t > 0.2, '開始念'); const seen = new Set(); for (let k = 0; k < 14; k++) { seen.add(await mouth(page)); await page.waitForTimeout(60); } assert.ok(seen.size > 2, `嘴型 ${seen.size} 種`); assert.equal(asked.filter(p => p.endsWith('.timing.json')).length, 0); assert.equal(await page.textContent('.wn-name'), `主播${who(i)}`); assert.ok(asked.filter(p => p.endsWith('.wav')).length && asked.filter(p => p.endsWith('.wav')).every(p => p.endsWith(`/v${who(i) + 1}.wav`)), '臉、名字、聲音同一位');
    const b = await bar(), at = await top(page); assert.ok(at >= b.box.bottom, `內容 ${at} 讓到條的下緣 ${b.box.bottom}`); await shot(`talk-${i}.png`);
    await page.click('.wn-line'); assert.deepEqual([await page.textContent('.wn-go'), await page.isDisabled('.wn-go'), await page.textContent('.wn-why')], i ? ['飛到現場看', true, '等級不夠'] : ['飛到現場看', false, '']); if (!i) { await page.click('.wn-go'); assert.equal(await page.evaluate(() => window.went), n.event.id); } else await page.click('.wn-shut');
    await page.evaluate(() => news.set(null)); assert.ok(await top(page) < at, '還原'); assert.equal(await page.evaluate(() => document.querySelectorAll('.anc').length), 0);
  }, { hosts: true, solo: i ? { text: n.words.find(w => w.voice).text, voice: `voice-${who(i)}` } : null, visit: { text: '飛到現場看', why: i ? '等級不夠' : null } })));
});
void test('航班條：倒數自己走、不多打請求；點整條就前往登船口；去不了才展開說原因；收起後計時停', async () => {
  const at = find('tornado', 'now', lone).at;
  await stage(TALL, at, async ({ page, all }) => {
    const play = (step, why) => page.evaluate(async ([ms, s, w]) => {
      const { createWeatherNews } = await import('/odin-weather-news.mjs'), t0 = performance.now(), now = () => ms + performance.now() - t0; window.fly?.stop(); window.went = 0;
      const one = { id: `f:${s}${w}`, moment: 'now', at: ms, host: 0, grade: 'wonder', event: { id: 'f', name: '飛空艇', placeName: '艾音布羅克', phases: { announce: ms - 1, warn: ms - 1, peak: ms, fade: ms + 6e5, clear: ms + 7e5 } }, flight: { code: 'G8-211', from: '艾音布羅克', to: '里希塔樂', arrive: ms + 85e4, step: s, at: ms + 6e5, next: '下一班 朱諾 14:50' }, words: [{ text: '現在開放登艇，十分鐘後起飛。請旅客前往登艇口，免費搭乘。', voice: false }] };
      window.fly = createWeatherNews({ now, store: null, source: { now: () => [one], next: () => null }, visit: () => ({ text: '前往登艇口', why: w, go: () => { window.went++; } }) }); window.fly.set({ on: true, index: '/weather-voice/index.json' });
    }, [at, step, why]).then(() => page.waitForFunction(() => document.querySelector('.is-flight:not([hidden]) .wn-left')?.textContent));
    const left = () => page.textContent('.is-flight .wn-left'), full = () => page.isVisible('.is-flight .wn-full');
    await page.evaluate(() => window.news.stop()); await play('open', null); all.length = 0; const a = await left(); assert.match(a, /^剩 (10:00|9:5\d)$/); await page.waitForFunction(x => document.querySelector('.wn-left').textContent !== x, a, { timeout: 2500 }); assert.deepEqual(all, []);
    const spill = () => page.evaluate(() => { const bar = document.querySelector('.is-flight').getBoundingClientRect(); return ['.wn-tag', '.wn-name', '.wn-flight > b', '.wn-left'].filter(s => { const r = document.querySelector(`.is-flight ${s}`).getBoundingClientRect(); return !r.width || r.right > bar.right - 6 || r.bottom > bar.bottom || r.top < bar.top; }); });
    assert.equal(await page.textContent('.is-flight .wn-name'), '艾音布羅克 → 里希塔樂'); assert.deepEqual(await spill(), [], '最長的兩個城名放得下');
    for (const c of ['odin-fs', 'odin-explore-lock']) { await page.evaluate(k => document.documentElement.classList.add(k), c); assert.deepEqual(await spill(), [], `${c} 也放得下`); await page.evaluate(k => document.documentElement.classList.remove(k), c); }
    assert.deepEqual(await covered(page), []); await page.click('.wn-line'); assert.equal(await page.evaluate(() => window.went), 1); assert.equal(await full(), false);
    await play('open', '角色資料還沒到，請稍候'); await page.click('.wn-line'); assert.equal(await full(), true); assert.equal(await page.evaluate(() => window.went), 0); assert.match(await page.textContent('.wn-why'), /還沒到/);
    await play('gone', null); await page.click('.wn-line'); assert.equal(await page.evaluate(() => window.went), 0); assert.equal(await full(), false); assert.equal(await page.textContent('.is-flight .wn-flight'), '飛往里希塔樂約 14 分後抵達');
    await page.evaluate(() => { window.fly.stop(); }); assert.equal(await page.locator('.weather-news').count(), 0);
  }, { setting: null });
});
void test('橫式與全螢幕狩獵：不擋按鈕、小地圖；全螢幕是細條、點開看全文', async () => {
  const at = find('sandstorm', 'now', lone).at, wonder = find('meteors', 'ahead', n => lone(n) && n.words[0].voice).at, bolt = find('thunder', 'now', lone).at;
  await Promise.all([
    stage(WIDE, at, async ({ page, until, shot }) => { await until(b => b?.playing && b.t > 0.6, '橫式'); assert.deepEqual(await covered(page), []); await shot('landscape-hunt.png'); }),
    ...[[TALL, wonder, 'portrait-immersive'], [WIDE, bolt, 'landscape-immersive']].map(([size, when, name]) => stage(size, when, async ({ page, until, shot }) => {
      assert.ok(await page.evaluate(() => document.documentElement.classList.contains('odin-fs')), '進了全螢幕'); assert.equal(await page.evaluate(() => document.documentElement.classList.contains('odin-fs-bare')), false); const b = await until(x => x?.playing && x.t > 0.6, name); assert.ok(b.box.bottom - b.box.top <= 40.5, `細條高 ${b.box.bottom - b.box.top}`); assert.ok(b.box.right <= size.width && b.box.right - b.box.left > 180); assert.deepEqual(await covered(page), []); await shot(`${name}.png`);
      await page.click('.wn-line'); const text = await page.evaluate(() => { const p = document.querySelector('.wn-track'), r = document.querySelector('.weather-news').getBoundingClientRect(); return { fits: r.bottom <= innerHeight && r.width > 200, text: p.textContent }; }); assert.ok(text.fits && text.text.length > 20); await shot(`${name}-open.png`);
    }, { before: immersive })),
  ]);
});
void test('沒有聲音也照走：索引缺、音檔缺、不准播、靜音、只關語音（只抓一份主播臉的索引，不抓語音）', async () => {
  const n = find('tornado', 'now', lone), walk = async ({ until, bar }) => { const a = await until(b => b && [...b.said].length >= 2, '自己走'); assert.equal(a.playing, false); await until(b => [...b.said].length > [...a.said].length + 3, '繼續走'); assert.ok(await bar()); };
  await Promise.all([
    stage(TALL, n.at, walk, { missing: p => p === 'index.json' }), stage(TALL, n.at, walk, { missing: p => p.endsWith('.wav') }), stage(TALL, n.at, walk, { missing: p => p.endsWith('.timing.json') }),
    stage(TALL, n.at, walk, { before: () => { HTMLMediaElement.prototype.play = () => Promise.reject(new DOMException('no gesture', 'NotAllowedError')); } }),
    stage(TALL, n.at, async s => { await walk(s); assert.deepEqual(s.asked, ['index.json']); }, { before: () => { window.roAudio.set({ muted: true }); } }),
    stage(TALL, n.at, async s => { await walk(s); assert.deepEqual(s.asked, ['index.json']); await s.page.click('.wn-line'); assert.equal(await s.page.textContent('.wn-voice'), '語音：關'); assert.equal(await s.page.evaluate(() => window.roAudio.get().muted), false); }, { before: () => localStorage.setItem('g8l-weather-voice', 'off') }),
  ]);
});
void test('念到一半關語音或聲音卡住：字從那裡接下去；音量跟著設定', async () => {
  const n = find('tornado', 'now', lone);
  await Promise.all([
    stage(TALL, n.at, async ({ page, until }) => { await until(b => b?.playing && b.t > 0.3, '開始'); const loud = await page.evaluate(() => { const was = sounds[0].volume; window.roAudio.set({ soundVolume: 10 }); return [was, sounds[0].volume]; }); assert.ok(loud[1] > 0 && loud[1] < loud[0]); const a = await until(b => b?.playing, '還在念'); await page.evaluate(() => news.voice(false)); const c = await until(b => b.sound === null, '聲音停'); assert.ok([...c.said].length >= [...a.said].length); await until(b => [...b.said].length > [...c.said].length + 3, '字繼續'); }),
    stage(TALL, n.at, async ({ page, until }) => { await until(b => b?.playing && b.t > 0.3, '開始'); await page.evaluate(() => { sounds[0].playbackRate = 0; }); const a = await until(b => b.playing, '卡住'); await until(b => [...b.said].length > [...a.said].length + 3 && b.sound === null, '三秒後自己走'); }),
  ]);
});
void test('背景不播、回來只看當下、同一則不重播；伺服器關掉就全部收乾淨', async () => {
  const n = find('tornado', 'now', lone), quiet = n.at - MIN;
  await Promise.all([
    stage(TALL, n.at - 1500, async ({ page, bar, until, see, asked }) => { // 先補一則（已發布）→ 切到背景 → 時間到也不播 → 回來才播
      assert.equal((await until(b => b, '上線：預告期播預告')).id, `${n.event.id}:ahead`); await see(true); assert.equal(await bar(), null); await page.waitForTimeout(300); /* 切走前已經送出的那一個請求會晚一點到 */ const had = asked.length; await page.waitForTimeout(2000); assert.equal(await bar(), null); assert.equal(asked.length, had); assert.equal(await page.evaluate(() => sounds.every(a => a.paused)), true); await see(false); assert.equal((await until(b => b, '回來看當下：正在發生')).id, n.id);
    }),
    stage(TALL, quiet, async ({ page, until, see }) => { await until(b => b, '補一則'); await see(true); await page.evaluate(ms => { window.skip = ms; }, n.event.phases.peak - quiet + 4 * MIN); await see(false); const b = await until(x => x, '離開很久：說現在的狀況'); assert.equal(b.id, n.id); assert.match(b.said + b.rest, /正在(形成|進行|減弱)，約(再持續)?\d+分鐘/); await see(true); await see(false); await page.waitForTimeout(800); assert.equal(await page.evaluate(() => document.querySelector('.weather-news').hidden), true, '同一則不重播'); }),
    stage(TALL, n.at, async ({ page, bar, until }) => { await until(b => b?.playing, '播'); await page.evaluate(() => news.set({ on: false })); assert.equal(await bar(), null); assert.deepEqual(await page.evaluate(() => [document.querySelectorAll('.weather-news, link[data-weather-news]').length, document.documentElement.classList.contains('weather-news-on'), sounds[0].paused, news.state().running]), [0, false, true, false]); }),
  ]);
});
void test('航程播音：全螢幕直式照一般直式的大小，頭像、名字、標籤、兩行字都在；天氣那條照舊是細條', async () => {
  const size = page => page.evaluate(() => { const r = document.querySelector('.weather-news'), b = r.getBoundingClientRect(), on = q => { const e = r.querySelector(q), c = e.getBoundingClientRect(); return getComputedStyle(e).display !== 'none' && c.width > 0 && c.height > 0; }; return { box: [b.left, b.top, b.width, b.height].map(Math.round), head: on('.wn-head'), name: on('.wn-name'), face: on('.wn-face'), view: Math.round(r.querySelector('.wn-view').getBoundingClientRect().height) }; });
  const say = (page, kind) => page.evaluate(([f, k]) => { void window.news.say({ face: f, tag: '機長廣播', kind: k, text: '各位旅客您好，我們正在爬升，城市很快就會變小，靠船邊的旅客請扶好欄杆。' }); }, [{ ...HOSTS[2], img: '/weather-voice/face.svg' }, kind]);
  let plain; await stage(TALL, FROM, async ({ page, until }) => { await say(page, 'voyage'); await until(b => b?.said.length > 1, '一般直式'); await page.waitForTimeout(600); plain = await size(page); }, { setting: null });
  await stage(TALL, FROM, async ({ page, until, shot }) => { await say(page, 'voyage'); await until(b => b?.said.length > 1, '全螢幕直式'); await page.waitForTimeout(600); const full = await size(page); assert.deepEqual(full, plain); assert.deepEqual([full.head, full.name, full.face, full.view], [true, true, true, 46]); await shot('voyage-fullscreen.png'); }, { setting: null, before: immersive });
  await stage(TALL, FROM, async ({ page, until }) => { await say(page, ''); await until(b => b?.said.length > 1, '細條'); const strip = await size(page); assert.equal(strip.head, false); assert.equal(strip.box[3], 40); }, { setting: null, before: immersive });
});
void test('別的播報也走同一條：指定主播、自己帶聲音、按鈕可有可無、排隊；沒開天氣也能用；過期不播、背景收掉', async () => {
  await stage(TALL, FROM, async ({ page, until, see, asked }) => {
    const face = i => ({ ...HOSTS[i], img: '/weather-voice/face.svg' }), first = '各位旅客，飛空艇開始登艇。', line = i => LINES[i].text, n = [...line(1)].length;
    await page.evaluate(([f, a, b, starts]) => { window.done = []; const own = { face: f, who: f.voice_id, tag: '登艇廣播' }; for (const [k, o] of [[0, { ...own, text: a, where: '艾音布羅克登艇塔', button: { text: '前往', go: () => { window.went = 'gate'; } } }], [1, { ...own, text: '過期的', until: 1 }], [2, { ...own, text: b, clip: { src: '/weather-voice/audio/weather-002/v1.wav', starts, quiet: [] } }]]) void window.news.say(o).then(ok => window.done.push([k, ok])); }, [face(3), first, line(1), Array.from({ length: n }, (_, i) => i * PER)]);
    const one = await until(b => b?.said.length > 2, '第一則'); assert.equal(one.tag, '登艇廣播'); assert.equal(await page.locator('.wn-name').textContent(), '主播3'); assert.equal(one.said + one.rest, first);
    await page.click('.wn-line'); assert.equal(await page.locator('.wn-where').textContent(), '艾音布羅克登艇塔'); await page.click('.wn-go'); assert.equal(await page.evaluate(() => window.went), 'gate');
    const two = await until(b => b?.playing && asked.includes('audio/weather-002/v1.wav'), '第二則有聲音', 20000); assert.equal(two.said + two.rest, line(1)); await page.click('.wn-line'); assert.equal(await page.locator('.wn-go').isVisible(), false, '沒給按鈕就沒有');
    assert.deepEqual(await page.evaluate(() => window.done), [[0, true], [1, false]]);
    await page.evaluate(() => { const k = document.querySelector('.wn-track'); k.style.transition = 'none'; k.style.transform = 'translateY(-40px)'; void k.offsetWidth; k.style.transition = ''; window.jump = new Promise(done => { const look = () => (/亂流/.test(document.querySelector('.weather-news').textContent) ? done(getComputedStyle(k).transform) : requestAnimationFrame(look)); look(); }); }); // 上一句捲到底了
    await page.evaluate(f => { void window.news.say({ face: f, text: '請繫好安全帶。', tag: '亂流', urgent: true }).then(ok => window.done.push(['急', ok])); }, face(4)); const now = await until(b => b?.tag === '亂流', '插隊'); assert.equal(now.playing, false); assert.deepEqual((await page.evaluate(() => window.done)).at(-1), [2, false], '被停的那句'); assert.match(await page.evaluate(() => window.jump), /^(none|matrix\(1, 0, 0, 1, 0, 0\))$/, '換一句從頂端出現，不從上一句的位置捲回來');
    await see(true); assert.equal(await until(b => b === null, '背景收掉'), null); assert.deepEqual((await page.evaluate(() => window.done)).at(-1), ['急', false]); assert.equal(await page.evaluate(() => window.news.say({ text: '背景' })), false);
  }, { setting: null });
});
