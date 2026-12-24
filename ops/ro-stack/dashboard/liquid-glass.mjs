// G8L-211 liquid glass core (12/22 user: "很棒 就這樣做吧", approved look g211-appllama/mock/glass.html?v=new).
// One canvas and one WebGL2 context per page, above the backdrop and below the DOM: the way Legacy stacks its renderer under the UI
// (roBrowserLegacy Renderer/Renderer.js:131-146 one canvas, one context, zIndex 0; :183-192 a lost context stops it; :452 stop()).
// Legacy windows are opaque bitmaps; refraction has no counterpart there, and iOS Safari drops url() inside backdrop-filter
// (WebKit 245510), so the page's own backdrop is redrawn here through the glass. Text, fields and buttons stay the page's DOM.
//
//   const glass = createLiquidGlass({ host, before, paint, onReady, onFail });   // null = no hardware WebGL2: keep the CSS glass
//   glass.add(element, 'panel' | 'field' | 'key' | 'chip' | 'drop');    // painted in the order added; place, radius and press are read from the DOM
//   glass.frame(now);      // the owner of a moving backdrop calls this after its own draw (at most 30 a second, no timer here)
//   glass.invalidate();    // something moved without an event of its own (scroll, transition, resize and focus are heard): look until it rests, then 0 frames
//   glass.destroy();       // textures, buffer, programs, context and canvas all go
//
// paint(ctx, width, height) draws the backdrop in CSS px into a small 2D canvas: an <img>, a <video> or another <canvas>, all drawImage.
// onReady runs in the task of the first drawn frame, onFail (context lost, slow phone, shader) in the task that takes the canvas away:
// the page swaps its CSS glass there, so there is never an empty frame.

export const LOOKS = Object.freeze({
  // bevel: px of curved edge (no more than the piece's corner radius); bend: px that edge refracts; frost: 0 clear..1 frosted; tint, mix: its colour and how much of it;
  // top: the luminance the light behind the piece is brought down to and never passes (white text needs <= 0.18); glow: how much of the raw light the curved edge keeps; zoom: magnifies
  panel: { bevel: 22, bend: 30, frost: 1, tint: [0.1, 0.17, 0.32], mix: 0.14, top: 0.16, glow: 0.42, zoom: 0 },
  field: { bevel: 9, bend: 10, frost: 1, tint: [0.03, 0.06, 0.14], mix: 0.22, top: 0.085, glow: 0.12, zoom: 0 },
  key: { bevel: 18, bend: 20, frost: 0.6, tint: [0.16, 0.47, 0.98], mix: 0.66, top: 0.168, glow: 0.42, zoom: 0 },
  chip: { bevel: 12, bend: 13, frost: 0.6, tint: [0.06, 0.11, 0.22], mix: 0.16, top: 0.16, glow: 0.5, zoom: 0 },
  seg: { bevel: 12, bend: 11, frost: 1, tint: [0.66, 0.84, 1], mix: 0.2, top: 0.14, glow: 0.32, zoom: 0.1 }, // the sliding drop of a segmented control: white text lies on it
  drop: { bevel: 12, bend: 11, frost: 0.35, tint: [0.66, 0.84, 1], mix: 0.2, top: 0.3, glow: 0.8, zoom: 0.1 },
});
const FLOATS = 16; // per piece
const FRAME_MS = 1000 / 30;
const SLOW_MS = 50, SLOW_FRAMES = 60; // a median gap over 50 ms for 60 frames: this phone is better off with the CSS glass
const REST_LOOKS = 3; // this many looks at the DOM in a row without a change: leave it alone until the next event
// Memory budget (12/22, MEMORY-TRACKER M64: +10 MB): the canvas is only as large as the pieces' common box and holds at most this many pixels
// (2.2 MB a buffer, a browser keeps three). The rim is a soft 2 px line, so 1.5 to 2 pixels per CSS px draw it like 3.
const MAX_PIXELS = 560_000, MAX_DPR = 2, MAX_BACKDROP = 160_000;
// The backdrop is read at half a CSS px, on a large screen coarser: frosted glass shows no more.
export const backdropScale = (w, h) => Math.min(0.5, Math.sqrt(MAX_BACKDROP / (w * h)));

// Light comes from the upper left and sways slowly (the approved -2.2 +- 0.5 rad, 7.9 s).
const lightAt = seconds => { const a = -2.2 + 0.5 * Math.sin(seconds * 0.8); return [Math.cos(a), Math.sin(a)]; };

// Element box -> host px. Corner radius: the CSS value, never more than half the short side (999px = a pill).
export function placeOf(rect, host, radius) {
  const short = Math.min(rect.width, rect.height) / 2;
  return { x: rect.left - host.left, y: rect.top - host.top, w: rect.width, h: rect.height, r: Math.max(0, Math.min(Number.parseFloat(radius) || 0, short)) };
}

const VERT = `#version 300 es
layout(location=0) in vec4 a;layout(location=1) in vec4 b;layout(location=2) in vec4 c;layout(location=3) in vec4 d;
uniform vec4 O;out vec2 p;flat out vec4 A,B,C,D;
void main(){p=a.xy-1.+vec2(gl_VertexID&1,gl_VertexID>>1)*(a.zw+2.);A=a;B=b;C=c;D=d;gl_Position=vec4((p-O.xy)/O.zw*vec2(2,-2)+vec2(-1,1),0,1);}`;
// The approved surface: the curved edge refracts most and splits the three colours a little, the middle is flat and frosted, the rim follows the light.
// Behind a bright scene the glass is smoked like an exposure: the mean light behind each piece (the mip of the frosted copy whose texels are as large as
// the piece) lands at `top`, so every piece is equally bright wherever it lies and its light and dark parts stay apart; a knee keeps every pixel under
// `top`: white text reads on any picture without a setting per picture.
// A = x y w h, B = radius bevel bend frost, C = tint rgb + amount, D = top, lit, zoom, glow. V = the host's size, O = the canvas' box in it, P = pixels per CSS px.
const GLASS = `#version 300 es
precision highp float;uniform sampler2D S,F;uniform vec2 V,L;uniform float P;in vec2 p;flat in vec4 A,B,C,D;out vec4 o;
vec3 at(vec2 q,float f){q/=V;return mix(texture(S,q).rgb,textureLod(F,q,0.).rgb,f);}
float light(vec3 c){return dot(c*c,vec3(.2126,.7152,.0722));}
void main(){
 vec2 h=A.zw*.5,q=p-A.xy-h,s=abs(q)-h+B.x,k=max(s,0.);float d=length(k)+min(max(s.x,s.y),0.)-B.x,a=clamp(.5-d*P,0.,1.);if(a<=0.)discard;
 vec2 n=sign(q)*(max(s.x,s.y)>0.?normalize(k+1e-5):s.x>s.y?vec2(1,0):vec2(0,1));
 float e=clamp(1.+d/B.y,0.,1.),c=pow(e,2.6),f=B.w*(1.-.55*c),u=D.y,lf=dot(n,L);
 vec2 g=p-q*D.z*(1.-smoothstep(-16.,-6.,d)),z=-n*c*B.z*(1.+.4*u);
 vec3 r=vec3(at(g+z*.92,f).r,at(g+z,f).g,at(g+z*1.1,f).b);
 float w=c*D.w,t=mix(D.x,1.,w);
 r=max(mix(vec3(dot(r,vec3(.3,.59,.11))),r,1.75),0.)*sqrt(mix(min(1.,D.x/max(light(textureLod(F,(A.xy+h)/V,log2(min(A.z,A.w)*.25)).rgb),1e-3)),1.,w));
 r=mix(r,C.rgb,C.a*(1.-c*.55));r*=pow(1.+pow(light(r)/t,4.),-.125);
 float rim=smoothstep(-2.4,-.5,d)*(1.-smoothstep(-.4,.5,d)),sp=pow(max(lf,0.),2.2)+.55*pow(max(-lf,0.),3.);
 r+=rim*(.14+.3*u+.95*sp)+pow(e,5.)*.16*max(lf,0.)-pow(e,4.)*.12*max(-lf,0.)*(1.-rim)+.2*u*exp(-dot(q*vec2(.008,.03),q*vec2(.008,.03)));
 o=vec4(clamp(r,0.,1.),1)*a;}`;
const FILL = `#version 300 es
out vec2 v;void main(){v=vec2(gl_VertexID<<1&2,gl_VertexID&2);gl_Position=vec4(v*2.-1.,0,1);}`;
const BLUR = `#version 300 es
precision highp float;uniform sampler2D S;uniform vec2 V;in vec2 v;out vec4 o;
void main(){vec3 c=texture(S,v).rgb*.227027;for(int i=-1;i<2;i+=2){c+=texture(S,v+V*1.384615*float(i)).rgb*.316216+texture(S,v+V*3.230769*float(i)).rgb*.07027;}o=vec4(c,1);}`;

function program(gl, vertex, fragment) {
  const p = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, source); gl.compileShader(s); gl.attachShader(p, s); gl.deleteShader(s); // freed with the program
  }
  gl.linkProgram(p);
  return p;
}

export function createLiquidGlass({ host, before = null, paint, onReady = () => {}, onFail = () => {} }) {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: true });
  if (!gl) return null;
  const small = document.createElement('canvas'), pen = small.getContext('2d', { alpha: false });
  const pieces = new Map(); // element -> { look, style, lit }
  const gaps = [];
  let tex = {}, data = new Float32Array(0), W = 0, H = 0;
  let boxes = [], seen = '', looked = 0, rest = 0; // what the last look at the DOM saw, when that was, and how many in a row saw the same
  let spot = [], origin = []; // the canvas: left, top, width, height in the host's content and pixels per CSS px; its left, top on the host
  let raf = 0, last = 0, linked = false, shown = false, dead = false;

  const texture = (w, h, levels = 1) => {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA8, w, h);
    for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, axis, gl.MIRRORED_REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, levels > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    return Object.assign(t, { w, h });
  };
  // Every pass binds all it reads right here (#931: an upload left on another pass's texture unit made the picture flash).
  const pass = (prog, target, w, h, ...textures) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? fbo : null);
    if (target) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
    gl.viewport(0, 0, w, h); gl.useProgram(prog);
    textures.forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); });
  };
  // Asking for the link status waits for the compiler: where the browser can say it is still busy, look again on a later frame (no long task).
  function ready() {
    if (linked) return true;
    if (parallel && programs.some(p => !gl.getProgramParameter(p, parallel.COMPLETION_STATUS_KHR))) return false;
    for (const p of programs) {
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { fail(`shader ${gl.getProgramInfoLog(p)}`); return false; }
      for (const name of ['V', 'O', 'L', 'P', 'S', 'F']) p[name] = gl.getUniformLocation(p, name);
      gl.useProgram(p); gl.uniform1i(p.S, 0); gl.uniform1i(p.F, 1);
    }
    return linked = true;
  }
  function resize() {
    if (host.clientWidth === W && host.clientHeight === H) return;
    W = host.clientWidth; H = host.clientHeight;
    const k = backdropScale(W, H);
    small.width = Math.max(2, Math.ceil(W * k)); small.height = Math.max(2, Math.ceil(H * k));
    for (const t of Object.values(tex)) gl.deleteTexture(t);
    const half = [Math.ceil(small.width / 2), Math.ceil(small.height / 2)];
    tex = { scene: texture(small.width, small.height), across: texture(...half), frost: texture(...half, 1 + Math.floor(Math.log2(Math.max(...half)))) };
  }
  // --lg-lit (pressed, focused: 0..1) is eased here, up in 0.1 s and down in 0.5 s: a CSS transition of it made the browser recalculate styles in every frame.
  function measure(since) {
    const at = host.getBoundingClientRect(), out = [];
    for (const [el, piece] of pieces) {
      const { look, style } = piece, gap = (Number.parseFloat(style.getPropertyValue('--lg-lit')) || 0) - piece.lit;
      piece.lit += Math.abs(gap) < 0.01 ? gap : gap * (1 - Math.exp(-since / (gap > 0 ? 40 : 150)));
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) continue; // hidden
      const { x, y, w, h, r } = placeOf(rect, at, style.borderTopLeftRadius);
      out.push(x, y, w, h, r, look.bevel, look.bend, look.frost, ...look.tint, look.mix,
        look.top, piece.lit, look.zoom, look.glow);
    }
    return out;
  }
  // The canvas lies in the scrolled content over the pieces' common box: it scrolls with their text, the next draw only renews what they refract.
  function settle() {
    let left = Infinity, top = Infinity, right = 0, bottom = 0;
    for (let i = 0; i < boxes.length; i += FLOATS) {
      const [x, y, w, h] = boxes.slice(i, i + 4);
      left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x + w); bottom = Math.max(bottom, y + h);
    }
    const x = Math.floor(left + host.scrollLeft) - 1, y = Math.floor(top + host.scrollTop) - 1;
    const w = Math.ceil(right + host.scrollLeft) + 1 - x, h = Math.ceil(bottom + host.scrollTop) + 1 - y;
    const scale = Math.max(1, Math.min(devicePixelRatio || 1, MAX_DPR, Math.sqrt(MAX_PIXELS / (w * h))));
    if (w !== spot[2] || h !== spot[3] || scale !== spot[4]) {
      canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
      canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
    }
    if (x !== spot[0] || y !== spot[1]) { canvas.style.left = `${x}px`; canvas.style.top = `${y}px`; }
    spot = [x, y, w, h, scale]; origin = [x - host.scrollLeft, y - host.scrollTop];
  }
  // The only place that reads the DOM (a read can make the browser lay the page out again): the host's size, every piece's box and light. true: a change.
  function look(now) {
    resize();
    boxes = W && H ? measure(Math.min(now - looked, FRAME_MS)) : [];
    looked = now;
    const was = seen;
    seen = `${W} ${H} ${devicePixelRatio} ${boxes.join()}`;
    if (seen === was) { rest++; return false; }
    rest = 0;
    canvas.hidden = !boxes.length;
    if (boxes.length) settle();
    return true;
  }
  // moving: the backdrop itself changed. Otherwise an unchanged page draws nothing.
  function draw(now, moving) {
    if (dead || !ready()) return;
    const changed = rest < REST_LOOKS && look(now);
    if (!boxes.length || !(moving || changed)) return;
    pen.setTransform(small.width / W, 0, 0, small.height / H, 0, 0);
    paint(pen, W, H);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex.scene);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, small);
    gl.disable(gl.BLEND);
    for (const [from, to, x, y] of [[tex.scene, tex.across, 1, 0], [tex.across, tex.frost, 0, 1]]) {
      pass(blur, to, to.w, to.h, from);
      gl.uniform2f(blur.V, x / to.w, y / to.h); gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    pass(glass, null, canvas.width, canvas.height, tex.scene, tex.frost);
    gl.generateMipmap(gl.TEXTURE_2D); // of frost, bound last
    gl.clear(gl.COLOR_BUFFER_BIT); gl.enable(gl.BLEND);
    gl.uniform2f(glass.V, W, H); gl.uniform4f(glass.O, ...origin, spot[2], spot[3]);
    gl.uniform2f(glass.L, ...lightAt(now / 1000)); gl.uniform1f(glass.P, spot[4]);
    if (data.length !== boxes.length) { data = new Float32Array(boxes.length); gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW); }
    data.set(boxes); gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, boxes.length / FLOATS);
    if (!shown) { shown = true; onReady(); }
  }
  function fail(reason) { onFail(reason); destroy(); } // the page puts its CSS glass back first, in the same task
  function frame(now) {
    if (now - last < FRAME_MS - 4 || dead) return;
    if (last) gaps.push(now - last);
    last = now;
    if (gaps.length === SLOW_FRAMES) {
      const median = gaps.sort((a, b) => a - b)[SLOW_FRAMES / 2];
      gaps.length = 0;
      if (median > SLOW_MS) { fail('slow'); return; }
    }
    draw(now, true);
  }
  function tick(now) {
    raf = 0;
    if (now - last >= FRAME_MS) draw(now, false); // a driver (frame) that is running looks for both
    if (rest < REST_LOOKS && !dead) raf = requestAnimationFrame(tick);
  }
  function invalidate() { rest = 0; if (!raf) raf = requestAnimationFrame(tick); }
  const lost = () => fail('context lost');
  const sized = new ResizeObserver(invalidate);
  const EVENTS = ['scroll', 'transitionstart', 'transitionend', 'animationstart', 'focusin', 'focusout']; // end: on a busy frame a move starts later than the looks last

  function add(el, name) { pieces.set(el, { look: LOOKS[name], style: getComputedStyle(el), lit: 0 }); sized.observe(el); } // the observer tells the first size too: that is the first look
  function remove(el) { pieces.delete(el); sized.unobserve(el); invalidate(); }
  function destroy() {
    if (dead) return;
    dead = true;
    sized.disconnect(); pieces.clear();
    canvas.removeEventListener('webglcontextlost', lost);
    for (const type of EVENTS) host.removeEventListener(type, invalidate, true);
    for (const t of Object.values(tex)) gl.deleteTexture(t);
    for (const p of programs) gl.deleteProgram(p);
    gl.deleteBuffer(buffer); gl.deleteFramebuffer(fbo);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    canvas.remove(); canvas.width = canvas.height = small.width = small.height = 0;
  }

  const parallel = gl.getExtension('KHR_parallel_shader_compile');
  const blur = program(gl, FILL, BLUR), glass = program(gl, VERT, GLASS), programs = [blur, glass];
  const fbo = gl.createFramebuffer(), buffer = gl.createBuffer();
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  for (let i = 0; i < 4; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, FLOATS * 4, i * 16); gl.vertexAttribDivisor(i, 1); }
  canvas.className = 'lg-canvas'; canvas.setAttribute('aria-hidden', 'true');
  canvas.addEventListener('webglcontextlost', lost);
  for (const type of EVENTS) host.addEventListener(type, invalidate, { capture: true, passive: true });
  sized.observe(host);
  host.insertBefore(canvas, before);
  return { add, remove, frame, invalidate, destroy, canvas };
}
