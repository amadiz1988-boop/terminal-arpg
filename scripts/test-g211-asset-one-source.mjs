// 擱一陣子再播，影片或音樂整支中止（錯誤碼 2）：同一支檔前後段的來源要一致（asset-sw.js own）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { SW, ORIGIN, sha, swWorld, fakeServer } from './lib/asset-sw-world.mjs';

// Chrome 中止同一支影音前後段來源不同的播放：網路回應有網址，本機切的段沒有。交給 <video>／<audio> 的每一段都不帶網址，其餘照伺服器的。
async function oneSourceRules(source = SW) {
  const FILM = '/ro/client/npcs/film.mp4', NAMED = '/assets/ui-themes/merchant-trump/loop.0123456789abcdef.mp4', text = 'film-bytes!', base = fakeServer({ [FILM]: text, [NAMED]: text });
  const asIfFetched = (response, url) => Object.defineProperty(response, 'url', { value: url.href });
  for (const file of [FILM, NAMED]) {
    let body, answers = 0;
    const world = swWorld((url, range) => { const answer = base(url, range); if (url.pathname !== file) return answer;
      answers++; if (range !== 'bytes=0-') return asIfFetched(answer, url);
      return asIfFetched(new Response(new ReadableStream({ start(c) { body = c; c.enqueue(new TextEncoder().encode('film-')); } }), { status: 206, statusText: 'Partial Content', headers: { ...Object.fromEntries(answer.headers), etag: '"e"' } }), url); }, source);
    await world.request('/', { mode: 'navigate' });
    const first = await Promise.race([world.raw(file, 'bytes=0-'), new Promise(resolve => { setTimeout(resolve, 2000, null); })]);
    assert.ok(first, 'the first bytes reach the element before the last ones are here');
    assert.equal(first.url, '', 'the first piece carries no network address');
    assert.equal(first.status, 206); assert.equal(first.statusText, 'Partial Content'); assert.equal(first.headers.get('content-range'), `bytes 0-${text.length - 1}/${text.length}`);
    assert.equal(first.headers.get('etag'), '"e"'); if (file === FILM) assert.equal(first.headers.get('x-asset-v'), sha(text).slice(0, 16));
    const reader = first.body.getReader(); assert.equal(new TextDecoder().decode((await reader.read()).value), 'film-');
    const jumped = await world.raw(file, 'bytes=5-'); // asked while the rest still comes in: this one goes to the network
    assert.equal(jumped.url, '', 'a later piece from the network looks the same'); assert.equal(await jumped.text(), 'bytes!');
    body.enqueue(new TextEncoder().encode('bytes!')); body.close(); assert.equal(new TextDecoder().decode((await reader.read()).value), 'bytes!');
    await world.stored(); answers = 0;
    const later = await world.request(file, { range: 'bytes=5-' }); // 擱一陣子再播：從本機切
    assert.equal(later.url, first.url, 'the pieces before and after the pause have one source'); assert.equal(await later.text(), 'bytes!'); assert.equal(answers, 0, 'the whole file came down once');
  }
  // 沒登入之類的回答不動；不是分段的請求也不動（頁面會看它的網址）。
  const refused = asIfFetched(new Response('{"error":"login"}', { status: 401 }), new URL(ORIGIN + NAMED)), out = swWorld((url, range) => (url.pathname === NAMED ? refused : base(url, range)), source);
  await out.request('/', { mode: 'navigate' }); assert.equal(await out.raw(NAMED, 'bytes=0-'), refused);
  const plain = swWorld((url, range) => { const answer = base(url, range); return url.pathname === NAMED ? asIfFetched(answer, url) : answer; }, source);
  await plain.request('/', { mode: 'navigate' }); assert.notEqual((await plain.raw(NAMED)).url, '');
}
test('service worker: every piece of a film or song has one source, before and after a pause (asset-sw.js)', { timeout: 60_000 }, async () => { await oneSourceRules(); });

const MUTANTS = [
  ['pieces from two sources', "request.headers.has('range') ? answer(event, url).then(own) : answer(event, url)", 'answer(event, url)'],
  ['first piece only', 'if (!response.url || ', "if (!response.url || !(response.headers.get('content-range') ?? '').startsWith('bytes 0-') || "],
  ['headers dropped', 'statusText: response.statusText, headers: response.headers }', 'statusText: response.statusText }'],
  ['refusal rebuilt', '(response.status !== 200 && response.status !== 206)', 'false'],
  ['every answer rebuilt', "request.headers.has('range') ? answer(event, url).then(own) : answer(event, url)", 'answer(event, url).then(own)'],
];
test('mutants: each part of the one-source rule is held by a test', { timeout: 60_000 }, async () => {
  for (const [name, from, to] of MUTANTS) {
    assert.equal(SW.split(from).length, 2, `mutation anchor: ${name}`);
    await assert.rejects(oneSourceRules(SW.replace(from, () => to)), assert.AssertionError, name);
  }
});
