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
const FRAGMENT = [ // one string per line (joined by NL)
  '#version 300 es',
  'precision highp float;',
  'in vec2 vNdc;',
  'out vec4 color;',
  'uniform vec4 uRay;      // eye ray = (ndc.x * x + z, ndc.y * y + w, -1)',
  "uniform mat3 uToWorld;  // eye to world: the transpose of the model-view's rotation",
  'uniform float uTime;    // seconds',
  "uniform vec3 uHaze;     // the land's haze (the map's fog colour)",
  'float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }',
  'float noise(vec2 p) {',
  '  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);',
  '  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);',
  '}',
  'float fbm(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + 17.1; a *= 0.5; } return v; }',
  'void main() {',
  '  vec3 d = normalize(uToWorld * vec3(vNdc.x * uRay.x + uRay.z, vNdc.y * uRay.y + uRay.w, -1.0));',
  '  float h = -d.y; // how far above the horizon the ray points (1: straight up)',
  '  vec3 zenith = vec3(0.17, 0.43, 0.86), horizon = vec3(0.74, 0.87, 0.98);',
  '  vec3 sky = mix(zenith, horizon, pow(1.0 - clamp(h, 0.0, 1.0), 3.2));',
  '  vec3 sunDir = normalize(vec3(0.55, -0.42, 0.62));',
  '  float sun = max(dot(d, sunDir), 0.0);',
  '  sky += vec3(1.0, 0.92, 0.74) * (pow(sun, 90.0) * 0.7 + pow(sun, 7.0) * 0.16);',
  '  vec2 uv = d.xz / (max(h, 0.0) + 0.14) * 1.25 + vec2(uTime * 0.011, uTime * 0.004);',
  '  float body = fbm(uv);',
  '  float cover = smoothstep(0.50, 0.80, body) * smoothstep(0.015, 0.16, h);',
  '  vec3 cloud = mix(vec3(1.0, 0.99, 0.97), vec3(0.76, 0.81, 0.90), smoothstep(0.55, 0.95, fbm(uv * 2.1 + 5.3)));',
  '  sky = mix(sky, cloud, cover * 0.92);',
  '  vec3 land = mix(mix(horizon, uHaze, 0.35), uHaze, smoothstep(0.0, -0.22, h));',
  '  color = vec4(h >= 0.0 ? sky : land, 1.0);',
  '}',
].join(NL);
export const DEFAULT_HAZE = Object.freeze([0.62, 0.74, 0.80]); // a map with no fog row: a pale day haze

export function createSky() {
  let program = null, vao = null, uniforms = null, failed = false;
  const toWorld = new Float32Array(9);
  function build(gl) {
    const shader = (type, source) => { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    program = gl.createProgram();
    gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX)); gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    uniforms = Object.fromEntries(['uRay', 'uToWorld', 'uTime', 'uHaze'].map(name => [name, gl.getUniformLocation(program, name)]));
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
      gl.depthMask(false);
      gl.bindVertexArray(vao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
      gl.depthMask(true);
    },
  };
}
