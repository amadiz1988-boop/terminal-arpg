// G8L-211 沉浸模式 第二期: the sky. RO's maps have nothing beyond their edge, so a level camera shows the clear colour (black). Legacy's own sky
// (Renderer/Effects/Sky.js) is a clear colour and ground-level cloud sprites for the ten maps of WeatherTable.sky (the maps up in the sky); every
// other map is cleared black (Sky.js:53-58). This draws a dome instead, at the step where Legacy draws its sky (MapRenderer.onRender: after the
// ground, before the models): one full-screen triangle at the far plane, depth-tested, so it only fills what the ground left empty and everything
// drawn later (models, sprites, effects) blends over it. No texture: a gradient from the zenith to a hazy horizon, a soft sun, drifting clouds
// (value-noise fbm), and below the horizon the map's fog colour (Legacy's fogparametertable, MapRenderer.fog) as the haze the land fades into.
// The view ray of a pixel comes from Legacy's own matrices: the projection the stage fitted (odin-rbl-stage.mjs fit: scaled and shifted) and the
// rotation of Camera.modelView (Camera.js:536-540, rotateX(height) x rotateY(turn) over the world (x, -altitude, y): up is -y).
const NL = JSON.parse('"\\n"'); // a line break the stage bundler does not fold into a literal one (it would add bundle lines: the line budget)
const VERTEX = [ // one string per line (joined by NL)
  '#version 300 es',
  'in vec2 aPos;',
  'out vec2 vNdc;',
  'void main() { vNdc = aPos; gl_Position = vec4(aPos, 1.0, 1.0); }',
].join(NL);
// CLOUD_CHANCE: how many cells of the sky plane hold a cloud on a clear day (the rest of the way to 1 comes with the cover); CLOUD_SCALE: cells per unit of the plane.
export const CLOUDS = Object.freeze({ chance: 0.78, scale: 2.4 });
const FRAGMENT = [ // one string per line (joined by NL)
  '#version 300 es',
  'precision highp float; precision highp int;',
  `const float CLOUD_CHANCE = ${CLOUDS.chance.toFixed(3)}, CLOUD_SCALE = ${CLOUDS.scale.toFixed(3)};`,
  'in vec2 vNdc;',
  'out vec4 color;',
  'uniform vec4 uRay;      // eye ray = (ndc.x * x + z, ndc.y * y + w, -1)',
  "uniform mat3 uToWorld;  // eye to world: the transpose of the model-view's rotation",
  'uniform float uTime;    // seconds',
  "uniform vec3 uHaze;     // the land's haze (the map's fog colour)",
  'uniform vec3 uSun;      // G8L-211 天氣補齊: toward the sun (world, up is -y); setSkyLook',
  'uniform vec3 uZenith; uniform vec3 uHorizon; // sky colours of this moment (time of day, overcast)',
  'uniform vec4 uLook;     // (cloud cover 0..1, night 0..1, sun visible 0..1, cloud brightness)',
  'uniform vec3 uGlow;     // dusk glow colour near the sun',
  '// G8L-211 天氣補齊 R2: an integer hash (the sin() hash loses its low bits on some GPUs far from the origin: flat blocks with straight edges)',
  'uint hu(uint x) { x ^= x >> 16; x *= 0x7feb352dU; x ^= x >> 15; x *= 0x846ca68bU; x ^= x >> 16; return x; }',
  'float hf(uint x) { return float(hu(x) >> 8) / 16777216.0; }',
  'float hash(vec2 p) { uvec2 q = uvec2(ivec2(floor(p)) + 65536); return hf(q.x * 1597334677U ^ q.y * 3812015801U); }',
  'float noise(vec2 p) {',
  '  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);',
  '  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);',
  '}',
  'float fbm(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + 17.1; a *= 0.5; } return v; }',
  'void main() {',
  '  vec3 d = normalize(uToWorld * vec3(vNdc.x * uRay.x + uRay.z, vNdc.y * uRay.y + uRay.w, -1.0));',
  '  float h = -d.y; // how far above the horizon the ray points (1: straight up)',
  '  vec3 zenith = uZenith, horizon = uHorizon;',
  '  vec3 sky = mix(zenith, horizon, pow(1.0 - clamp(h, 0.0, 1.0), 3.2));',
  '  vec3 sunDir = normalize(uSun);',
  '  float sun = max(dot(d, sunDir), 0.0), moon = max(dot(d, -sunDir), 0.0);',
  '  sky += uGlow * pow(sun, 4.0) * (1.0 - uLook.x * 0.7); // dusk glow around the sun',
  '  sky += vec3(1.0, 0.92, 0.74) * (pow(sun, 90.0) * 0.7 + pow(sun, 7.0) * 0.16) * uLook.z * (1.0 - uLook.x * 0.85);',
  '  vec3 sd = d / max(h, 0.05); vec2 cell = floor(sd.xz * 90.0); float star = step(0.9965, hash(cell)) * smoothstep(0.35, 0.0, length(fract(sd.xz * 90.0) - 0.5));',
  '  sky += vec3(0.9, 0.93, 1.0) * star * uLook.y * (1.0 - uLook.x) * smoothstep(0.05, 0.3, h); // stars on a clear night',
  '  sky += vec3(0.86, 0.9, 1.0) * (smoothstep(0.9993, 0.9996, moon) * 0.9 + pow(moon, 60.0) * 0.12) * uLook.y * (1.0 - uLook.x * 0.8); // the moon: opposite the sun (odin-gfx.mjs sunL at night)',
  '  // R2 (中控 12/10: a cloud must be a puff with its own edge, never a band or a straight cut): clouds are puffs on a sky plane, one or none per',
  '  // cell, each a row of round lumps (widest in the middle) with an fbm fringe; every lump stays inside the 3x3 cells looked at, so nothing is cut.',
  '  vec2 uv = d.xz / (max(h, 0.0) + 0.14) * CLOUD_SCALE + vec2(uTime * 0.011, uTime * 0.004);',
  '  float chance = CLOUD_CHANCE + (1.0 - CLOUD_CHANCE) * uLook.x, field = 0.0, shade = 0.0; vec2 cc = floor(uv);',
  '  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {',
  '    vec2 c = cc + vec2(float(i), float(j)); uvec2 cq = uvec2(ivec2(c) + 65536); uint s = hu(cq.x * 1597334677U ^ cq.y * 3812015801U);',
  '    if (hf(s) > chance) continue;',
  '    vec2 ctr = c + 0.5 + (vec2(hf(s + 1U), hf(s + 2U)) - 0.5) * 0.3; float len = 0.22 + 0.14 * hf(s + 3U) + 0.1 * uLook.x, r0 = 0.22 + 0.06 * hf(s + 4U) + 0.04 * uLook.x;',
  '    for (int k = 0; k < 5; k++) {',
  '      float x = (float(k) - 2.0) / 2.0, r = r0 * (1.0 - 0.35 * x * x) * (0.85 + 0.3 * hf(s + 5U + uint(k)));',
  '      vec2 b = ctr + vec2(x * len, ((hf(s + 9U + uint(k)) - 0.5) * 0.4 - 0.45 * (1.0 - x * x)) * r0), e = (uv - b) / r; // the middle lumps sit higher: a heap, not a bar',
  '      float w = exp(-2.0 * dot(e, e)); field += w; shade += w * clamp(0.5 - e.y * 0.5, 0.0, 1.0); // lumps add up (a smooth union: no seam where two meet); shade: 1 at the lump top',
  '    }',
  '  }',
  '  shade /= max(field, 1e-4); float dens = field - 0.3; // a lump alone ends at |e| = 0.78; far from every lump the field is ~0: no cloud',
  '  float fringe = fbm(uv * 5.0 + 3.7) - 0.5, cover = smoothstep(0.0, 0.3, dens + fringe * 0.9 * smoothstep(0.03, 0.2, field)) * smoothstep(0.015, 0.16, h) * (1.0 - 0.55 * uLook.y); // the fringe only roughens a lump edge (never cloud on its own); thinner at night',
  '  float lit = clamp(0.3 + 0.6 * shade + 0.5 * clamp(dens, 0.0, 0.6) + 0.3 * fringe, 0.0, 1.0);',
  '  vec3 cloud = mix(mix(vec3(0.66, 0.71, 0.82), zenith, 0.3) * uLook.w, vec3(1.0, 0.99, 0.97) * uLook.w + uGlow * (0.8 + 0.6 * pow(sun, 2.0)), lit); // shaded side takes the sky, the lit side the dusk glow (pink-orange, not brown)',
  '  sky = mix(sky, cloud, cover * 0.95);',
  '  vec3 land = mix(mix(horizon, uHaze, 0.35), uHaze, smoothstep(0.0, -0.22, h));',
  '  color = vec4(h >= 0.0 ? sky : land * (1.0 - 0.7 * uLook.y), 1.0); // the haze darkens at night',
  '}',
].join(NL);
export const SKY_SHADERS = Object.freeze({ vertex: VERTEX, fragment: FRAGMENT }); // G8L-211 天氣補齊 R2: the tests compile and draw them in a real WebGL2
export const DEFAULT_HAZE = Object.freeze([0.62, 0.74, 0.80]); // a map with no fog row: a pale day haze
// G8L-211 天氣補齊：這一刻的天空（odin-gfx.mjs 每秒依台北時刻與天氣算一次，odin-gfx-weather.mjs skyLook）。沒有畫面增強時＝原本的晴天藍天白雲。
export const DEFAULT_LOOK = Object.freeze({ sun: Object.freeze([0.55, -0.42, 0.62]), zenith: Object.freeze([0.17, 0.43, 0.86]), horizon: Object.freeze([0.74, 0.87, 0.98]), cover: 0, night: 0, sunVisible: 1, cloud: 1, glow: Object.freeze([0, 0, 0]) });
let look = DEFAULT_LOOK;
export function setSkyLook(next) { look = next ?? DEFAULT_LOOK; }
export const skyLook = () => look;

export function createSky() {
  let program = null, vao = null, uniforms = null, failed = false;
  const toWorld = new Float32Array(9);
  function build(gl) {
    const shader = (type, source) => { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    program = gl.createProgram();
    gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX)); gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    uniforms = Object.fromEntries(['uRay', 'uToWorld', 'uTime', 'uHaze', 'uSun', 'uZenith', 'uHorizon', 'uLook', 'uGlow'].map(name => [name, gl.getUniformLocation(program, name)]));
    vao = gl.createVertexArray(); // its own vertex array: Legacy's renderers keep their attributes on the default one
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); // one triangle over the screen
    const at = gl.getAttribLocation(program, 'aPos');
    gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
  }
  return {
    // Inside MapRenderer.onRender, where Legacy draws its sky. Legacy's state (Renderer.js:179-182: depth test LEQUAL, blending) is left as found.
    draw(gl, modelView, projection, tick, haze = DEFAULT_HAZE) {
      if (failed || typeof gl.createVertexArray !== 'function') return;
      try { if (!program) build(gl); } catch (error) { failed = true; globalThis.console?.warn?.('Odin sky unavailable', error); return; }
      for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) toWorld[col * 3 + row] = modelView[row * 4 + col];
      gl.useProgram(program);
      gl.uniform4f(uniforms.uRay, 1 / projection[0], 1 / projection[5], projection[8] / projection[0], projection[9] / projection[5]);
      gl.uniformMatrix3fv(uniforms.uToWorld, false, toWorld);
      gl.uniform1f(uniforms.uTime, (tick % 3600000) / 1000);
      gl.uniform3f(uniforms.uHaze, haze[0], haze[1], haze[2]);
      gl.uniform3f(uniforms.uSun, ...look.sun); gl.uniform3f(uniforms.uZenith, ...look.zenith); gl.uniform3f(uniforms.uHorizon, ...look.horizon);
      gl.uniform4f(uniforms.uLook, look.cover, look.night, look.sunVisible, look.cloud); gl.uniform3f(uniforms.uGlow, ...look.glow);
      gl.depthMask(false);
      gl.bindVertexArray(vao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
      gl.depthMask(true);
    },
  };
}
