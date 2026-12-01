// Cases of scripts/test-g211-fx-eye.mjs for the first full review of #577: loads outlive effects, uploads outside frames, diagnostics reach the page,
// context loss only pauses, the missing M58 cells, invalidation points, caps and STR fallbacks. Registered there, so the mutation runner reaches them by name.
import assert from 'node:assert/strict';
import { realData, settled, deferred, image, assertBalanced, customData, sprite, strFixture } from './odin-fx-fixture.mjs';
import { attachOdinApp } from './odin-fx-app-fixture.mjs';

const uploads = h => h.gpu.calls.filter(([name]) => name === 'texImage2D').length;
const bigImage = url => ({ ...image(url), width: 2048, height: 1024 }); // 8 MiB of RGBA; two fill the 16 MiB budget
const strKey = { frame: 0, type: 0, xy: [0, 1, 1, 0, 0, 0, 1, 1], pos: [320, 320], color: [1, 1, 1, 1], uv: [0, 0, 1, 0, 1, 1, 0, 1], angle: 0, aniframe: 0, srcalpha: 5, destalpha: 6 };
// One STR layer per texture list, every name a distinct asset.
function strData(id, prefix, textures, layers = 1) {
  const names = Array.from({ length: textures }, (_, n) => `data/texture/${prefix}${n}.tga`), assets = { [`data/texture/effect/${prefix}.str`]: `/fixture/${prefix}.json` };
  for (const name of names) assets[name] = `/fixture/${name.split('/').pop()}.png`;
  const str = { fps: 10, maxKey: 40, layernum: layers, layers: Array.from({ length: layers }, () => ({ texcnt: textures, texname: names, anikeynum: 2, animations: [strKey, { ...strKey, frame: 40 }] })) };
  return { effect: { [id]: [{ type: 'STR', file: prefix, texturePath: 'unit/', attachedEntity: true }] }, assets, json: { bindings: [{ texturePath: 'unit/', str }] } };
}
const failCode = (h, code) => h.diagnoses.filter(([name]) => name === code);

export function registerReviewCases(behavior) {
  // A load outlives the effect that asked for it (Core/MemoryManager.js:56-69, Core/MemoryItem.js:80-87).
  behavior('FX a load slower than the effect still arrives and is requested once', async mount => {
    const requests = [], pending = [];
    const h = mount({ preheat: [], loadImage: url => { requests.push(url); const d = deferred(); pending.push(d); return d.promise; } });
    for (let n = 0; n < 10; n++) {
      h.attack(); h.step(1); await settled();
      h.step(400); // F11 lives 300 ms; this answer takes 400
      pending.splice(0).forEach(d => d.resolve(image('late'))); await settled(); h.step(1);
      h.step(100);
    }
    assert.equal(requests.length, 1, 'no second request while the first is pending or cached');
    assert.equal(h.gpu.resources.Texture.created, 1);
    assert.equal(h.stats().assets, 1);
    h.attack(); h.step(1); h.step(1);
    assert.equal(h.gpu.draws.length, 4, 'the next hit draws from what arrived');
    assert.equal(requests.length, 1);
  });
  behavior('FX a preheat still loading when a critical arrives and expires is kept', async mount => {
    const requests = [], held = new Map();
    const h = mount({ preheat: 'product', loadImage: url => { requests.push(url); const d = deferred(); held.set(url, d); return d.promise; } });
    await settled();
    assert.equal(requests.length, 3);
    h.attack({ ty: 10 }); h.step(1); await settled(); h.step(1);
    assert.equal(h.stats().pending, 3); assert.equal(requests.length, 3, 'the cue joins the preheat requests');
    assert.equal(h.gpu.draws.length, 0, 'nothing to draw yet');
    assert.equal(h.eyeNumbers().filter(number => number.style.visibility === '').length, 1, 'numbers do not wait'); assert.equal(h.sounds.length, 1, 'the sound does not wait');
    h.step(400); await settled();
    assert.equal(h.stats().active, 0); assert.equal(h.stats().pending, 3, 'expiry cancels nothing');
    for (const d of held.values()) d.resolve(image('late'));
    await settled();
    assert.equal(h.stats().gl.textures, 3, 'late answers are uploaded');
    h.attack({ ty: 10 }); h.step(1); h.step(1);
    assert.equal(h.gpu.draws.length, 12); assert.equal(requests.length, 3);
  });
  behavior('FX a failed load is retried at most three times with growing waits, then stays failed until the eye reopens', async mount => {
    let requests = 0;
    const data = customData({ 900: [sprite({ duration: 3 })] });
    const h = mount({ numbers: false, data, loadImage: () => { requests++; return Promise.reject(new Error('fixture')); } });
    const use = async () => { h.eye.effect(900, 20); await settled(); h.step(1); h.step(3); };
    const wait = async ms => { for (let left = ms; left > 0; left -= 10000) { h.step(Math.min(left, 10000)); h.drainIdle(); } };
    await use();
    assert.equal(requests, 1);
    await use(); await use();
    assert.equal(requests, 1, 'a kept failure sends nothing during continuous use (Core/MemoryItem.js:80-87)');
    await wait(20000); await use();
    assert.equal(requests, 1, 'not within 30 s of the last use');
    await wait(31000); await use();
    assert.equal(requests, 2, 'second request after 30 s unused');
    await wait(40000); await use();
    assert.equal(requests, 2, 'the second wait is 60 s, not 30 s');
    await wait(61000); await use();
    assert.equal(requests, 3, 'third request after 60 s');
    assert.equal(failCode(h, 'asset-load-exhausted').length, 1);
    await wait(300000); await use(); await wait(300000); await use();
    assert.equal(requests, 3, 'the attempts are spent');
    assert.equal(h.stats().active, 0); assert.equal(h.eye.isOpen(), true);
    h.eye.close(); h.eye.open(false); h.step(1);
    await use();
    assert.equal(requests, 4, 'a new eye session starts over');
  });
  behavior('FX a load that succeeds on retry clears its attempts', async mount => {
    let requests = 0, fail = true;
    const h = mount({ numbers: false, data: customData({ 900: [sprite({ duration: 3 })] }), loadImage: url => { requests++; return fail ? Promise.reject(new Error('fixture')) : image(url); } });
    const use = async () => { h.eye.effect(900, 20); await settled(); h.step(1); h.step(3); };
    const unused = async ms => { for (let left = ms; left > 0; left -= 10000) { h.step(10000); h.drainIdle(); } };
    await use(); await unused(40000); await use(); // two failures
    fail = false; await unused(70000); await use(); // the third succeeds
    assert.equal(requests, 3); assert.equal(h.stats().gl.textures, 1);
    await unused(40000); assert.equal(h.stats().gl.textures, 0, 'idle again');
    fail = true; await use(); await unused(40000); await use(); await unused(70000); await use();
    assert.equal(requests, 6, 'a fresh count of three after the success');
    assert.equal(failCode(h, 'asset-load-exhausted').length, 1);
  });
  behavior('FX a load failure retries during continuous combat with backoff and a limit', async mount => {
    let requests = 0; const fail = true;
    const loadImage = url => { if (url !== '/fixture/unit.png') return image(url); requests++; return fail ? Promise.reject(new Error('fixture')) : image(url); };
    const h = mount({ numbers: false, data: customData({ 900: [sprite({ duration: 3 })] }), loadImage });
    const hits = async seconds => { for (let n = 0; n < seconds; n++) { h.eye.effect(900, 20); await settled(); h.step(1); h.step(999); } };
    await hits(20); assert.equal(requests, 1, 'nothing before the backoff');
    await hits(12); assert.equal(requests, 2, 'the second attempt 30 s later, without the URL ever going idle');
    await hits(40); assert.equal(requests, 2, 'the backoff doubled');
    await hits(30); assert.equal(requests, 3, 'the third and last');
    await hits(180); assert.equal(requests, 3);
    assert.equal(failCode(h, 'asset-load-exhausted').length, 1);
  });
  behavior('FX a load failure heals at its retry during continuous combat', async mount => {
    let requests = 0, fail = true;
    const h = mount({ numbers: false, data: customData({ 900: [sprite({ duration: 3 })] }), loadImage: url => { if (url !== '/fixture/unit.png') return image(url); requests++; return fail ? Promise.reject(new Error('fixture')) : image(url); } });
    const hit = async () => { h.eye.effect(900, 20); await settled(); h.step(1); };
    await hit(); h.step(999); fail = false;
    for (let n = 0; n < 32; n++) { await hit(); h.step(999); }
    assert.equal(requests, 2, 'it stops at the first success');
    await hit();
    assert.equal(h.stats().effects.at(-1).ready, true, 'and the effect draws again');
  });
  behavior('FX a spent URL pushed out of the cache is not requested again', async mount => {
    let unitRequests = 0;
    const effects = { 900: [sprite({ duration: 3 })] }, assets = {};
    for (let id = 0; id < 128; id++) { effects[1000 + id] = [sprite({ file: `c${id}.tga`, duration: 3 })]; assets[`data/texture/c${id}.tga`] = `/fixture/c${id}.png`; }
    const h = mount({ numbers: false, data: customData(effects, assets), loadImage: url => {
      if (url === '/fixture/unit.png') { unitRequests++; return Promise.reject(new Error('fixture')); }
      return image(url);
    } });
    for (let n = 0; n < 3; n++) { h.eye.effect(900, 20); await settled(); h.step(1); h.step(3); for (let w = 0; w < 7; w++) { h.step(10000); h.drainIdle(); } }
    assert.equal(unitRequests, 3);
    for (let id = 0; id < 128; id++) { h.eye.effect(1000 + id, 20); await settled(); h.step(1); h.step(3); }
    assert.equal(h.stats().assets, 128, 'the spent entry was pushed out');
    h.eye.effect(900, 20); await settled();
    assert.equal(unitRequests, 3);
  });
  // Uploads run in the load callback (Utils/WebGL.js:187-211, Effects/TwoDEffect.js:462-469).
  behavior('FX no frame uploads a texture, however many a STR names', async mount => {
    const f = strData(900, 'big', 38), h = mount({ data: customData(f.effect, f.assets), loadJson: () => f.json });
    let inFrame = 0, frameDraws = 0;
    const measure = async () => { const before = uploads(h), draws = h.gpu.draws.length; h.step(16); inFrame = Math.max(inFrame, uploads(h) - before); frameDraws += h.gpu.draws.length - draws; await settled(); };
    h.eye.effect(900, 20); await measure();
    await settled(); await settled();
    assert.equal(uploads(h), 38, 'the callbacks uploaded all of them');
    await measure(); await measure();
    assert.equal(inFrame, 0, 'frames only read ready');
    assert.ok(frameDraws > 0);
  });
  behavior('FX the first critical after textures went idle uploads nothing in a frame', async mount => {
    const h = mount({ preheat: 'product' });
    await settled();
    for (let n = 0; n < 5; n++) { h.step(10000); h.drainIdle(); }
    assert.equal(h.stats().gl.textures, 0);
    const before = uploads(h);
    h.attack({ ty: 10 }); h.step(1); h.step(1);
    assert.equal(uploads(h), before, 'the cue and its frames upload nothing');
    await settled();
    assert.equal(uploads(h), before + 3, 'the load callbacks do');
    const draws = h.gpu.draws.length; h.step(1);
    assert.equal(h.gpu.draws.length - draws, 12);
  });
  // Diagnostics reach the app's real output (agents-connection rule 7).
  const reach = async (h, app, code, act) => {
    const metric = 'odin_fx_' + code.replaceAll('-', '_'), rows = () => app.fxRecords().filter(row => row[1] === metric);
    await act();
    const sent = rows();
    assert.ok(sent.length > 0, `${code} reaches playerWebObservability`);
    assert.deepEqual([sent[0][0], sent[0][2], sent[0][3]], ['BROWSER_RENDER_HEALTH', 1, 'count']);
    assert.ok(sent[0][4].detail !== undefined, 'with its detail');
    assert.equal(new Set(sent.map(row => row[4].detail)).size, sent.length, 'each cause once');
    await act();
    assert.equal(new Set(rows().map(row => row[4].detail)).size, rows().length, 'recurring causes are not sent again');
    const delivered = app.telemetry.deliver().filter(result => result.metric === metric);
    assert.ok(delivered.length > 0, 'it reaches the server'); // The page's queue keeps its newest 64; this act also records per-hit audio diagnostics.
    assert.deepEqual(delivered.filter(result => !result.ok), [], 'and the real ingest accepts it');
  };
  for (const [code, [options, act]] of Object.entries({
    'evict': [{}, async h => { for (let round = 0; round < 3; round++) { for (let n = 0; n < 12; n++) h.attack({ ty: 10 }); h.step(1); await settled(); h.step(1); } }],
    'asset-load': [{ loadImage: () => Promise.reject(new Error('fixture')) }, async h => { h.attack(); h.step(1); await settled(); h.attack(); h.step(1); await settled(); }],
    'texture-budget': [{ preheat: [], data: customData({ 1100: [sprite({ file: 'a.tga' })], 1101: [sprite({ file: 'b.tga' })], 1102: [sprite({ file: 'c.tga' })] },
      { 'data/texture/a.tga': '/f/a.png', 'data/texture/b.tga': '/f/b.png', 'data/texture/c.tga': '/f/c.png' }), loadImage: bigImage },
    async h => { for (const id of [1100, 1101, 1102]) h.eye.effect(id, 20); await settled(); h.step(1); }],
    'asset-cap': [(() => { const a = strData(900, 'p', 64), b = strData(901, 'q', 64), c = strData(902, 'r', 64); return { numbers: false, data: customData({ ...a.effect, ...b.effect, ...c.effect }, { ...a.assets, ...b.assets, ...c.assets }), loadJson: url => [a, b, c].find(item => Object.values(item.assets).includes(url)).json, loadImage: () => new Promise(() => {}) }; })(),
      async h => { for (const id of [900, 901, 902]) { h.eye.effect(id, 20); await settled(); } }],
    'missing-asset': [{}, async h => { const id = Number(realData.missing[0].refs[0].split('/')[0]); h.eye.effect(id, 20); h.eye.effect(id, 20); await settled(); }],
    'webgl2': [{ webgl: false }, async h => { h.attack({ ty: 10 }); h.step(1); await settled(); }],
  })) behavior(`FX real app forwards ${code} to observability once`, async mount => {
    const h = mount(Object.assign({}, options, { open: false })), app = attachOdinApp(h);
    h.eye.open(false); h.step(1); await settled();
    await reach(h, app, code, () => act(h));
  });
  behavior('FX a diagnostic is sent once however often it recurs, and the dedupe is bounded', async mount => {
    const effects = {};
    for (let id = 0; id < 130; id++) effects[2000 + id] = [{ type: 'STR', file: `none${id}`, texturePath: 'unit/' }];
    const h = mount({ numbers: false, data: customData(effects) });
    for (let n = 0; n < 5; n++) h.eye.effect(2000, 20);
    assert.equal(failCode(h, 'missing-str').length, 1);
    for (let id = 2000; id < 2130; id++) h.eye.effect(id, 20);
    assert.equal(failCode(h, 'missing-str').length, 130);
    h.eye.effect(2129, 20);
    assert.equal(failCode(h, 'missing-str').length, 130, 'recent ones stay deduped');
    h.eye.effect(2000, 20);
    assert.equal(failCode(h, 'missing-str').length, 131, 'the set holds 128: the oldest was forgotten');
  });
  behavior('FX a diagnostic can report again after the eye reopens', async mount => {
    const effects = { 2000: [{ type: 'STR', file: 'none', texturePath: 'unit/' }] };
    const h = mount({ numbers: false, data: customData(effects) });
    h.eye.effect(2000, 20); h.eye.effect(2000, 20);
    assert.equal(failCode(h, 'missing-str').length, 1);
    h.eye.close(); h.eye.open(false); h.step(1);
    h.eye.effect(2000, 20);
    assert.equal(failCode(h, 'missing-str').length, 2);
  });
  // Context loss only pauses (Renderer/Renderer.js:190-197).
  behavior('FX a context already lost when the eye resumes only pauses and restored brings FX back', async mount => {
    const h = mount({ preheat: 'product' }), gl = h.gpu.gl, keep = { createShader: gl.createShader, isContextLost: gl.isContextLost };
    h.document.visibilityState = 'hidden'; h.listeners.get('visibilitychange')?.();
    gl.isContextLost = () => true; gl.createShader = () => null; // WebGL: a lost context hands out null
    h.document.visibilityState = 'visible'; h.listeners.get('visibilitychange')?.();
    assert.equal(h.stats().enabled, true, 'not turned off');
    assert.deepEqual(failCode(h, 'webgl2'), [], 'not reported as unsupported');
    const canvas = h.fxCanvas();
    canvas.fire('webglcontextlost', { preventDefault() {} });
    assert.equal(h.stats().enabled, false, 'paused while lost');
    Object.assign(gl, keep);
    canvas.fire('webglcontextrestored');
    assert.equal(h.stats().enabled, true); assert.equal(h.stats().gl.programs, 1);
    await settled();
    h.attack({ ty: 10 }); h.step(1); h.step(1);
    assert.equal(h.gpu.draws.length, 12);
  });
  behavior('FX a real shader failure on a live context still turns FX off', async mount => {
    const h = mount({ open: false }), gl = h.gpu.gl;
    gl.createShader = () => null;
    h.eye.open(false); h.step(1);
    assert.equal(h.stats().enabled, false);
    assert.equal(failCode(h, 'webgl2').length, 1);
    assert.equal(h.eye.isOpen(), true);
  });
  behavior('FX a load answered while the context is already lost uploads nothing', async mount => {
    const held = deferred(), h = mount({ preheat: [], data: customData({ 900: [sprite()] }), loadImage: () => held.promise }), gl = h.gpu.gl;
    h.eye.effect(900, 20); await settled();
    gl.isContextLost = () => true; gl.createTexture = () => { throw new Error('must not be called'); };
    held.resolve(image('late')); await settled();
    assert.equal(h.stats().gl.textures, 0);
    assert.deepEqual(failCode(h, 'texture'), []);
  });
  // M58 cells. Existing features never depend on FX loading.
  // Q3: a number is a quad drawn by odin-fx-gl.mjs (its own instance and context). drawn: false is the one page that has no such script.
  async function everythingElseWorks(h, { drawn = true } = {}) {
    const kinds = kind => h.cues.filter(cue => cue.kind === kind).length;
    const shown = () => h.eyeNumbers().filter(number => number.style.visibility === '').length;
    const before = { cues: h.cues.length, numbers: h.eyeNumbers().length, sounds: h.sounds.length, motions: kinds('motion'), swings: kinds('sound') };
    h.attack({ ty: 10 }); h.step(1); await settled(); h.step(1);
    assert.ok(h.cues.length > before.cues, 'cues still flow');
    assert.equal(kinds('motion'), before.motions + 1, 'the attack action still flows');
    assert.equal(kinds('sound'), before.swings + 1, 'the attack sound still flows');
    assert.ok(h.eyeNumbers().length > before.numbers, 'numbers still appear');
    assert.equal(shown() > 0, drawn, 'and are drawn in their own GL layer');
    assert.equal(h.eye.state().running, true);
    return before;
  }
  behavior('FX a preheat that fails leaves cues, the attack, numbers and sound working', async mount => {
    const h = mount({ attackSound: true, preheat: 'product', loadImage: () => Promise.reject(new Error('fixture')) });
    await settled(); h.step(1);
    const before = await everythingElseWorks(h);
    assert.equal(h.sounds.length, before.sounds + 1, 'the sound does not depend on the texture');
    assert.equal(h.stats().active, 0, 'the effect is skipped');
    assert.equal(failCode(h, 'asset-load').length, 3);
  });
  behavior('FX a STR whose JSON fails leaves after one frame, not at the five second cap, and the rest works', async mount => {
    const f = strFixture(), h = mount({ attackSound: true, data: f.data, loadJson: () => Promise.reject(new Error('fixture')) });
    assert.equal(h.eye.effect(900, 20), 1);
    await settled(); h.step(1);
    assert.equal(h.stats().active, 0);
    assert.equal(failCode(h, 'asset-load').length, 1); assert.equal(failCode(h, 'missing-str').length, 1);
    await everythingElseWorks(h);
  });
  behavior('FX a STR texture that fails retires its effect and the rest works', async mount => {
    const f = strFixture(), h = mount({ attackSound: true, data: f.data, loadJson: () => f.json, loadImage: url => url.endsWith('a.png') ? Promise.reject(new Error('fixture')) : image(url) });
    assert.equal(h.eye.effect(900, 20), 1);
    await settled(); await settled(); h.step(100);
    assert.equal(h.stats().active, 0);
    assert.equal(failCode(h, 'asset-load').length, 1);
    await everythingElseWorks(h);
  });
  for (const script of ['roOdinFxData', 'roOdinFxGl', 'roOdinFxEngine']) behavior(`FX page without ${script} still opens the eye and plays the attack`, async (mount, t) => {
    const keep = globalThis[script];
    delete globalThis[script];
    t.after(() => { globalThis[script] = keep; });
    const h = mount({ attackSound: true, preheat: 'product' });
    assert.equal(h.eye.isOpen(), true);
    await everythingElseWorks(h, { drawn: script !== 'roOdinFxGl' });
    assert.equal(h.stats().active, 0); assert.equal(h.gpu.draws.length, 0);
  });
  // Invalidation points of the review's MAJOR-6.
  behavior('FX reopening after many frames preheats again', async mount => {
    const h = mount({ preheat: 'product' });
    await settled();
    for (let n = 0; n < 40; n++) h.step(1);
    h.eye.close(); assertBalanced(h);
    h.eye.open(false); await settled();
    assert.equal(h.gpu.resources.Texture.created, 6, 'three more uploads');
    assert.equal(h.stats().gl.textures, 3);
  });
  behavior('FX closing during an idle sweep lets the next session sweep again', async mount => {
    const h = mount({ preheat: [] });
    const crit = async () => { h.attack({ ty: 10 }); h.step(1); await settled(); h.step(1); h.step(300); };
    await crit();
    h.step(10000); // a sweep is scheduled and has not run
    h.eye.close(); // its chunk returns early and must not leave the sweep marked as running
    h.eye.open(false); h.step(1);
    await crit();
    assert.equal(h.stats().gl.textures, 3);
    for (let n = 0; n < 4; n++) { h.step(10000); h.drainIdle(); }
    assert.equal(h.stats().gl.textures, 0, 'the second session still reclaims');
  });
  behavior('FX reopening starts the sweep clock over', async mount => {
    const h = mount({ preheat: [] });
    h.step(1);
    h.eye.close(); h.step(60000);
    h.eye.open(false); h.step(1);
    assert.equal(h.idleOnce(), 0, 'no sweep right after opening');
    h.step(9000); assert.equal(h.idleOnce(), 0);
    h.step(1000); assert.equal(h.idleOnce(), 1, 'one sweep after the interval');
  });
  // Caps that had no test (MAJOR-7).
  behavior('FX a texture over the instance cap fails that effect and diagnoses once', async mount => {
    const f = strData(900, 't', 65), h = mount({ data: customData(f.effect, f.assets), loadJson: () => f.json, loadImage: () => new Promise(() => {}) });
    h.eye.effect(900, 20); await settled(); h.step(1);
    assert.equal(h.stats().active, 0); assert.equal(failCode(h, 'texture-cap').length, 1);
    assert.equal(h.stats().assetReferences, 0, 'its references are released');
  });
  behavior('FX a layer count over the cap fails that effect and diagnoses once', async mount => {
    const f = strData(900, 'l', 1, 65), h = mount({ data: customData(f.effect, f.assets), loadJson: () => f.json });
    h.eye.effect(900, 20); await settled(); h.step(1);
    assert.equal(h.stats().active, 0); assert.equal(failCode(h, 'layer-cap').length, 1);
  });
  behavior('FX a cache full of referenced assets reports asset-cap and fails only the newcomer', async mount => {
    const a = strData(900, 'p', 64), b = strData(901, 'q', 64), c = strData(902, 'r', 64);
    const h = mount({ numbers: false, data: customData({ ...a.effect, ...b.effect, ...c.effect }, { ...a.assets, ...b.assets, ...c.assets }),
      loadJson: url => [a, b, c].find(item => Object.values(item.assets).includes(url)).json, loadImage: () => new Promise(() => {}) });
    for (const id of [900, 901, 902]) { assert.equal(h.eye.effect(id, 20), 1); await settled(); h.step(1); }
    assert.ok(failCode(h, 'asset-cap').length > 0);
    assert.ok(h.stats().assets <= 128);
    assert.equal(h.stats().effects.filter(effect => effect.effectId === 900).length, 1, 'the first STR is untouched');
    assert.equal(h.stats().effects.filter(effect => effect.effectId === 902).length, 0, 'the newcomer did not fit');
  });
  behavior('FX duplicate is capped at 999 per descriptor', async mount => {
    const h = mount({ numbers: false, data: customData({ 900: [sprite({ duplicate: 2000, timeBetweenDupli: 1, duration: 4000 })] }) });
    h.eye.effect(900, 20);
    assert.equal(h.stats().active, 96);
    assert.equal(h.stats().dropped, 903, '999 made, 96 kept');
  });
  behavior('FX a texture larger than the whole budget evicts nothing', async mount => {
    const huge = url => url.includes('huge') ? { ...image(url), width: 4096, height: 2048 } : image(url);
    const h = mount({ preheat: [], numbers: false, loadImage: huge, data: customData({ 900: [sprite({ duration: 3 })], 901: [sprite({ file: 'huge.tga' })] }, { 'data/texture/huge.tga': '/fixture/huge.png' }) });
    h.eye.effect(900, 20); await settled(); h.step(1); h.step(3);
    h.eye.effect(901, 20); await settled();
    assert.equal(h.stats().evicted, 0); assert.equal(h.stats().gl.textures, 1);
    assert.equal(failCode(h, 'texture-budget').length, 1);
  });
  behavior('FX a refused upload spends its attempts like a failed load', async mount => {
    let requests = 0;
    const huge = url => { requests++; return { ...image(url), width: 4096, height: 2048 }; };
    const h = mount({ preheat: [], numbers: false, loadImage: huge, data: customData({ 900: [sprite({ duration: 3 })] }) });
    for (let n = 0; n < 6; n++) { h.eye.effect(900, 20); await settled(); h.step(1); h.step(3); for (let w = 0; w < 7; w++) { h.step(10000); h.drainIdle(); } }
    assert.equal(requests, 3);
    assert.equal(failCode(h, 'asset-load-exhausted').length, 1); assert.deepEqual(failCode(h, 'asset-load'), [], 'the load itself did not fail');
  });
  behavior('FX a pending or unattached texture in use cannot be evicted by a later upload', async mount => {
    const data = customData({ 1100: [sprite({ file: 'a.tga', duration: 1000 })], 1101: [sprite({ file: 'b.tga', duration: 1000 })], 1102: [sprite({ file: 'c.tga', duration: 1000 })] },
      { 'data/texture/a.tga': '/fixture/a.png', 'data/texture/b.tga': '/fixture/b.png', 'data/texture/c.tga': '/fixture/c.png' });
    const h = mount({ preheat: [], numbers: false, data, loadImage: bigImage });
    for (const id of [1100, 1101, 1102]) h.eye.effect(id, 20);
    await settled(); // no frame yet: a and b are referenced by effects that have not attached
    assert.equal(h.stats().evicted, 0);
    assert.equal(failCode(h, 'texture-budget').length, 1);
    h.step(1);
    assert.equal(h.gpu.draws.length, 2);
  });
  // STR fallbacks (Effects/StrEffect.js:278-296).
  behavior('FX a STR that fails moves to its next fallback and only then is removed', async mount => {
    const { json } = strFixture(), requests = [];
    const assets = { 'data/texture/effect/first.str': '/fixture/first.json', 'data/texture/effect/other/second.str': '/fixture/second.json', 'data/texture/a.tga': '/fixture/a.png', 'data/texture/b.tga': '/fixture/b.png' };
    const second = { bindings: [{ texturePath: 'other/', str: json.bindings[0].str }] };
    const data = customData({ 900: [{ type: 'STR', file: 'first', fallback: ['other/second'], texturePath: 'unit/', attachedEntity: true }] }, assets);
    const h = mount({ data, loadJson: url => { requests.push(url); return url.endsWith('first.json') ? Promise.reject(new Error('fixture')) : second; } });
    assert.equal(h.eye.effect(900, 20), 1);
    await settled();
    assert.deepEqual(requests, ['/fixture/first.json', '/fixture/second.json'], 'the fallback is asked without waiting for a frame');
    await settled(); h.step(100);
    assert.equal(h.stats().active, 1, 'it plays from the fallback'); assert.ok(h.gpu.draws.length > 0);
    assert.deepEqual(failCode(h, 'missing-str'), []);
    h.step(1000);
    assert.equal(h.eye.effect(900, 20), 1, 'the kept failure goes straight to the fallback');
    await settled(); h.step(1);
    assert.equal(h.stats().active, 1);
    assert.deepEqual(requests, ['/fixture/first.json', '/fixture/second.json']);
  });
  behavior('FX a STR out of fallbacks is removed with one diagnostic', async mount => {
    const assets = { 'data/texture/effect/first.str': '/fixture/first.json', 'data/texture/effect/other/second.str': '/fixture/second.json' };
    const data = customData({ 900: [{ type: 'STR', file: 'first', fallback: ['other/second'], texturePath: 'unit/' }] }, assets), requests = [];
    const h = mount({ data, loadJson: url => { requests.push(url); return Promise.reject(new Error('fixture')); } });
    h.eye.effect(900, 20); await settled(); await settled(); h.step(1);
    assert.equal(requests.length, 2);
    assert.equal(h.stats().active, 0); assert.equal(h.stats().assetReferences, 0);
    assert.equal(failCode(h, 'missing-str').length, 1);
  });
  // Isolation (MINOR-1).
  behavior('FX a GL exception stops FX, not the eye, and reopening recovers', async mount => {
    const h = mount({ preheat: 'product' }), gl = h.gpu.gl, keep = gl.drawArrays;
    await settled();
    h.attack({ ty: 10 }); h.step(1);
    gl.drawArrays = () => { throw new Error('fixture gl'); };
    const frames = h.eye.state().frames;
    assert.doesNotThrow(() => h.step(1));
    assert.equal(h.eye.state().running, true, 'the eye keeps its rAF');
    h.step(1); assert.ok(h.eye.state().frames > frames, 'frames keep coming');
    assert.deepEqual(failCode(h, 'frame-error'), [['frame-error', 'fixture gl']]);
    assert.equal(h.stats().active, 0);
    gl.drawArrays = keep;
    h.attack({ ty: 10 }); h.step(1); await settled(); h.step(1);
    assert.equal(h.stats().active, 0, 'FX stays off until the eye next opens');
    assert.ok(h.eyeNumbers().filter(number => number.style.visibility === '').length > 0, 'numbers keep coming');
    h.eye.close(); assertBalanced(h);
    h.eye.open(false); await settled(); h.step(1);
    const draws = h.gpu.draws.length;
    h.attack({ ty: 10 }); h.step(1); h.step(1);
    assert.equal(h.gpu.draws.length - draws, 12);
  });
  behavior('FX a cue that throws keeps the rest of its batch', async mount => {
    const h = mount(), fixtureCue = h.eye.onCombatCue;
    let thrown = 0;
    h.eye.onCombatCue = cue => { if (cue.eventId === 'a' && cue.kind === 'hit') { thrown++; throw new Error('fixture cue'); } return fixtureCue(cue); };
    h.attack({}, 'a'); h.attack({}, 'b');
    assert.doesNotThrow(() => h.step(1));
    assert.equal(thrown, 1);
    const later = h.cues.filter(cue => cue.eventId === 'b').map(cue => cue.kind);
    assert.ok(later.includes('hit'), 'the same batch still delivered the next event');
    assert.deepEqual(h.stats().effects.map(effect => effect.effectId), [0, 0, 0, 0], 'and its effect started');
  });
  behavior('FX a broken engine in the cue path does not reach the timeline', async mount => {
    const h = mount();
    assert.doesNotThrow(() => h.eye.onCombatCue({ kind: 'hit', eventId: 'x', damage: 1, facts: { get tk() { throw new Error('fixture facts'); } } }));
    assert.deepEqual(failCode(h, 'frame-error'), [['frame-error', 'fixture facts']]);
  });
  behavior('FX a STR layer without a texture list is refused without a rejection', async mount => {
    const f = strFixture(), rejections = [], on = error => rejections.push(error.message);
    process.on('unhandledRejection', on);
    try {
      const bad = { bindings: [{ texturePath: 'unit/', str: { fps: 10, maxKey: 10, layernum: 1, layers: [{ texcnt: 1 }] } }] };
      const h = mount({ data: f.data, loadJson: () => bad });
      h.eye.effect(900, 20); await settled(); await settled(); h.step(1);
      assert.equal(h.stats().active, 0); assert.equal(failCode(h, 'str-binding').length, 1);
      assert.doesNotThrow(() => h.eye.effect(900, 20));
      assert.deepEqual(rejections, []);
    } finally { process.off('unhandledRejection', on); }
  });
  behavior('FX an effect whose texture is unknown still schedules its sound', async mount => {
    const h = mount({ numbers: false, data: customData({ 900: [sprite({ file: 'nope.tga', wav: 'effect/ef_hit2' })] }) });
    assert.equal(h.eye.effect(900, 20), 0);
    assert.equal(h.sounds.length, 1, 'RBL Renderer/EffectManager.js:725-741 does not look at textures');
    assert.equal(h.sounds[0].valid(), true);
  });
  behavior('FX a cue reaching a hidden eye starts no effect', async mount => {
    const h = mount({ numbers: false }), real = h.eye.onCombatCue;
    let hit = null;
    h.eye.onCombatCue = cue => { if (cue.kind === 'hit') hit = cue; return real(cue); };
    h.attack({}, 'a'); h.step(1);
    assert.ok(hit); assert.ok(h.stats().active > 0);
    h.document.visibilityState = 'hidden'; h.listeners.get('visibilitychange')?.();
    assert.equal(h.stats().active, 0);
    real({ ...hit, eventId: 'late' });
    assert.equal(h.stats().active, 0);
  });
  behavior('FX a resume during the closing animation keeps the layer hidden', async mount => {
    const h = mount(), c = h.fxCanvas();
    h.eye.close(); assert.equal(c.hidden, true);
    h.listeners.get('visibilitychange')?.(); // prepare() shows every layer; the closing frames must hide this one again
    h.step(1);
    assert.equal(c.hidden, true);
    assert.equal(h.stats().active, 0);
  });
  // Resources of a closed eye (MINOR-3).
  behavior('FX a page that never opens the eye holds no WebGL2 context', async mount => {
    const h = mount({ open: false });
    assert.equal(h.fxCanvas(), undefined);
    assert.equal(h.stats().enabled, false);
    h.eye.open(false);
    assert.ok(h.fxCanvas()); assert.equal(h.stats().enabled, true);
  });
  for (const boundary of ['close', 'hidden']) behavior(`FX ${boundary} shrinks the layer's drawing buffer and reopening sizes it again`, async mount => {
    const h = mount({ preheat: 'product' }), c = h.fxCanvas(), size = [c.width, c.height];
    assert.ok(size[0] > 1);
    if (boundary === 'close') h.eye.close(); else { h.document.visibilityState = 'hidden'; h.listeners.get('visibilitychange')?.(); }
    assert.deepEqual([c.width, c.height], [1, 1]);
    if (boundary === 'close') h.eye.open(false); else { h.document.visibilityState = 'visible'; h.listeners.get('visibilitychange')?.(); }
    assert.deepEqual([c.width, c.height], size);
  });
  behavior('FX context loss keeps the layer size for the restored frames', async mount => {
    const h = mount({ preheat: 'product' }), c = h.fxCanvas(), size = [c.width, c.height];
    c.fire('webglcontextlost', { preventDefault() {} });
    assert.deepEqual([c.width, c.height], size);
  });
}
