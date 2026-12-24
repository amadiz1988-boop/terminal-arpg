// BBOnline extracted geometry/UV/material playback. Private payloads stay outside source Git.
import {applySoundVolume} from './audio-prefs.mjs';
import {readResponseJson} from './http-read.mjs';
export const BB_ASSET_ROOT = '/ro/client/effects/bbonline-card-synthesis/';
export const BB_LOOP = '100035_Sta_UI_Gamble';
export const BB_END = '100036_Sta_UI_Gamble_End';
export const BB_FPS = 30; // Extractor-preview setting; original game speed remains unverified.
let assetsPromise, sound, endSound, audioPrime = Promise.resolve();
const soundOwners = new WeakMap();
const ownsSound = (audio, owner) => soundOwners.get(audio)?.owner === owner;
function claimSound(audio, owner) {
  const previous = soundOwners.get(audio);
  if (previous?.owner === owner) return;
  previous?.release?.();
  soundOwners.set(audio, {owner});
}
// Trigger when an outgoing card first crosses the fixed frame's edge, in either direction.
// Comparing both samples with the movement direction avoids a false tick merely on reversal.
export function cardExitCrossed(previous, current) {
  if (current.offset > previous.offset) return Math.floor((current.offset - current.clearance) / current.step) > Math.floor((previous.offset - previous.clearance) / previous.step);
  if (current.offset < previous.offset) return Math.ceil((current.offset + current.clearance) / current.step) < Math.ceil((previous.offset + previous.clearance) / previous.step);
  return false;
}
// In all 31 extracted end frames, ray vertices use V=0.4457..0.4467;
// the 288 frame vertices use V=0.5021..0.5023. Keep the original frame geometry.
export function stretchEndRay(vertex) {
  if (vertex[5] >= 0.49) return vertex;
  const x = Math.max(-0.0445, Math.min(vertex[0], 0.0445)), y = Math.max(-0.0595, Math.min(vertex[1], 0.0595));
  return [x + (vertex[0] - x) * 1.45, y + (vertex[1] - y) * 1.45, ...vertex.slice(2)];
}

function getSound() {
  if (!sound) {
    sound = new Audio(BB_ASSET_ROOT + 'audio/EFF32-high-kept-650Hz.wav');
    sound.loop = false; sound.preload = 'auto'; applySoundVolume(sound, 0.65);
    sound.dataset.effect = 'reel';
  }
  return sound;
}
function getEndSound() {
  if (!endSound) { endSound = new Audio(BB_ASSET_ROOT + 'audio/EFF33.MP3'); endSound.preload = 'auto'; endSound.dataset.effect = 'ending'; }
  applySoundVolume(endSound, 0.8);
  return endSound;
}
// Called during the existing confirmation click so subsequent playback can use the same element.
export function primeCardSynthesisSound() {
  audioPrime = Promise.all([getSound(), getEndSound()].map(a => {
    const owner = {}; claimSound(a, owner);
    const volume = a.volume; a.volume = 0;
    return new Promise(resolve => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true; clearTimeout(timer);
        if (ownsSound(a, owner)) {a.pause(); a.currentTime = 0; a.volume = volume;}
        resolve();
      };
      const timer = setTimeout(finish, 12000);
      soundOwners.get(a).release = finish;
      Promise.resolve().then(() => {if (!settled && ownsSound(a, owner)) return a.play();}).then(() => {
        if (settled) {if (ownsSound(a, owner)) a.pause(); return;}
        finish();
      }, finish);
    });
  }));
}
export function selectBBEffects(data) {
  const effects = [BB_LOOP, BB_END].map(name => data.effects.find(e => e.name === name));
  if (effects.some(e => !e) || effects[0].frames !== 119 || effects[0].meshes !== 2 || !effects[0].loop ||
      effects[1].frames !== 31 || effects[1].meshes !== 1 || effects[1].loop) throw Error('BB_CARD_EFFECT_SCHEMA');
  const resources = {}, materials = {}, textures = {};
  for (const e of effects) {
    for (let m = 0; m < e.meshes; m++) {
      const ii = e.references.ApKeyIndex[m], mi = e.references.ApKeyMaterial[m], mat = data.materials[mi];
      if (!mat || !data.resources[ii]) throw Error('BB_CARD_EFFECT_RESOURCE');
      const texture = data.textures[mat.texIndex];
      if (!texture || !['textures/BLACK_BLACK.png', 'textures/CHEETAH_CAST_COLOR.png', 'textures/BEAR_BALL_A_COLOR.png'].includes(texture.url)) throw Error('BB_CARD_EFFECT_TEXTURE');
      materials[mi] = mat; textures[mat.texIndex] = texture; resources[ii] = data.resources[ii];
      for (let f = 0; f < e.frames; f++) {
        const vi = e.references.ApKeyVertex[f * e.meshes + m];
        if (!data.resources[vi]) throw Error('BB_CARD_EFFECT_FRAME');
        resources[vi] = data.resources[vi];
      }
    }
  }
  return {effects, resources, materials, textures};
}
export function prepareCardSynthesisEffects() {
  if (!assetsPromise) assetsPromise = readResponseJson(fetch, BB_ASSET_ROOT + 'assets.json', {
    decode: async (response, signal) => {
      if (!response.ok) throw Error('BB_CARD_EFFECT_ASSETS_UNAVAILABLE');
      const data = selectBBEffects(await response.json()), images = {};
      if (signal.aborted) throw Error('BB_CARD_EFFECT_CANCELLED');
      await Promise.all(Object.entries(data.textures).map(async ([id, t]) => {
        const img = new Image(), cancel = () => { img.src = ''; };
        img.decoding = 'async'; img.src = BB_ASSET_ROOT + t.url;
        signal.addEventListener('abort', cancel, {once: true});
        try { await img.decode(); if (!signal.aborted) images[id] = img; }
        finally { signal.removeEventListener('abort', cancel); }
      }));
      return {data, images};
    },
  }).then(({data}) => data).catch(error => { assetsPromise = null; throw error; });
  return assetsPromise;
}

// A lane's end animation completes only after the final frame has been displayed for its interval.
export class EffectTimeline {
  constructor(effect, now = 0) { this.effect = effect; this.elapsed = 0; this.previous = now; this.finished = false; }
  advance(now) {
    this.elapsed += Math.max(0, Math.min(now - this.previous, 100)); this.previous = now;
    const position = Math.floor(this.elapsed * BB_FPS / 1000);
    this.finished = !this.effect.loop && position >= this.effect.frames;
    return this.effect.loop ? position % this.effect.frames : Math.min(position, this.effect.frames - 1);
  }
}

export class BBCardEffects {
  constructor(host, onAudioBlocked = () => {}) {
    this.host = host; this.onAudioBlocked = onAudioBlocked; this.lanes = []; this.buffers = new Map(); this.textures = new Map();
    this.ready = Promise.all([prepareCardSynthesisEffects(), audioPrime]).then(([assets]) => { if (!this.disposed) this.init(assets); }).catch(error => { this.dispose(); throw error; });
  }
  init({data, images}) {
    this.data = data;
    const canvas = this.canvas = document.createElement('canvas'); canvas.className = 'csr-bb-effects'; canvas.setAttribute('aria-hidden', 'true');
    const gl = this.gl = canvas.getContext('webgl', {alpha: true, premultipliedAlpha: false});
    if (!gl) throw Error('BB_CARD_EFFECT_WEBGL_UNAVAILABLE');
    const shader = (type, code) => {
      const s = gl.createShader(type); gl.shaderSource(s, code); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { gl.deleteShader(s); throw Error('BB_CARD_EFFECT_SHADER'); }
      return s;
    };
    const program = this.program = gl.createProgram();
    const shaders = [shader(gl.VERTEX_SHADER, `attribute vec3 pos;attribute vec4 color;attribute vec2 uv;
      uniform vec2 viewport;uniform vec2 center;uniform vec2 scale;varying vec4 col;varying vec2 tex;
      void main(){gl_Position=vec4((center.x+pos.x*scale.x)*2.0/viewport.x-1.0,1.0-(center.y-pos.y*scale.y)*2.0/viewport.y,0.0,1.0);col=color;tex=uv;}`),
      shader(gl.FRAGMENT_SHADER, 'precision mediump float;varying vec4 col;varying vec2 tex;uniform sampler2D image;uniform float brightness;void main(){gl_FragColor=texture2D(image,tex)*col;gl_FragColor.rgb*=brightness;}')];
    shaders.forEach(s => gl.attachShader(program, s)); gl.linkProgram(program); shaders.forEach(s => gl.deleteShader(s));
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error('BB_CARD_EFFECT_PROGRAM');
    gl.useProgram(program); gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.enable(gl.BLEND);
    this.locations = Object.fromEntries(['viewport', 'center', 'scale', 'brightness'].map(n => [n, gl.getUniformLocation(program, n)]));
    this.attributes = [['pos', 3, 0], ['color', 4, 12], ['uv', 2, 28]].map(([n, size, offset]) => [gl.getAttribLocation(program, n), size, offset]);
    const endFrames = new Set(Object.values(data.effects[1].references.ApKeyVertex));
    for (const [id, r] of Object.entries(data.resources)) {
      const b = gl.createBuffer(); this.buffers.set(id, b);
      if (r.kind === 'vertices') {
        const vertices = endFrames.has(id) ? r.values.map(stretchEndRay) : r.values;
        const values = vertices.flatMap(p => [p[0], p[1], p[2], ((p[3] >>> 16) & 255) / 255, ((p[3] >>> 8) & 255) / 255,
          (p[3] & 255) / 255, ((p[3] >>> 24) & 255) / 255, p[4], p[5]]);
        gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(values), gl.STATIC_DRAW);
      } else { gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(r.values), gl.STATIC_DRAW); }
    }
    for (const [id, img] of Object.entries(images)) {
      const t = gl.createTexture(); this.textures.set(id, t); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    this.host.append(canvas);
  }
  start(markers) {
    if (this.disposed) return;
    const now = performance.now();
    this.lanes = markers.map(target => ({target, motion: target.readCardMotion(), timeline: new EffectTimeline(this.data.effects[0], now)}));
    this.audio = getSound(); claimSound(this.audio, this);
    this.audio.hidden = true; this.audio.dataset.triggers = '0'; this.host.append(this.audio);
    this.tick(now);
  }
  resetLane(index) { const lane = this.lanes[index]; if (lane) lane.motion = lane.target.readCardMotion(); }
  playSound() {
    if (this.endingAudio && !this.endFinished && !this.disposed) {
      if (ownsSound(this.endingAudio, this)) this.endingAudio.play().catch(() => { if (!this.disposed && ownsSound(this.endingAudio, this)) this.onAudioBlocked(); });
      return;
    }
    if (this.disposed || !this.lanes.some(l => l.timeline.effect.loop) || this.audio && !ownsSound(this.audio, this)) return;
    this.audio = getSound(); claimSound(this.audio, this);
    this.audio.pause(); this.audio.loop = false; applySoundVolume(this.audio, 0.65); this.audio.currentTime = 0;
    this.audio.dataset.triggers = String(Number(this.audio.dataset.triggers || 0) + 1);
    this.audio.hidden = true; this.host.append(this.audio);
    this.audio.play().then(() => { if (this.disposed || !this.lanes.some(l => l.timeline.effect.loop)) this.stopSound(); })
      .catch(() => { if (!this.disposed && ownsSound(this.audio, this) && this.lanes.some(l => l.timeline.effect.loop)) this.onAudioBlocked(); });
  }
  stopSound() { if (this.audio && ownsSound(this.audio, this)) { this.audio.pause(); this.audio.currentTime = 0; } }
  playEnding() {
    this.endingAudio = getEndSound(); claimSound(this.endingAudio, this); this.endingAudio.currentTime = 0;
    this.endingAudio.hidden = true; this.host.append(this.endingAudio);
    const completed = new Promise(resolve => { this.resolveEnd = resolve; });
    const finish = () => {
      if (this.endFinished) return;
      this.endFinished = true; clearTimeout(this.endTimer);
      if (ownsSound(this.endingAudio, this)) {
        this.endingAudio.pause(); this.endingAudio.onended = null; this.endingAudio.onerror = null;
      }
      this.resolveEnd?.(); this.resolveEnd = null;
    };
    this.endTimer = setTimeout(finish, 12000);
    this.endingAudio.onended = finish;
    this.endingAudio.onerror = () => { if (!this.disposed && ownsSound(this.endingAudio, this)) this.onAudioBlocked(); finish(); };
    this.playSound(); return completed;
  }
  land(index, target) {
    const lane = this.lanes[index];
    if (!lane || this.disposed) return Promise.resolve();
    if (lane.completion) return lane.completion;
    lane.target = target; lane.timeline = new EffectTimeline(this.data.effects[1], performance.now());
    const rays = new Promise(resolve => { lane.resolve = resolve; });
    if (!this.lanes.some(l => l.timeline.effect.loop)) {
      this.stopSound(); lane.completion = Promise.all([rays, this.playEnding()]);
    } else lane.completion = rays;
    return lane.completion;
  }
  tick(now) {
    if (this.disposed) return;
    const gl = this.gl, rect = this.host.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.round(rect.width * dpr), height = Math.round(rect.height * dpr);
    if (this.canvas.width !== width || this.canvas.height !== height) { this.canvas.width = width; this.canvas.height = height; }
    gl.viewport(0, 0, width, height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.useProgram(this.program);
    gl.uniform2f(this.locations.viewport, rect.width, rect.height);
    const visible = []; let crossed = false;
    for (const lane of this.lanes) {
      const frame = lane.timeline.advance(now), effect = lane.timeline.effect;
      if (lane.timeline.finished) { lane.resolve?.(); lane.resolve = null; continue; }
      if (effect.loop) {
        const motion = lane.target.readCardMotion();
        if (cardExitCrossed(lane.motion, motion)) crossed = true;
        lane.motion = motion;
      }
      const r = lane.target.getBoundingClientRect();
      gl.uniform2f(this.locations.center, r.left + r.width / 2 - rect.left, r.top + r.height / 2 - rect.top);
      // The extractor's reference card is 0.089 x 0.119 world units. Map its frame onto the current DOM card.
      const ending = effect.name === BB_END;
      gl.uniform2f(this.locations.scale, r.width / 0.089, r.height / 0.119);
      gl.uniform1f(this.locations.brightness, ending ? 1.8 : 1);
      for (let m = 0; m < effect.meshes; m++) {
        const refs = effect.references, vi = refs.ApKeyVertex[frame * effect.meshes + m], ii = refs.ApKeyIndex[m], mat = this.data.materials[refs.ApKeyMaterial[m]];
        gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers.get(vi));
        for (const [loc, size, offset] of this.attributes) { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 36, offset); }
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.buffers.get(ii)); gl.bindTexture(gl.TEXTURE_2D, this.textures.get(mat.texIndex));
        gl.blendFunc(gl.SRC_ALPHA, (mat.flag0 & 32) ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
        gl.drawElements(gl.TRIANGLES, this.data.resources[ii].values.length, gl.UNSIGNED_SHORT, 0);
      }
      visible.push(`${effect.name}:${frame}`);
    }
    // One shared one-shot per rendered crossing, even if several batch lanes cross together.
    // Restarting the same sample prevents overlapping audio from accumulating during a fast run.
    if (crossed) this.playSound();
    this.canvas.dataset.frames = visible.join(',');
    this.raf = requestAnimationFrame(t => this.tick(t));
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true; cancelAnimationFrame(this.raf); clearTimeout(this.endTimer); this.stopSound();
    if (this.endingAudio && ownsSound(this.endingAudio, this)) { this.endingAudio.pause(); this.endingAudio.onended = null; this.endingAudio.onerror = null; }
    this.resolveEnd?.(); this.resolveEnd = null;
    for (const lane of this.lanes) { lane.resolve?.(); lane.resolve = null; }
    if (this.gl) {
      for (const b of this.buffers.values()) this.gl.deleteBuffer(b);
      for (const t of this.textures.values()) this.gl.deleteTexture(t);
      if (this.program) this.gl.deleteProgram(this.program);
      this.gl.getExtension?.('WEBGL_lose_context')?.loseContext();
    }
    this.canvas?.remove(); this.buffers.clear(); this.textures.clear();
  }
}
