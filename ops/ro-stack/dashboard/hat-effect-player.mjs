// Hat effect (STR) player for the paper doll. Ported from roBrowserLegacy 43c73a2235919acb26cdc383827c372b024bee82
// (GPL-3.0, see THIRD_PARTY_NOTICES.md): Loaders/Str.js (key fields), Renderer/Effects/StrEffect.js (calculateAnimation,
// the attachment clock/blank-frame handling of render(), the attachment branch of layout(), renderAnimation's corners,
// D3DBLEND) and StrEffect.vs/.fs (corner turn, discard). Only the projection changed: the paper doll is a 2D canvas, so
// the spherical billboard (always facing the camera, 1 STR px = 1/35 world unit) becomes a 2D origin + scale.
//
// Input is a W0 RFX1 meta object (file values: angle before /(1024/360), color before /255) and its textures as
// straight RGBA (RTX1, magenta already removed). Nothing here fetches or decodes the store; that is W2 wiring.

const RAW_ANGLE = 1024 / 360; // Str.js:125
const PIXEL_TO_WORLD_Z = 1.0 / 5.0; // StrEffect.js:103
const DELAY = 22;

// StrEffect.js:556-568 (D3DBLEND[n] = gl.X) as WebGL enum values. 12 and 13 have no entry upstream either.
export const D3DBLEND = Object.freeze({
  1: 0x0000, 2: 0x0001, 3: 0x0300, 4: 0x0301, 5: 0x0302, 6: 0x0303, 7: 0x0304, 8: 0x0305,
  9: 0x0306, 10: 0x0307, 11: 0x0308, 14: 0x8001, 15: 0x8004,
});
const GL = { ZERO: 0x0000, ONE: 0x0001, SRC_COLOR: 0x0300, ONE_MINUS_SRC_COLOR: 0x0301, SRC_ALPHA: 0x0302, ONE_MINUS_SRC_ALPHA: 0x0303,
  DST_ALPHA: 0x0304, ONE_MINUS_DST_ALPHA: 0x0305, SRC_ALPHA_SATURATE: 0x0308, CONSTANT_COLOR: 0x8001, ONE_MINUS_CONSTANT_ALPHA: 0x8004 };

// Str.js:97-135 field by field, from one RFX1 key row (pos/uv/xy/color live in Float32Array there, so here too).
function keyFromRow(r) {
  return {
    frame: r[0], type: r[1], pos: new Float32Array([r[2], r[3]]), uv: new Float32Array(r.slice(4, 12)), xy: new Float32Array(r.slice(12, 20)),
    aniframe: r[20], anitype: r[21], delay: r[DELAY] ?? Infinity, angle: r[23] / RAW_ANGLE,
    color: new Float32Array([r[24] / 255.0, r[25] / 255.0, r[26] / 255.0, r[27] / 255.0]),
    srcalpha: r[28], destalpha: r[29], mtpreset: r[30],
  };
}

/** The loader-shaped STR (Str.js) for an RFX1 meta; `textures[i]` of a layer indexes meta.textures. */
export function strFromRfx(meta) {
  const layers = meta.layers.map(l => ({ texcnt: l.t.length, textures: l.t.slice(), anikeynum: l.k.length, animations: l.k.map(keyFromRow) }));
  return { fps: meta.fps, maxKey: meta.maxKey, layernum: layers.length, layers };
}

export function createAnim() {
  return { frame: 0, type: 0, aniframe: 0, anitype: 0, srcalpha: 1, destalpha: 1, mtpreset: 0, delay: 0.0, angle: 0.0,
    color: new Float32Array(4), pos: new Float32Array(2), uv: new Float32Array(8), xy: new Float32Array(8) };
}

// StrEffect.js:122-137
function copyAnim(src) {
  return { type: src.type, aniframe: src.aniframe, anitype: src.anitype, srcalpha: src.srcalpha, destalpha: src.destalpha, mtpreset: src.mtpreset,
    delay: src.delay, angle: src.angle, color: new Float32Array(src.color), pos: new Float32Array(src.pos), uv: new Float32Array(src.uv), xy: new Float32Array(src.xy) };
}

/** StrEffect.js:146-251 calculateAnimation: the key state of one layer at a (fractional) key index. */
export function calculateAnimation(layer, keyIndex, result) {
  let lastFrame = 0, lastSource = 0, fromId = -1, toId = -1;
  const animations = layer.animations;
  for (let i = 0; i < layer.anikeynum; ++i) {
    if (animations[i].frame <= keyIndex) {
      if (animations[i].type === 0) fromId = i;
      if (animations[i].type === 1) toId = i;
    }
    lastFrame = Math.max(lastFrame, animations[i].frame);
    if (animations[i].type === 0) lastSource = Math.max(lastSource, animations[i].frame);
  }
  // Nothing to render
  if (fromId < 0 || (toId < 0 && lastFrame < keyIndex)) return false;

  const from = animations[fromId], to = animations[toId];
  const delta = keyIndex - from.frame;
  result.srcalpha = from.srcalpha;
  result.destalpha = from.destalpha;

  // Static frame (or frame that can't be updated)
  if (toId !== fromId + 1 || to.frame !== from.frame) {
    // No other source
    if (to && lastSource <= from.frame) return false;
    result.angle = from.angle;
    result.aniframe = from.aniframe;
    result.color.set(from.color);
    result.pos.set(from.pos);
    result.uv.set(from.uv);
    result.xy.set(from.xy);
    return true;
  }

  // Morph animation: source + delta x elapsed keys
  for (let i = 0; i < 4; i++) result.color[i] = from.color[i] + to.color[i] * delta;
  for (let i = 0; i < 8; i++) result.uv[i] = from.uv[i] + to.uv[i] * delta;
  for (let i = 0; i < 8; i++) result.xy[i] = from.xy[i] + to.xy[i] * delta;
  result.angle = from.angle + to.angle * delta;
  result.pos[0] = from.pos[0] + to.pos[0] * delta;
  result.pos[1] = from.pos[1] + to.pos[1] * delta;

  switch (to.anitype) {
    default: result.aniframe = 0; break; // bug fix
    case 1: result.aniframe = from.aniframe + to.aniframe * delta; break; // normal
    case 2: result.aniframe = Math.min(from.aniframe + to.delay * delta, layer.texcnt - 1); break; // stop at end
    case 3: result.aniframe = (from.aniframe + to.delay * delta) % layer.texcnt; break; // repeat
    case 4: result.aniframe = (from.aniframe - to.delay * delta) % layer.texcnt; break; // play reverse infinitely
  }
  return true;
}

/**
 * One hat effect as roBrowser attaches it to an entity (EntityAttachments.js:86-104, EffectManager.js:1574-1583):
 * persistent (repeat), owner-attached, xOffset = hatEffectPosX, yOffset = hatEffectPos, entity size 5x5 by default.
 * `frame(tick)` is StrEffect.render for that case and returns the draws in order, one per drawn layer.
 */
export class HatEffect {
  constructor(str, { startTick, xOffset = 0, yOffset = 0, xSize = 5, ySize = 5 }) {
    this.str = str; this.startTick = startTick; this.xOffset = xOffset; this.yOffset = yOffset; this.xSize = xSize; this.ySize = ySize;
    this.anim = createAnim();
    this.lastValid = {};
  }

  /** The key index the clock is at (StrEffect.js:346-351). */
  keyIndex(tick) {
    const str = this.str;
    let keyIndex = ((tick - this.startTick) / 1000) * str.fps;
    // Loop persistent effects
    if (str.maxKey) keyIndex = keyIndex % str.maxKey;
    return keyIndex;
  }

  frame(tick) {
    const str = this.str, anim = this.anim, draws = [];
    const keyIndex = this.keyIndex(tick);
    let anyFreshFrame = false;
    for (let i = 0; i < str.layernum; i++) {
      const layer = str.layers[i];
      if (!layer.texcnt) continue;
      if (calculateAnimation(layer, keyIndex, anim)) {
        const material = anim.aniframe | 0;
        if (material >= 0 && material < layer.texcnt) {
          draws.push(this.draw(i, material, anim));
          anyFreshFrame = true;
          // Cache for blank frames
          this.lastValid[i] = { anim: copyAnim(anim), material };
        }
      } else if (this.lastValid[i]) {
        draws.push(this.draw(i, this.lastValid[i].material, this.lastValid[i].anim));
      }
    }
    // Reset the animation when in a blank region to avoid gaps
    if (!anyFreshFrame && str.maxKey > 0) {
      this.startTick = tick;
      this.lastValid = {};
    }
    return draws;
  }

  // renderAnimation (StrEffect.js:486-526) + the attachment branch of layout (:450-455), as uniform values.
  draw(layerIndex, material, animat) {
    const sizeScale = (this.xSize + this.ySize) / 2 / 5;
    const cornerScale = sizeScale * 1;
    // TRIANGLE_STRIP: v0=(xy0,xy4) v1=(xy1,xy5) v2=(xy3,xy7) v3=(xy2,xy6)
    const cornerX = new Float32Array([animat.xy[0] * cornerScale, animat.xy[1] * cornerScale, animat.xy[3] * cornerScale, animat.xy[2] * cornerScale]);
    const cornerY = new Float32Array([animat.xy[4] * cornerScale, animat.xy[5] * cornerScale, animat.xy[7] * cornerScale, animat.xy[6] * cornerScale]);
    const offset = new Float32Array(2);
    // Attachment: center at (320,320), apply offsets, scale with entity; flip Y offset only
    offset[0] = (animat.pos[0] - 320) * 1 + this.xOffset * PIXEL_TO_WORLD_Z * 35 * sizeScale;
    offset[1] = (animat.pos[1] - 320) * 1 - this.yOffset * PIXEL_TO_WORLD_Z * 35 * sizeScale;
    const layer = this.str.layers[layerIndex];
    return { layer: layerIndex, material, texture: layer.textures[material], cornerX, cornerY, offset, verticalBase: 0.0, angle: animat.angle,
      color: new Float32Array(animat.color), src: animat.srcalpha, dst: animat.destalpha };
  }
}

/**
 * The blend roBrowser does on its opaque canvas (blendFunc(D3DBLEND[src], D3DBLEND[dst]), WebGL.js:31 alpha:false so
 * DST_ALPHA = 1), rewritten for a premultiplied transparent layer composited over any backdrop B. Each roBrowser draw is
 * B -> m*B + k with a scalar m; drawing (P, A) with color P' = s*Cs + m*P and A' = m*A + (1 - m) keeps "P + (1-A)*B" equal
 * to the opaque result for every B. Returns blendFuncSeparate factors, or null when m is not a scalar of the source
 * (per-channel or backdrop-dependent), which this layer cannot reproduce.
 */
export function affineBlend(src, dst) {
  const s = D3DBLEND[src], d = D3DBLEND[dst];
  if (s === undefined || d === undefined) return null;
  // On an opaque backbuffer: DST_ALPHA = 1, SRC_ALPHA_SATURATE = min(As, 1 - 1) = 0; blendColor is never set (0,0,0,0).
  const opaque = f => ({ [GL.DST_ALPHA]: GL.ONE, [GL.ONE_MINUS_DST_ALPHA]: GL.ZERO, [GL.SRC_ALPHA_SATURATE]: GL.ZERO,
    [GL.CONSTANT_COLOR]: GL.ZERO, [GL.ONE_MINUS_CONSTANT_ALPHA]: GL.ONE })[f] ?? f;
  const srcRgb = opaque(s), dstRgb = opaque(d);
  if (![GL.ZERO, GL.ONE, GL.SRC_COLOR, GL.ONE_MINUS_SRC_COLOR, GL.SRC_ALPHA, GL.ONE_MINUS_SRC_ALPHA].includes(srcRgb)) return null;
  if (dstRgb === GL.ONE) return [srcRgb, GL.ONE, GL.ZERO, GL.ONE];
  if (dstRgb === GL.ONE_MINUS_SRC_ALPHA) return [srcRgb, GL.ONE_MINUS_SRC_ALPHA, GL.ONE, GL.ONE_MINUS_SRC_ALPHA];
  return null;
}

/** Blend pairs of an STR the layer cannot draw (none in the 39 client STR files: they use 5/6 and 5/7 only). */
export function unsupportedBlends(str) {
  const pairs = new Set();
  for (const layer of str.layers) for (const k of layer.animations) if (k.type === 0 && !affineBlend(k.srcalpha, k.destalpha)) pairs.add(`${k.srcalpha}/${k.destalpha}`);
  return [...pairs];
}

export const toPowerOfTwo = num => Math.pow(2, Math.ceil(Math.log(num) / Math.log(2))); // WebGL.js:176-178

// StrEffect.vs with the camera replaced by a 2D origin/scale (screen px, y down); StrEffect.fs without fog (paper doll has none).
const VERTEX = `#version 300 es
precision highp float;
in vec2 aPosition;
out vec2 vTextureCoord;
uniform vec2 uViewport;
uniform vec2 uOrigin;
uniform float uScale;
uniform float uSpriteAngle;
uniform vec4 uCornerX;
uniform vec4 uCornerY;
uniform vec2 uSpriteOffset;
uniform float uVerticalBase;
void main(void) {
  vTextureCoord = aPosition;
  int corner = int(aPosition.x + aPosition.y * 2.0);
  float r = radians(-uSpriteAngle);
  vec2 p = vec2(uCornerX[corner], -uCornerY[corner]);
  vec2 q = vec2(p.x * cos(r) - p.y * sin(r), p.x * sin(r) + p.y * cos(r));
  q.x += uSpriteOffset.x;
  q.y -= uSpriteOffset.y + uVerticalBase * 35.0;
  vec2 screen = uOrigin + vec2(q.x, -q.y) * uScale;
  gl_Position = vec4(screen.x * 2.0 / uViewport.x - 1.0, 1.0 - screen.y * 2.0 / uViewport.y, 0.0, 1.0);
}`;
const FRAGMENT = `#version 300 es
precision highp float;
in vec2 vTextureCoord;
out vec4 fragColor;
uniform vec4 uSpriteColor;
uniform sampler2D uDiffuse;
void main(void) {
  fragColor = texture(uDiffuse, vTextureCoord.st) * uSpriteColor;
  if (fragColor.a == 0.0 || (fragColor.r == 0.0 && fragColor.g == 0.0 && fragColor.b == 0.0)) {
    discard;
  }
}`;
const UNIFORMS = ['uViewport', 'uOrigin', 'uScale', 'uSpriteAngle', 'uCornerX', 'uCornerY', 'uSpriteOffset', 'uVerticalBase', 'uSpriteColor', 'uDiffuse'];

/**
 * WebGL2 layer for hat effects: a transparent premultiplied canvas stacked over/under the paper doll. `render` draws the
 * effects of one frame, each at its own origin (screen px of the effect's (320,320) anchor) and scale (px per STR px).
 */
export class HatEffectLayer {
  constructor(canvas) {
    const gl = this.gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, depth: false, stencil: false, antialias: true });
    if (!gl) throw Error('HAT_EFFECT_WEBGL2_UNAVAILABLE');
    const shader = (type, code) => {
      const s = gl.createShader(type); gl.shaderSource(s, code); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { gl.deleteShader(s); throw Error('HAT_EFFECT_SHADER'); }
      return s;
    };
    const program = this.program = gl.createProgram();
    const shaders = [shader(gl.VERTEX_SHADER, VERTEX), shader(gl.FRAGMENT_SHADER, FRAGMENT)];
    shaders.forEach(s => gl.attachShader(program, s)); gl.linkProgram(program); shaders.forEach(s => gl.deleteShader(s));
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error('HAT_EFFECT_PROGRAM');
    this.uniform = Object.fromEntries(UNIFORMS.map(n => [n, gl.getUniformLocation(program, n)]));
    // StrEffect.js:549 quad, drawn as a 4-vertex strip
    this.buffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 1.0, 1.0]), gl.STATIC_DRAW);
    this.aPosition = gl.getAttribLocation(program, 'aPosition');
  }

  /** WebGL.js:200-216: the texture is drawn onto a power-of-two canvas, uploaded straight (not premultiplied), LINEAR, no mipmaps. */
  texture({ width, height, data }) {
    const gl = this.gl, image = document.createElement('canvas');
    image.width = width; image.height = height;
    image.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength), width, height), 0, 0);
    const canvas = document.createElement('canvas');
    canvas.width = toPowerOfTwo(width); canvas.height = toPowerOfTwo(height);
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    return texture;
  }

  deleteTexture(texture) { this.gl.deleteTexture(texture); }

  /** items: [{ draws, textures (GL texture per meta texture index), originX, originY, scale }] in drawing order. */
  render(items) {
    const gl = this.gl, u = this.uniform, { width, height } = gl.canvas;
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.program); gl.enable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.enableVertexAttribArray(this.aPosition); gl.vertexAttribPointer(this.aPosition, 2, gl.FLOAT, false, 0, 0);
    gl.activeTexture(gl.TEXTURE0); gl.uniform1i(u.uDiffuse, 0);
    gl.uniform2f(u.uViewport, width, height);
    for (const { draws, textures, originX, originY, scale } of items) {
      gl.uniform2f(u.uOrigin, originX, originY); gl.uniform1f(u.uScale, scale);
      for (const d of draws) {
        const blend = affineBlend(d.src, d.dst);
        if (!blend) throw Error(`HAT_EFFECT_BLEND_UNSUPPORTED ${d.src}/${d.dst}`);
        gl.blendFuncSeparate(blend[0], blend[1], blend[2], blend[3]);
        gl.uniform4fv(u.uCornerX, d.cornerX); gl.uniform4fv(u.uCornerY, d.cornerY);
        gl.uniform4fv(u.uSpriteColor, d.color); gl.uniform2fv(u.uSpriteOffset, d.offset);
        gl.uniform1f(u.uVerticalBase, d.verticalBase); gl.uniform1f(u.uSpriteAngle, d.angle);
        gl.bindTexture(gl.TEXTURE_2D, textures[d.texture]);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
    }
  }

  dispose() {
    const gl = this.gl;
    gl.deleteBuffer(this.buffer); gl.deleteProgram(this.program);
  }
}
