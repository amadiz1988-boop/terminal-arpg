// G8L-211 asset L4 rbl-audio-context: Legacy's SoundManager makes its OWN AudioContext on its first play (Audio/SoundManager.js:42-62 getContext) and drops every sound
// while that context is not running ("Autoplay not unlocked yet: drop the sound rather than replay it late", :140-143). On iOS a context made outside a gesture stays
// suspended until the next tap, so the first sounds after the eye opens (the attack sound) are lost. The page already holds a context its gesture unlocked
// (app.js unlockAudio, :3588-3603). The stage must hand Legacy that one: createRblStage({ audioContext }) -> SoundManager plays through it.
// Expected values come from the platform rule, not from our code: WebKit/iOS "a context made outside a user gesture starts suspended; resume() needs a gesture"
// (WebKit AudioContext autoplay restriction), and Legacy's own drop rule above. `fake` models exactly that rule (deterministic, any engine); `real` runs the real
// AudioContext of Chromium (autoplay-policy=user-gesture-required) and of WebKit when installed, at 390x844, and records state + start() counts as evidence.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import test from 'node:test';
import { chromium, webkit } from 'playwright';

const DASH = join(import.meta.dirname, '..', 'ops/ro-stack/dashboard');
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript' };

// 0.05 s of 8 kHz 8-bit mono silence: a wav any engine decodes.
const WAV = (() => { const n = 400, b = Buffer.alloc(44 + n, 0x80); b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40); return b; })();

const PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><body><button id="open" style="width:300px;height:80px">open</button><script type="module">
const out = window.__out = { done: false };
const mode = new URLSearchParams(location.search).get('m');
const tick = ms => new Promise(ok => setTimeout(ok, ms));
const until = async (test, ms = 3000) => { const t0 = performance.now(); while (!test()) { if (performance.now() - t0 > ms) return false; await tick(20); } return true; };
try {
  const made = [], starts = [];
  let gesture = false;
  if (mode.startsWith('fake') || mode === 'nullprovider') {
    // iOS rule: a context made outside a gesture is suspended; resume() only takes effect inside a gesture. Nothing else is modelled.
    window.AudioContext = window.webkitAudioContext = class {
      constructor() { this.state = gesture ? 'running' : 'suspended'; this.destination = {}; this.id = made.length; made.push(this); }
      resume() { if (gesture) this.state = 'running'; return Promise.resolve(); }
      decodeAudioData(data, ok) { const buffer = { duration: 0.05 }; ok?.(buffer); return Promise.resolve(buffer); }
      createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} }; }
      createBufferSource() { const ctx = this; return { connect() {}, start() { starts.push(ctx.id); }, stop() {}, set onended(v) {} }; }
    };
    if (mode === 'fakewebkit') window.AudioContext = undefined; // an older Safari: only the prefixed name
  } else {
    const Native = window.AudioContext || window.webkitAudioContext;
    if (!Native) { out.noAudioContext = true; out.done = true; window.__ready = true; throw new Error('no AudioContext in this engine'); } // Playwright's WebKit for Windows has none
    window.AudioContext = window.webkitAudioContext = class extends Native { constructor(...a) { super(...a); made.push(this); } };
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...a) { starts.push(made.indexOf(this.context)); return start.apply(this, a); };
  }
  const original = [window.AudioContext];
  const [{ createRblStage }, { default: SoundManager }, { default: Client }] = await Promise.all(['/odin-rbl-stage.mjs', '/vendor/rbl/Audio/SoundManager.js', '/vendor/rbl/Core/Client.js'].map(url => import(url)));
  Client.loadFile = (name, ok) => ok('/ro/client/rbl/' + name); // the tree's wav, as Legacy asks it (SoundManager.js:75)
  // The page's open click: unlockAudio(true) makes and resumes the page's context inside the gesture (app.js:3598-3602).
  let page = null;
  const pageContext = () => page ??= new (window.AudioContext || window.webkitAudioContext)();
  const unlock = () => { gesture = true; const ctx = pageContext(); if (ctx.state !== 'running') ctx.resume().catch(() => {}); gesture = false; };
  document.getElementById('open').addEventListener('click', unlock);
  out.opened = new Promise(ok => document.getElementById('open').addEventListener('click', () => ok(true), { once: true }));
  window.__ready = true;
  await out.opened; delete out.opened;
  await tick(100);
  out.pageStateAfterOpen = page.state;
  // The eye opens: the stage is made with the page's context. No gesture is going on now (the next tap is far away).
  const stage = createRblStage({ scope: { maps: [], jobs: [0], sexes: [0, 1], hairs: [0] }, audioContext: mode === 'nullprovider' ? () => null : () => pageContext() });
  stage.syncVolume?.();
  SoundManager.volume = 1;
  SoundManager.play('attack_sword.wav'); // the first attack sound after opening
  out.played = await until(() => starts.length > 0, mode === 'fake' ? 800 : 3000);
  out.contexts = made.length;
  out.starts = [...starts];
  out.pageState = page.state;
  out.states = made.map(c => c.state);
  // A second attack sound (the same file inside C_SAME_SOUND_DELAY is Legacy's own throttle, so another name).
  await tick(150);
  SoundManager.play('attack_bow.wav');
  await until(() => starts.length > 1, 800);
  out.startsAfterSecond = [...starts];
  out.stateAtEnd = made.map(c => c.state);
  out.restored = window.AudioContext === original[0];
} catch (error) { if (!out.noAudioContext) out.error = String(error?.stack ?? error); }
out.done = true;
</script>`;

function makeServer(stageSource) {
  return createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
    if (url.pathname.startsWith('/ro/client/rbl/')) { res.writeHead(200, { 'content-type': 'audio/wav' }); res.end(WAV); return; }
    if (stageSource !== undefined && url.pathname === `/${stageSource.file}`) { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(stageSource.text); return; }
    const file = resolve(DASH, `.${decodeURIComponent(url.pathname)}`);
    if (!file.startsWith(DASH) || !TYPES[extname(file)]) { res.writeHead(404); res.end(); return; }
    try { const body = readFileSync(file); res.writeHead(200, { 'content-type': TYPES[extname(file)] }); res.end(body); } catch { res.writeHead(404); res.end(); }
  });
}

async function run(engine, mode, stageSource, args = []) {
  const server = makeServer(stageSource);
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
  const browser = await engine.launch({ headless: true, args });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: engine === chromium, hasTouch: true });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/?m=${mode}`);
    await page.waitForFunction(() => window.__ready, null, { timeout: 60000 });
    if (!(await page.evaluate(() => window.__out?.noAudioContext))) await page.tap('#open'); // a real touch: the user's open click
    const out = await (await page.waitForFunction(() => window.__out?.done && window.__out, null, { timeout: 60000 })).jsonValue();
    return { out, errors };
  } finally { await browser.close(); await new Promise(ok => server.close(ok)); }
}

// The rule: after the eye opens, the first attack sound plays, through the page's one unlocked context, and no second context is made.
function check(out, errors) {
  assert.equal(out.error, undefined, out.error);
  assert.deepEqual(errors, []);
  assert.equal(out.pageStateAfterOpen, 'running', 'the page\'s context is unlocked by the open click');
  assert.equal(out.played, true, 'the first attack sound after opening plays (start() was called)');
  assert.deepEqual(out.starts, [0], 'it played on the page\'s context (id 0)');
  assert.equal(out.contexts, 1, 'Legacy made no context of its own');
  assert.deepEqual(out.startsAfterSecond, [0, 0], 'the next sound too');
}

// Deterministic gate (red on main: Legacy's own context is made outside a gesture, stays suspended, and drops the sound). Every variant has its mutants below.
const FAKE_ARGS = ['--autoplay-policy=no-user-gesture-required'];
function checkFake(out, errors) { check(out, errors); assert.equal(out.restored, true, 'window.AudioContext is given back after the call'); }
// No page context (the page has no Web Audio): Legacy's own handling, no crash.
function checkNull(out, errors) {
  assert.equal(out.error, undefined, out.error);
  assert.deepEqual(errors, []);
  assert.equal(out.contexts, 2, 'the open-click page context plus the one Legacy makes itself');
  assert.deepEqual(out.starts, [], 'Legacy own context is suspended: dropped as before, with no error');
  assert.equal(out.restored, true);
}
const SCENARIOS = { fake: checkFake, fakewebkit: checkFake, nullprovider: checkNull };
void test('fake iOS autoplay rule: the first attack sound after the eye opens plays through the unlocked page context (also with only webkitAudioContext; no page context = Legacy as it was)', { timeout: 300000 }, async () => {
  for (const [mode, checker] of Object.entries(SCENARIOS)) {
    const r = await run(chromium, mode, undefined, FAKE_ARGS);
    checker(r.out, r.errors);
  }
});

// Real engines at 390x844: evidence (state + start() counts); the rule is the same. Chromium keeps user activation after the tap, so only the counts can differ there.
for (const { name, engine, args } of [{ name: 'chromium', engine: chromium, args: ['--autoplay-policy=user-gesture-required'] }, { name: 'webkit', engine: webkit, args: [] }]) {
  void test(`real ${name} 390x844: first attack sound after opening plays on the page's context`, { timeout: 300000 }, async t => {
    let result;
    try { result = await run(engine, 'real', undefined, args); } catch (error) { t.skip(`${name} unavailable: ${String(error.message).split('\n')[0]}`); return; }
    if (result.out.noAudioContext) { t.skip(`${name}: this engine build has no AudioContext`); return; }
    console.log(`EVIDENCE ${name}: ${JSON.stringify(result.out)}`);
    check(result.out, result.errors);
  });
}

// Mutants: the stage with one line changed must turn its scenario red (anchors are asserted so a renamed line fails loudly).
const MUTANTS = {
  stageOwnContext: ['  if (audioContext) shareAudioContext(SoundManager, audioContext);', '  if (false) shareAudioContext(SoundManager, audioContext);', 'fake', 'odin-rbl-stage.mjs'], // back to Legacy's own context
  noRestore: ['finally { globalThis.AudioContext = was; }', 'finally { }', 'fake'],
  noNullGuard: ['    if (!context) return Reflect.apply(play, this, args);', '', 'nullprovider'],
  providerIgnored: ['const context = sharedContext?.();', 'const context = null;', 'fake'],
};
void test('mutants: each line of the glue is needed', { timeout: 900000 }, async () => {
  for (const [name, [from, to, mode, file = 'odin-rbl-sound-guard.mjs']] of Object.entries(MUTANTS)) { const source = readFileSync(join(DASH, file), 'utf8');
    assert.equal(source.split(from).length, 2, `mutation anchor ${name}`);
    const r = await run(chromium, mode, { file, text: source.replace(from, () => to) }, FAKE_ARGS);
    assert.throws(() => SCENARIOS[mode](r.out, r.errors), `mutant ${name} must fail`);
  }
});
