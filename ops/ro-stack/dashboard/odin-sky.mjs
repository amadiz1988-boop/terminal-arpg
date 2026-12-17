// G8L-211 沉浸模式 第二期: the sky. RO's maps have nothing beyond their edge, so a level camera shows the clear colour (black). Legacy's own sky
// (Renderer/Effects/Sky.js) is a clear colour and ground-level cloud sprites for the ten maps of WeatherTable.sky (the maps up in the sky); every
// other map is cleared black (Sky.js:53-58). This draws a dome instead, at the step where Legacy draws its sky (MapRenderer.onRender: after the
// ground, before the models): one full-screen triangle at the far plane, depth-tested, so it only fills what the ground left empty and everything
// drawn later (models, sprites, effects) blends over it. G8L-211 照片天空（使用者 12/17「天空很假」「想要擬真寫實的天空」）: above the horizon a
// real sky photo (Poly Haven CC0 equirectangular panoramas, the upper half: v 0 = zenith, 1 = horizon), one or two of them blended by the weather and
// time of day of setSkyLook; under it, or while no photo is there (not yet loaded, failed), the gradient with the drawn sun, stars and moon (no drawn
// clouds any more). Below the horizon the map's fog colour (Legacy's fogparametertable, MapRenderer.fog) as the haze the land fades into, starting
// from the sky's own colour at the horizon (no seam).
// The view ray of a pixel comes from Legacy's own matrices: the projection the stage fitted (odin-rbl-stage.mjs fit: scaled and shifted) and the
// rotation of Camera.modelView (Camera.js:536-540, rotateX(height) x rotateY(turn) over the world (x, -altitude, y): up is -y).
const NL = JSON.parse('"\\n"'); // a line break the stage bundler does not fold into a literal one (it would add bundle lines: the line budget)
const VERTEX = [ // one string per line (joined by NL)
  '#version 300 es',
  'in vec2 aPos;',
  'out vec2 vNdc;',
  'void main() { vNdc = aPos; gl_Position = vec4(aPos, 1.0, 1.0); }',
].join(NL);
const FRAGMENT = [ // one string per line (joined by NL)
  '#version 300 es',
  'precision highp float; precision highp int;',
  'in vec2 vNdc;',
  'out vec4 color;',
  'uniform vec4 uRay;      // eye ray = (ndc.x * x + z, ndc.y * y + w, -1)',
  "uniform mat3 uToWorld;  // eye to world: the transpose of the model-view's rotation",
  "uniform vec3 uHaze;     // the land's haze (the map's fog colour)",
  'uniform vec3 uSun;      // G8L-211 天氣補齊: toward the sun (world, up is -y); setSkyLook',
  'uniform vec3 uZenith; uniform vec3 uHorizon; // sky colours of this moment (time of day, overcast)',
  'uniform vec4 uLook;     // (cloud cover 0..1, night 0..1, sun visible 0..1, cloud brightness)',
  'uniform vec3 uGlow;     // dusk glow colour near the sun',
  'uniform sampler2D uPhotoA; uniform sampler2D uPhotoB; // 照片天空: the two panoramas (wrap S repeat: the 0/1 edge of u is one seamless ring)',
  'uniform vec4 uMix;      // (weight of A, weight of B, u offset of A, u offset of B); 1 - A - B: the gradient',
  'uniform vec3 uGainA; uniform vec3 uGainB; // each photo darkened for the night',
  'uint hu(uint x) { x ^= x >> 16; x *= 0x7feb352dU; x ^= x >> 15; x *= 0x846ca68bU; x ^= x >> 16; return x; }',
  'float hash(vec2 p) { uvec2 q = uvec2(ivec2(floor(p)) + 65536); return float(hu(q.x * 1597334677U ^ q.y * 3812015801U) >> 8) / 16777216.0; }',
  'vec3 sky(vec3 d, float h) { // h >= 0',
  '  vec3 base = mix(uZenith, uHorizon, pow(1.0 - h, 3.2));',
  '  vec3 sunDir = normalize(uSun);',
  '  float sun = max(dot(d, sunDir), 0.0), moon = max(dot(d, -sunDir), 0.0);',
  '  base += uGlow * pow(sun, 4.0) * (1.0 - uLook.x * 0.7); // dusk glow around the sun',
  '  base += vec3(1.0, 0.92, 0.74) * (pow(sun, 90.0) * 0.7 + pow(sun, 7.0) * 0.16) * uLook.z * (1.0 - uLook.x * 0.85);',
  '  vec3 sd = d / max(h, 0.05); vec2 cell = floor(sd.xz * 90.0); float star = step(0.9965, hash(cell)) * smoothstep(0.35, 0.0, length(fract(sd.xz * 90.0) - 0.5));',
  '  base += vec3(0.9, 0.93, 1.0) * star * uLook.y * (1.0 - uLook.x) * smoothstep(0.05, 0.3, h); // stars on a clear night',
  '  base += vec3(0.86, 0.9, 1.0) * (smoothstep(0.9993, 0.9996, moon) * 0.9 + pow(moon, 60.0) * 0.12) * uLook.y * (1.0 - uLook.x * 0.8); // the moon: opposite the sun (odin-gfx.mjs sunL at night)',
  '  float u = atan(d.x, d.z) * 0.15915494, v = 1.0 - asin(h) * 0.63661977; // azimuth, elevation (0 at the horizon)',
  '  vec3 a = texture(uPhotoA, vec2(u + uMix.z, v)).rgb * uGainA, b = texture(uPhotoB, vec2(u + uMix.w, v)).rgb * uGainB;',
  '  return base * (1.0 - uMix.x - uMix.y) + a * uMix.x + b * uMix.y;',
  '}',
  'void main() {',
  '  vec3 d = normalize(uToWorld * vec3(vNdc.x * uRay.x + uRay.z, vNdc.y * uRay.y + uRay.w, -1.0));',
  '  float h = -d.y; // how far above the horizon the ray points (1: straight up)',
  '  if (h >= 0.0) { color = vec4(sky(d, min(h, 1.0)), 1.0); return; }',
  '  vec3 f = normalize(vec3(d.x, 0.0, d.z) + vec3(0.0, 0.0, 1e-6)); // the same azimuth on the horizon: the land starts from the sky colour there',
  '  color = vec4(mix(sky(f, 0.0), uHaze * (1.0 - 0.7 * uLook.y), smoothstep(0.0, -0.22, h)), 1.0); // the haze darkens at night',
  '}',
].join(NL);
export const SKY_SHADERS = Object.freeze({ vertex: VERTEX, fragment: FRAGMENT }); // G8L-211 天氣補齊 R2: the tests compile and draw them in a real WebGL2
export const DEFAULT_HAZE = Object.freeze([0.62, 0.74, 0.80]); // a map with no fog row: a pale day haze
// G8L-211 天氣補齊：這一刻的天空（odin-gfx.mjs 每秒依台北時刻與天氣算一次，odin-gfx-weather.mjs skyLook）。沒有畫面增強時＝原本的晴天。
export const DEFAULT_LOOK = Object.freeze({ sun: Object.freeze([0.55, -0.42, 0.62]), zenith: Object.freeze([0.17, 0.43, 0.86]), horizon: Object.freeze([0.74, 0.87, 0.98]), cover: 0, night: 0, sunVisible: 1, cloud: 1, glow: Object.freeze([0, 0, 0]) });
let look = DEFAULT_LOOK;
export function setSkyLook(next) { look = next ?? DEFAULT_LOOK; }
export const skyLook = () => look;

// 照片天空：五張 Poly Haven（CC0）puresky 全景的上半，4096×1024（2048×512：效能模式或顯示卡收不下 4096）。sun＝照片裡太陽（夜：月亮）的水平位置
// （u，模糊後最亮處，ref 量測），畫的時候把它轉到 uSun 的方位。登記照 gfx-bake（odin-gfx-glsl.mjs bakeImageUrl）：檔案不進 Git、放部署機
// public/ro/client/sky/，網址帶 sha256 前 12 碼。
export const SKY_ROOT = '/ro/client/sky/';
const photo = (file, sun, big, small) => Object.freeze({ file, sun, big: Object.freeze(big), small: Object.freeze(small) });
export const SKY_PHOTOS = Object.freeze({
  clear: photo('kloofendal_48d_partly_cloudy', 0.595, { sha256: '3cebb073127e4044aee2fbcf861fb2dd0850c05a2e7c7c7769c1700fcafd7c1f', bytes: 130202 }, { sha256: '11a6fd90afa2827492e67dfd544de5daf62eed88ab9475cc6ac7d14cd2312fc6', bytes: 46546 }),
  cloudy: photo('sunflowers', 0.603, { sha256: '164f9e9225c0b44d1f6840185f4ec2ca328404bcb447a7079857be04f9745832', bytes: 141704 }, { sha256: '402b64a69209c2c18a4aa3e6d6675755164d592813b2e4403d7b1186bbce5b46', bytes: 47860 }),
  overcast: photo('overcast_soil', 0.468, { sha256: 'abd46a1756686d0a93e4fa0aacc303a9449e29488f897256b9e2eb5425ac1a5d', bytes: 67164 }, { sha256: '9c87902351134205d4cc1b155010d460f71f22843b71e66edff9c3bd62c4c64f', bytes: 23246 }),
  dusk: photo('belfast_sunset', 0.65, { sha256: '209798dd67bf73df643d5afb8c64e41e95e0538e18eac53ee6f1222023dd7917', bytes: 68640 }, { sha256: 'e827e4efe26db35903671662aeffd3bf034e76322c861b9ba4b7bf201d729bc2', bytes: 22070 }),
  night: photo('qwantani_moonrise', 0.598, { sha256: '8a593d3c9865b51baed8c497381018363f3d4db24e5e7a11d0bbe0cfe2fdf1f8', bytes: 182456 }, { sha256: 'b7db9fe04b3e1d8bba531727031f371d2873c8785c50c12a1d48d0e0797bbd08', bytes: 40450 }),
});
export const skyPhotoUrl = (kind, small) => { const p = SKY_PHOTOS[kind], f = small ? p.small : p.big; return `${SKY_ROOT}${p.file}${small ? '' : '-4k'}.webp?v=${f.sha256.slice(0, 12)}`; };
// fade：換照片幾秒混完；drift／period：雲飄＝整張照片左右慢慢擺（u 的振幅、秒；只擺不轉，太陽留在 uSun 附近）；night：夜景照片壓暗（ref/skymock.py）；
// retry：下載失敗多久後再試（毫秒）；units：用的貼圖單元（Legacy 用 0～、畫面增強 8～13）；strips：上傳切幾條、一幀一條（4096×1024 一次上傳
// 在桌機就要 63～121 ms，切 8 條每條 2 MB；單次 ≤50 ms，12/09 零卡頓規定）。
export const PHOTO = Object.freeze({ fade: 6, drift: 0.01, period: 1200, night: Object.freeze([0.24, 0.3, 0.42]), retry: 60000, units: Object.freeze([14, 15]), strips: 8 });
// 這一刻要哪張（只看 setSkyLook 給的 look，不另立天氣來源）：陰雨＞黃昏（glow 是黃昏強度，odin-gfx-weather.mjs skyLookOf；比夜深強時）＞夜＞多雲＞晴。
export function photoOf(l) {
  const cover = Number(l?.cover) || 0, night = Number(l?.night) || 0, dusk = Number(l?.glow?.[0]) || 0;
  if (cover >= 0.67) return 'overcast';
  if (dusk >= 0.3 && dusk >= night) return 'dusk'; // 日落前後：天邊的紅還比夜深的時候
  if (night >= 0.5) return 'night';
  return cover >= 0.33 ? 'cloudy' : 'clear';
}
const gainOf = l => PHOTO.night.map(g => 1 + (g - 1) * (Number(l.night) || 0)); // 越晚越暗（night 0～1，skyLookOf；夜景照片在夜深＝PHOTO.night，雨夜的陰天照片也是）
async function fetchPhoto(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.blob();
}

// load(url) → ImageBitmap（或任何 createImageBitmap 收的圖，要有 width／height）；small()：用 2048 版。
export function createSky({ load, small = () => false } = {}) {
  let program = null, vao = null, uniforms = null, failed = false;
  let shown = null, incoming = null, loading = null, glRef = null; // shown／incoming：{ kind, tex, from }；loading：正在下載或上傳的 kind
  let pending = null, decoding = false, compressed = null;
  // 同一時間一個解碼工作；只保留被中斷照片的壓縮檔，重開不再下載。
  async function decode(url) {
    if (compressed?.url !== url) compressed = { url, blob: await fetchPhoto(url) };
    return createImageBitmap(compressed.blob);
  }
  const missed = new Map(), counts = { created: 0, deleted: 0, loads: 0 };
  const toWorld = new Float32Array(9);
  function build(gl) {
    const shader = (type, source) => { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    program = gl.createProgram();
    gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX)); gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    uniforms = Object.fromEntries(['uRay', 'uToWorld', 'uHaze', 'uSun', 'uZenith', 'uHorizon', 'uLook', 'uGlow', 'uPhotoA', 'uPhotoB', 'uMix', 'uGainA', 'uGainB'].map(name => [name, gl.getUniformLocation(program, name)]));
    vao = gl.createVertexArray(); // its own vertex array: Legacy's renderers keep their attributes on the default one
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); // one triangle over the screen
    const at = gl.getAttribLocation(program, 'aPos');
    gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
  }
  // 同時最多兩張在顯示卡：只有在沒有 incoming、沒在下載時才開始下一張；混完刪掉舊的。
  function want(gl, kind, tick) {
    if (incoming || loading || decoding || shown?.kind === kind || tick - (missed.get(kind) ?? -Infinity) < PHOTO.retry) return;
    const sm = small() || gl.getParameter(gl.MAX_TEXTURE_SIZE) < 4096;
    const url = skyPhotoUrl(kind, sm);
    if (compressed?.url !== url) counts.loads++;
    loading = kind; decoding = true;
    new Promise(resolve => resolve((load ?? decode)(url))).then(image => {
      decoding = false;
      if (!loading || gl !== glRef || gl.isContextLost?.()) { loading = null; image.close?.(); return; }
      pending = { kind, image, next: 0, tex: null, w: image.width, h: image.height / PHOTO.strips };
    }).catch(error => {
      decoding = false; compressed = null;
      if (!loading) return;
      loading = null; missed.set(kind, tick); globalThis.console?.warn?.('Odin sky photo unavailable', kind, error);
    });
  }
  function upload(gl, tick) { // 一幀一條（texSubImage2D＋UNPACK_SKIP_ROWS）；最後一條傳完才開始混
    const p = pending;
    gl.activeTexture(gl.TEXTURE0 + PHOTO.units[1]);
    if (!p.tex) {
      p.tex = gl.createTexture(); counts.created++; gl.bindTexture(gl.TEXTURE_2D, p.tex);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, p.w, p.image.height); // no mipmaps: a 4096-wide ring is magnified on a phone, and a mip level picked across u's wrap would draw a seam line
      for (const [k, x] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, x);
    } else gl.bindTexture(gl.TEXTURE_2D, p.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, p.next * p.h); // WebGL2：解包參數也套用在 ImageBitmap（取第 next 條）
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, p.next * p.h, p.w, p.h, gl.RGBA, gl.UNSIGNED_BYTE, p.image);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0); gl.activeTexture(gl.TEXTURE0);
    if (++p.next < PHOTO.strips) return;
    p.image.close?.(); incoming = { kind: p.kind, tex: p.tex, from: tick }; pending = null; loading = null; compressed = null;
  }
  const offset = (kind, sun, tick) => SKY_PHOTOS[kind].sun - Math.atan2(sun[0], sun[2]) / (2 * Math.PI) + PHOTO.drift * Math.sin(2 * Math.PI * tick / 1000 / PHOTO.period);
  return {
    // G8L-211 iphone-hang（接 #911 換新 WebGL 環境）：頂點陣列與照片貼圖是舊環境的，下一次畫時整套重建、照片重新下載
    contextRestored() { program = null; shown = incoming = pending = loading = null; },
    // Inside MapRenderer.onRender, where Legacy draws its sky. Legacy's state (Renderer.js:179-182: depth test LEQUAL, blending) is left as found.
    draw(gl, modelView, projection, tick, haze = DEFAULT_HAZE) {
      if (failed || typeof gl.createVertexArray !== 'function') return;
      try { if (!program) { build(gl); glRef = gl; } } catch (error) { failed = true; globalThis.console?.warn?.('Odin sky unavailable', error); return; }
      want(gl, photoOf(look), tick); // 只在天空會入鏡時（沉浸模式畫天空）才下載
      if (pending) upload(gl, tick);
      let mix = incoming ? Math.min(1, Math.max(0, (tick - incoming.from) / 1000 / PHOTO.fade)) : 0;
      if (incoming && mix >= 1) { if (shown) { gl.deleteTexture(shown.tex); counts.deleted++; } shown = { ...incoming }; incoming = null; mix = 0; }
      for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) toWorld[col * 3 + row] = modelView[row * 4 + col];
      gl.useProgram(program);
      gl.uniform4f(uniforms.uRay, 1 / projection[0], 1 / projection[5], projection[8] / projection[0], projection[9] / projection[5]);
      gl.uniformMatrix3fv(uniforms.uToWorld, false, toWorld);
      gl.uniform3f(uniforms.uHaze, haze[0], haze[1], haze[2]);
      gl.uniform3f(uniforms.uSun, ...look.sun); gl.uniform3f(uniforms.uZenith, ...look.zenith); gl.uniform3f(uniforms.uHorizon, ...look.horizon);
      gl.uniform4f(uniforms.uLook, look.cover, look.night, look.sunVisible, look.cloud); gl.uniform3f(uniforms.uGlow, ...look.glow);
      const a = shown ?? incoming, b = incoming ?? a; // 沒有照片時兩個單元綁 null（取樣得 0，權重也是 0）
      gl.uniform4f(uniforms.uMix, shown ? 1 - mix : 0, incoming ? mix : 0, a ? offset(a.kind, look.sun, tick) : 0, b ? offset(b.kind, look.sun, tick) : 0);
      const gain = gainOf(look); gl.uniform3f(uniforms.uGainA, ...gain); gl.uniform3f(uniforms.uGainB, ...gain);
      gl.activeTexture(gl.TEXTURE0 + PHOTO.units[0]); gl.bindTexture(gl.TEXTURE_2D, a?.tex ?? null); gl.uniform1i(uniforms.uPhotoA, PHOTO.units[0]);
      gl.activeTexture(gl.TEXTURE0 + PHOTO.units[1]); gl.bindTexture(gl.TEXTURE_2D, b?.tex ?? null); gl.uniform1i(uniforms.uPhotoB, PHOTO.units[1]);
      gl.activeTexture(gl.TEXTURE0);
      gl.depthMask(false);
      gl.bindVertexArray(vao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
      gl.depthMask(true);
    },
    cancelUpload() {
      loading = null;
      if (!pending) return;
      pending.image.close?.();
      if (pending.tex) { glRef.deleteTexture(pending.tex); counts.deleted++; }
      pending = null;
    },
    // 驗收／資源檢查：建立與刪除的貼圖數（存活＝建立－刪除，最多 2）、下載次數、現在顯示哪張。
    diagnostics: () => ({ ...counts, alive: counts.created - counts.deleted, shown: shown?.kind ?? null, incoming: incoming?.kind ?? null, loading }),
  };
}
