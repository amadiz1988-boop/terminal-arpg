// G8L-211 the Odin eye's full-screen 錄影 records the game's sound (12/06 user: the clip had the picture and no sound), in real Chromium on the real
// sources: odin-fullscreen.mjs as served, and app.js's own pageAudioContext + pageAudioCopy (cut out of app.js as test-g211-odin-rbl-music.mjs does).
// Expected values come from the work order, not the code: the clip has an audio track that holds what the player hears — the map's music (an <audio>
// element at the player's music volume) and a sound effect (a Web Audio source on the page's context, as combat-audio.mjs and Legacy's
// SoundManager.js:164 connect to `destination`) — each at its own level; muted, the clip is silent; after the clip the player still hears both at the
// same level, one path to the speakers (not twice, not cut); a context the browser has suspended is resumed by the 錄影 tap; a recorder that refuses the
// sound still records the picture (錄影 keeps working). A 3 s clip: the recorder's own 1 s chunks are counted (no page timer, no sleep).
// Levels are measured by a Goertzel filter (Hann window) at each source's own frequency: music 440 Hz at 0.5 x volume 0.5 = 0.25, effect 1000 Hz x 0.2.
// Every rule has a mutant below (a source changed in memory, served instead of the file): each must turn a scenario red.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const read = path => readFileSync(join(DASH, path), 'utf8').replaceAll('\r\n', '\n');
const TYPES = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.wav': 'audio/wav' };
const FS = 'odin-fullscreen.mjs', APP = 'app.js';
const MUSIC = { hz: 440, amp: 0.5, volume: 0.5 }, EFFECT = { hz: 1000, gain: 0.2 };
const TOL = 0.25; // lossy codec, window scalloping: ±25 % of the expected level

// 20 s of a 440 Hz sine, 16-bit mono 48 kHz: longer than any scenario (no loop seam inside a measurement).
function tone() {
  const rate = 48000, n = rate * 20, wav = Buffer.alloc(44 + n * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i += 1) wav.writeInt16LE(Math.round(MUSIC.amp * 32767 * Math.sin(2 * Math.PI * MUSIC.hz * i / rate)), 44 + i * 2);
  return wav;
}
const TONE = tone();
// app.js's audio wiring, as it is in the file: from the page context's comment to the end of pageAudioCopy.
function appSlice(app) {
  const from = app.indexOf('// G8L-211 L4: the one AudioContext of the page'), end = app.indexOf('\n}\n', app.indexOf('function pageAudioCopy(')) + 3;
  assert.ok(from >= 0 && end > from, 'app.js has pageAudioContext and pageAudioCopy');
  return `let combatAudioContext = null; const $ = s => document.querySelector(s); const odinMusicAudio = document.getElementById('eyeMusic');\n${app.slice(from, end)}
window.app = { pageAudioContext, pageAudioCopy };`;
}
// The eye's music (Legacy's BGM element, app.js odinMusicAudio) plays; the lobby's #bgm rests (held while the original plays).
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/game-glass.css"></head><body style="margin:0"><main id="game">
<section class="window combat-window" id="win" style="height:400px"><div class="titlebar log-titlebar">LOG</div><div class="console" id="log" style="height:300px">log</div>
<canvas id="c" width="40" height="30"></canvas></section></main><audio id="eyeMusic" loop src="/tone.wav"></audio><audio id="bgm" loop src="/tone.wav"></audio></body></html>`;

let browser;
before(async () => { browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] }); });
after(async () => { await browser?.close(); });

async function run(overrides, script, { refuseSound = false } = {}) {
  const slice = appSlice(overrides[APP] ?? read(APP));
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('http://localhost/**', route => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname.slice(1)) || 'index.html';
    if (path === 'index.html') return route.fulfill({ contentType: 'text/html', body: PAGE });
    if (path === 'tone.wav') return route.fulfill({ contentType: 'audio/wav', body: TONE });
    if (path === 'app-slice.js') return route.fulfill({ contentType: 'text/javascript', body: slice });
    try { return route.fulfill({ contentType: TYPES[extname(path)] ?? 'application/octet-stream', body: overrides[path] ?? readFileSync(join(DASH, path)) }); }
    catch { return route.fulfill({ status: 404, body: '' }); }
  });
  await page.addInitScript(refuse => {
    // The real recorder; the spy keeps its chunks (= the saved file's bytes, odin-fullscreen.mjs new File(chunks)) and the tracks it was given.
    // refuse: a recorder that cannot take an audio track (the platform this must not break).
    window.clip = { chunks: [], stopped: false, audio: 0, video: 0 };
    const Real = window.MediaRecorder;
    window.MediaRecorder = class extends Real {
      constructor(stream, options) {
        if (refuse && stream.getAudioTracks().length) throw new DOMException('no audio here', 'NotSupportedError');
        super(stream, options);
        window.clip = { chunks: [], stopped: false, audio: stream.getAudioTracks().length, video: stream.getVideoTracks().length };
        this.addEventListener('dataavailable', event => { if (event.data.size) window.clip.chunks.push(event.data); });
        this.addEventListener('stop', () => { window.clip.stopped = true; });
      }
    };
    // Where every node sends its sound: the speakers (the context's real AudioDestinationNode) and the clip's copies (MediaStreamAudioDestinationNode).
    const out = window.links = new Map(), [connect, disconnect] = ['connect', 'disconnect'].map(name => Reflect.get(AudioNode.prototype, name));
    AudioNode.prototype.connect = function (target, ...rest) {
      const result = connect.call(this, target, ...rest);
      if (target instanceof AudioNode) { if (!out.has(this)) out.set(this, new Set()); out.get(this).add(target); }
      return result;
    };
    AudioNode.prototype.disconnect = function (...args) {
      const result = disconnect.apply(this, args);
      if (args[0] instanceof AudioNode) out.get(this)?.delete(args[0]); else out.delete(this);
      return result;
    };
    window.wiring = () => {
      const all = [...out.entries()].flatMap(([from, to]) => [...to].map(t => [from, t]));
      return { speakers: all.filter(([, t]) => t instanceof AudioDestinationNode).map(([f]) => f.constructor.name),
        copies: all.filter(([, t]) => t instanceof MediaStreamAudioDestinationNode).length };
    };
    // Level of a frequency in samples: Goertzel with a Hann window, amplitude of the sine.
    window.level = (x, rate, hz) => {
      const k = 2 * Math.cos(2 * Math.PI * hz / rate);
      let s1 = 0, s2 = 0, w = 0;
      for (let i = 0; i < x.length; i += 1) { const h = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (x.length - 1)); w += h; const s0 = x[i] * h + k * s1 - s2; s2 = s1; s1 = s0; }
      return 2 * Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - k * s1 * s2)) / w;
    };
    // What the player hears now: the page's sounds on their way to the speakers (the context's destination as the page code sees it), about 0.6 s.
    window.heard = async () => {
      const c = window.app.pageAudioContext(), a = c.createAnalyser();
      a.fftSize = 32768; c.destination.connect(a);
      const t0 = c.currentTime; await new Promise(resolve => { (function tick() { if (c.currentTime > t0 + 1) resolve(); else requestAnimationFrame(tick); })(); });
      const x = new Float32Array(a.fftSize); a.getFloatTimeDomainData(x); c.destination.disconnect(a);
      return { music: window.level(x, c.sampleRate, 440), effect: window.level(x, c.sampleRate, 1000) };
    };
  }, refuseSound);
  await page.goto('http://localhost/');
  await page.addScriptTag({ url: '/app-slice.js' });
  try { const result = await script(page); assert.deepEqual(errors, [], 'no page errors'); return result; } finally { await ctx.close(); }
}

// The game as the player has it: the eye's music playing at the music volume (muted: the page's mute), an effect on the page's context, full screen open.
async function game(page, { muted = false, suspended = false } = {}) {
  await page.evaluate(async ([music, effect, mute, suspend]) => {
    const eye = document.getElementById('eyeMusic');
    eye.volume = music.volume; eye.muted = mute; await eye.play();
    const c = window.app.pageAudioContext(), osc = c.createOscillator(), gain = c.createGain();
    osc.frequency.value = effect.hz; gain.gain.value = mute ? 0 : effect.gain; // app.js volume(): 0 when muted
    osc.connect(gain); gain.connect(c.destination); osc.start();
    if (c.state !== 'running') await c.resume();
    if (suspend) await c.suspend(); // as iOS leaves it after a call or the app in the background
    const { createOdinFullscreen } = await import('/odin-fullscreen.mjs');
    const w = document.getElementById('win'), canvas = document.getElementById('c'), g = canvas.getContext('2d');
    let n = 0; (function draw() { g.fillStyle = `hsl(${(n += 7) % 360} 60% 50%)`; g.fillRect(0, 0, 40, 30); requestAnimationFrame(draw); })();
    window.fs = createOdinFullscreen({ win: w, canvas: () => canvas, sound: window.app.pageAudioCopy });
    w.classList.add('odin-eye-full'); w.dataset.odinEye = 'open';
  }, [MUSIC, EFFECT, muted, suspended]);
  await page.click('.odin-fs-bar button[aria-label="全螢幕"]');
}
// A 3 s clip: 錄影, three of the recorder's 1 s chunks, 錄影 again; then the clip's sound, decoded, measured over its middle second.
async function clip(page) {
  await page.click('.odin-fs-bar button[aria-label="錄影"]');
  await page.waitForFunction(() => window.clip.chunks.length >= 3, null, { timeout: 20000 });
  await page.click('.odin-fs-bar button[aria-label="錄影"]');
  await page.waitForFunction(() => window.clip.stopped, null, { timeout: 10000 });
  return page.evaluate(async () => {
    const { chunks, audio, video } = window.clip, bytes = await new Blob(chunks).arrayBuffer(), size = bytes.byteLength; // decoding detaches the buffer
    let sound = null;
    try {
      const decoded = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(bytes), x = decoded.getChannelData(0), rate = decoded.sampleRate;
      const mid = x.subarray(Math.floor(rate * 1), Math.floor(rate * 2));
      sound = { seconds: decoded.duration, rms: Math.sqrt(mid.reduce((s, v) => s + v * v, 0) / mid.length), music: window.level(mid, rate, 440), effect: window.level(mid, rate, 1000) };
    } catch { /* no audio track in the file */ }
    return { audio, video, bytes: size, sound, recording: window.fs.recording(), rec: !document.querySelector('.odin-fs-rec').hidden, wiring: window.wiring() };
  });
}
const near = (value, want, what) => assert.ok(Math.abs(value - want) <= want * TOL, `${what}: ${value.toFixed(3)} is not ${want} ±${TOL * 100}%`);

// S1 the clip holds what is heard: music at the player's volume and the effect, each at its level, from a context iOS had suspended (the tap resumes it).
// After it the player still hears both at the same level; the speakers have one way in (the page's sound), the clip's copy is let go.
const withSound = page => run(page.overrides ?? {}, async p => {
  await game(p, { suspended: true });
  const got = await clip(p);
  assert.equal(got.video, 1, 'the picture'); assert.equal(got.audio, 1, 'one audio track');
  assert.ok(got.sound, 'the file has sound'); assert.ok(got.sound.seconds >= 2.5, `a 3 s clip (${got.sound.seconds})`);
  near(got.sound.music, MUSIC.amp * MUSIC.volume, 'clip music'); near(got.sound.effect, EFFECT.gain, 'clip effect');
  const now = await p.evaluate(() => window.heard());
  near(now.music, MUSIC.amp * MUSIC.volume, 'heard music after'); near(now.effect, EFFECT.gain, 'heard effect after');
  assert.deepEqual(got.wiring, { speakers: ['GainNode'], copies: 0 }, 'one way to the speakers, no copy left');
  assert.equal(await p.evaluate(() => document.getElementById('bgm').paused), true, 'the resting lobby music stays out');
  assert.equal(await p.evaluate(() => [...window.links.keys()].filter(n => n instanceof MediaElementAudioSourceNode).length), 1, 'only the playing music joined');
});
// S2 muted (the page's mute): the clip has its audio track and it is silent.
const muted = page => run(page.overrides ?? {}, async p => {
  await game(p, { muted: true });
  const got = await clip(p);
  assert.equal(got.audio, 1, 'one audio track'); assert.ok(got.sound, 'the file has an audio track');
  assert.ok(got.sound.rms < 1e-3, `silent (rms ${got.sound.rms})`);
});
// S3 a recorder that refuses the sound: the picture alone is recorded, 錄影 stays, the copy is let go.
const refused = page => run(page.overrides ?? {}, async p => {
  await game(p);
  const got = await clip(p);
  assert.equal(got.video, 1); assert.equal(got.audio, 0); assert.ok(got.bytes > 0, 'a clip');
  assert.equal(got.recording, false); assert.equal(got.rec, true, '錄影 still there');
  assert.equal(got.wiring.copies, 0, 'no copy left');
}, { refuseSound: true });

test('S1 the clip has the music and the effects the player hears; after it they are heard the same', { timeout: 60000 }, () => withSound({}));
test('S2 muted: the clip is silent', { timeout: 60000 }, () => muted({}));
test('S3 a recorder that refuses sound still records the picture', { timeout: 60000 }, () => refused({}));

const MUTANTS = [
  ['F1 no audio track added', FS, 'for (const track of audio?.stream.getAudioTracks() ?? []) stream.addTrack(track);', '', withSound],
  ['F2 never with sound', FS, 'try { start(true); }', 'try { start(false); }', withSound],
  ['F3 no picture-only retry', FS, 'catch { drop(); start(false); }', 'catch { drop(); throw new Error(); }', refused],
  ['F4 the copy is kept', FS, 'audio?.close(); audio = null;', 'audio = null;', withSound],
  ['A1 sounds go straight to the speakers', APP, "Object.defineProperty(combatAudioContext, 'destination', { value: heard });", '', withSound],
  ['A2 the gain not to the speakers', APP, 'heard.connect(combatAudioContext.destination);', '', withSound],
  ['A3 music not joined', APP, 'if (element && !element.paused) context.createMediaElementSource(element).connect(context.destination);', '', withSound],
  ['A4 music joined, not played on', APP, 'context.createMediaElementSource(element).connect(context.destination);', 'context.createMediaElementSource(element);', withSound],
  ['A5 resting music joined too', APP, 'if (element && !element.paused)', 'if (element)', withSound],
  ['A6 no resume', APP, "if (context.state !== 'running') void context.resume().catch(() => {});", '', withSound],
  ['A7 close cuts the speakers', APP, 'close: () => context.destination.disconnect(copy)', 'close: () => context.destination.disconnect()', withSound],
  ['A8 no copy made', APP, 'context.destination.connect(copy);', '', withSound],
  ['A9 the element\'s own mute bypassed', APP, 'context.createMediaElementSource(element).connect(context.destination);', '(element.muted = false, context.createMediaElementSource(element).connect(context.destination));', muted],
];
test('mutants: each rule, broken, turns a scenario red', { timeout: 600000 }, async () => {
  const survived = [];
  for (const [name, file, from, to, scenario] of MUTANTS) {
    const source = read(file);
    assert.equal(source.split(from).length, 2, `${String(name)}: anchor found once in ${String(file)}`);
    try { await scenario({ overrides: { [file]: source.replace(from, to) } }); survived.push(name); } catch { /* red, as it must be */ }
  }
  assert.deepEqual(survived, [], 'mutants that stayed green');
});
