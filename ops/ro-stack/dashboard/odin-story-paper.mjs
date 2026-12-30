// G8L-211 手札翻頁的紙：一張會彎的紙（格子網面），用顯示卡畫在手札上面。只在有紙在動的時候畫；停下來一格都不多畫。
// 對標（碧血狂殺 2、秘境探險 4、The Plucky Squire、Apple Books、真人翻書）的數字在 G8L-211 的翻頁對標表：外緣先起、書脊最後才跟、落下時外緣最後貼平。
// 座標：手札畫面的點（左上角 0,0），z 往看的人這邊；書脊在 x＝spine。lift 0＝還躺在原來那邊、1＝躺到另一邊。
export const LIGHT = Object.freeze([-0.42, -0.36, 0.83]); // 光從左上來，和底圖一樣
const COLS = 40, ROWS = 12, V = COLS + 1, smooth = x => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x)), DEG = 180 / Math.PI;

/** 一張紙的形狀。leaf：{ fore 往前翻, lift 0～1, bend 彎多少, tilt 斜度（正＝下面先走）}；box：{ spine, top, width, height }。回傳每個點的位置和傾角 */
export function shape(leaf, box, out = new Float32Array((COLS + 1) * (ROWS + 1) * 5)) {
  const { fore, lift, bend, tilt } = leaf, slant = Math.abs(tilt) * 0.6, ds = box.width / COLS, lean = tilt * (1 - smooth(lift)); let k = 0;
  for (let r = 0; r <= ROWS; r++) {
    const v = r / ROWS, late = slant * (tilt > 0 ? 1 - v : v), at = u => { const a = Math.PI * smooth(lift * (1 + bend + slant) - bend * (1 - u) - late); return fore ? a : Math.PI - a; }; let x = 0, z = 0;
    for (let c = 0; c <= COLS; c++) {
      const s = c * ds; if (c) { const a = at((c - 0.5) / COLS); x += Math.cos(a) * ds; z += Math.sin(a) * ds; }
      out[k++] = box.spine + x; out[k++] = box.top + v * box.height + (fore ? x - s : -x - s) * lean; out[k++] = z; out[k++] = at(c / COLS); out[k++] = Math.abs(at(Math.min(1, (c + 1) / COLS)) - at(Math.max(0, (c - 1) / COLS))) * COLS / 2;
    }
  }
  return out;
}
/** 紙上一點（u 離書脊、v 上下，0～1）在畫面的哪裡；angle：從書脊到外緣，紙掀起了幾度。只算那一橫排，拖曳時一格要問幾十次 */
export function look(leaf, box, view, u, v) {
  const { fore, lift, bend, tilt } = leaf, slant = Math.abs(tilt) * 0.6, late = slant * (tilt > 0 ? 1 - v : v), ds = box.width / COLS, stop = u * COLS; let X = 0, Z = 0, x = 0, z = 0;
  for (let c = 0; c < COLS; c++) { const a = Math.PI * smooth(lift * (1 + bend + slant) - bend * (1 - (c + 0.5) / COLS) - late), dx = Math.cos(a) * ds, dz = Math.sin(a) * ds, part = Math.min(1, Math.max(0, stop - c)); X += dx * part; Z += dz * part; x += dx; z += dz; }
  return { x: (box.spine + (fore ? X : -X) - view.cx) * view.far / (view.far - Z) + view.cx, angle: Math.atan2(z, x) * DEG };
}
/** 手指在 x：紙要掀到多少，手指按住的那一點才會剛好在手指底下 */
export function follow(leaf, box, view, u, v, x) {
  let lo = 0, hi = 1; for (let n = 0; n < 18; n++) { const mid = (lo + hi) / 2; if ((look({ ...leaf, lift: mid }, box, view, u, v).x > x) === leaf.fore) lo = mid; else hi = mid; } return (lo + hi) / 2;
}

const HEAD = '#version 300 es\nprecision highp float;\n', SEEN = 'uniform vec4 view; uniform vec2 size; vec4 seen(vec3 p){ float w=(view.z-p.z)/view.z; vec2 s=(p.xy-view.xy)/w+view.xy; vec2 n=s/size*2.-1.; return vec4(n.x*w,-n.y*w,(-p.z/view.z*.9-view.w)*w,w); }\n';
const PROGRAMS = {
  leaf: [`${SEEN}layout(location=0) in vec3 p; layout(location=1) in vec2 bend; layout(location=2) in vec2 uv; out vec2 at; out vec3 up; out vec3 eye; out float curl; out float high; void main(){ at=uv; eye=vec3(view.xy-p.xy,view.z-p.z); curl=bend.y; high=p.z; up=vec3(-sin(bend.x),0.,cos(bend.x)); gl_Position=seen(p); }`,
    `in vec2 at; in vec3 up; in vec3 eye; in float curl; in float high; uniform sampler2D right, left, plain, map; uniform vec4 box; uniform vec2 size, screen; uniform vec3 light; uniform float bare, hard, fade, under; out vec4 color;
    float n1(float x){ float i=floor(x), f=fract(x); f=f*f*(3.-2.*f); return mix(fract(sin(i*12.9898)*43758.5),fract(sin((i+1.)*12.9898)*43758.5),f); }
    void main(){ vec2 d=vec2(at.x*box.z,at.y*box.w), px=vec2(max(length(vec2(dFdx(d.x),dFdy(d.x))),.001),max(length(vec2(dFdx(d.y),dFdy(d.y))),.001)); float torn=1.-hard;
      float e1=box.z-d.x-torn*1.6*n1(d.y*.13)-torn*.7*n1(d.y*.6+9.), e2=min(d.y-torn*1.5*n1(d.x*.12+3.),box.w-d.y-torn*1.5*n1(d.x*.11+40.)); float cover=clamp(e1/px.x+.5,0.,1.)*clamp(e2/px.y+.5,0.,1.); if(cover<.01) discard;
      bool face=gl_FrontFacing; vec3 n=face?up:-up; vec2 q=vec2(min(d.x,box.z-3.5*torn),clamp(d.y,2.5*torn,box.w-2.5*torn)), r=vec2(box.x+q.x,box.y+q.y)/size, l=vec2(box.x-q.x,box.y+q.y)/size; vec3 c; float side=abs(dot(n,normalize(eye))); 
      if(face) c=texture(right,r).rgb; else if(bare>.5){ vec3 ink=texture(right,r).rgb, paper=texture(plain,r).rgb; c=paper*mix(vec3(1.),clamp(ink/max(paper,vec3(.02)),0.,1.),.16)*vec3(.985,.975,.955); } else c=texture(left,l).rgb;
      float lam=dot(n,light)/light.z, shade=mix(.46,1.,smoothstep(-1.25,1.,lam))+.13*max(lam-1.,0.); vec3 h=normalize(light+vec3(0.,0.,1.)); float band=min(curl*.35,1.)*pow(max(dot(n,h),0.),26.);
      if(hard>.5){ float slope=sqrt(max(0.,1.-n.z*n.z)), wide=9.*slope/max(n.z,.09)+2.5; float b=1.-smoothstep(wide-1.6*px.x,wide,e1), k=e1/wide; c=mix(c*(1.+.5*exp(-pow((e1-wide-2.*px.x)/(2.*px.x),2.))),mix(vec3(.23,.125,.065),vec3(.47,.29,.165),smoothstep(0.,.35,k)*(1.-.45*smoothstep(.6,1.,k))),b); } if(face) shade=mix(min(shade,.8),shade,mix(1.,smoothstep(.0,.3,side),torn)); c*=shade>1.?vec3(shade):mix(vec3(.72,.55,.38),vec3(1.),smoothstep(.3,1.,shade))*mix(shade,1.,.08); c+=torn*max(-lam,0.)*.07*vec3(1.,.80,.52); c+=torn*band*.15*vec3(1.,.96,.86); float rim=(1.-smoothstep(.0,1.3,min(e1,e2)))*smoothstep(2.,14.,high)*torn; c=mix(c,vec3(.98,.93,.80)*(.55+.45*shade),rim*.55); if(under>0.){ vec2 s=gl_FragCoord.xy/screen; c=mix(c,vec3(.17,.09,.035),texture(map,vec2(s.x,1.-s.y)).r*under*(1.-smoothstep(4.,40.,high))); }
      cover*=fade; color=vec4(c*cover,cover); }`],
  flat: [`${SEEN}layout(location=0) in vec2 q; uniform vec4 part; out vec2 at; void main(){ vec2 p=mix(part.xy,part.zw,q); at=p/size; gl_Position=seen(vec3(p,0.)); }`, 'in vec2 at; uniform sampler2D page; out vec4 color; void main(){ color=vec4(texture(page,at).rgb,1.); }'],
  cast: ['layout(location=0) in vec3 p; uniform vec2 size; uniform vec3 light; out float high; void main(){ high=p.z; vec2 s=p.xy-light.xy/light.z*p.z*.62; gl_Position=vec4(s/size*2.-1.,0.,1.); }', 'in float high; uniform float tall; out vec4 color; void main(){ float on=smoothstep(0.,9.,high); color=vec4(on,clamp(high/tall,0.,1.)*on,0.,1.); }'],
  calm: ['layout(location=0) in vec2 q; out vec2 at; void main(){ at=q; gl_Position=vec4(q*2.-1.,0.,1.); }', 'in vec2 at; uniform sampler2D map; uniform vec2 ratio; out vec4 color; void main(){ float sum=0.,all=0.; for(int y=-2;y<=2;y++) for(int x=-2;x<=2;x++){ float w=exp(-float(x*x+y*y)*.28); sum+=w*texture(map,at+vec2(float(x),float(y))*ratio*.011).r; all+=w; } color=vec4(sum/all,0.,0.,1.); }'],
  soft: ['layout(location=0) in vec2 q; out vec2 at; void main(){ at=q; gl_Position=vec4(q*2.-1.,0.,1.); }', `in vec2 at; uniform sampler2D map; uniform vec2 ratio; out vec4 color; void main(){ float hit=0.,sum=0.; for(int i=0;i<32;i++){ float a=float(i)*2.39996, r=sqrt((float(i)+.5)/32.)*.13; vec2 s=texture(map,at+vec2(cos(a),sin(a))*r*ratio).rg; hit+=s.r; sum+=s.g; } if(hit<.001){ color=vec4(0.); return; } float h=sum/hit, wide=.008+h*.15, dark=0.;
    for(int i=0;i<64;i++){ float a=float(i)*2.39996+.7, r=sqrt((float(i)+.5)/64.)*wide; dark+=texture(map,at+vec2(cos(a),sin(a))*r*ratio).r; } color=vec4(dark/64.*mix(.62,.26,smoothstep(0.,.75,h)),0.,0.,1.); }`],
  dark: ['layout(location=0) in vec2 q; out vec2 at; void main(){ at=q; gl_Position=vec4(q*2.-1.,0.,1.); }', 'in vec2 at; uniform sampler2D map; uniform vec4 area; uniform vec2 size; uniform float fade; out vec4 color; void main(){ vec2 p=vec2(at.x,1.-at.y)*size; vec2 e=min(p-area.xy,area.zw-p); float a=texture(map,vec2(at.x,1.-at.y)).r*clamp(min(e.x,e.y)+.5,0.,1.)*fade; color=vec4(vec3(.17,.09,.035)*a,a); }'],
};

/** 顯示卡那一邊。canvas 蓋在手札上；開不起來（舊機、沒有資源）回 null，翻頁退回原本的做法。lost()：資源被系統收回 */
export function createPaper(canvas, lost = () => {}) {
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true, depth: true, stencil: false, powerPreference: 'low-power' }); if (!gl || gl.isContextLost()) return null;
  canvas.addEventListener('webglcontextlost', event => { event.preventDefault(); lost(); }, { once: true });
  const build = ([vert, frag]) => { const p = gl.createProgram(); for (const [type, src] of [[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, frag]]) { const s = gl.createShader(type); gl.shaderSource(s, HEAD + src); gl.compileShader(s); gl.attachShader(p, s); gl.deleteShader(s); } gl.linkProgram(p); return p; };
  const raw = Object.fromEntries(Object.entries(PROGRAMS).map(([k, v]) => [k, build(v)])); for (const p of Object.values(raw)) if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.warn('Story paper', gl.getProgramInfoLog(p), ...gl.getAttachedShaders(p).map(s => gl.getShaderInfoLog(s))); return null; }
  const spot = {}, pick = name => { gl.useProgram(raw[name]); return u => (spot[`${name}.${u}`] ??= gl.getUniformLocation(raw[name], u)); };
  const buffer = (kind, data, how) => { const b = gl.createBuffer(); gl.bindBuffer(kind, b); gl.bufferData(kind, data, how); return b; }, uv = new Float32Array(V * (ROWS + 1) * 2), index = new Uint16Array(COLS * ROWS * 6);
  for (let r = 0, k = 0; r <= ROWS; r++) for (let c = 0; c <= COLS; c++) { uv[k++] = c / COLS; uv[k++] = r / ROWS; } for (let r = 0, k = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) { const a = r * V + c; index.set([a, a + V, a + 1, a + 1, a + V, a + V + 1], k); k += 6; }
  const sheet = gl.createVertexArray(); gl.bindVertexArray(sheet); const points = buffer(gl.ARRAY_BUFFER, uv.length / 2 * 20, gl.DYNAMIC_DRAW); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 12); buffer(gl.ARRAY_BUFFER, uv, gl.STATIC_DRAW); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0); for (const n of [0, 1, 2]) gl.enableVertexAttribArray(n); buffer(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
  const quad = gl.createVertexArray(); gl.bindVertexArray(quad); buffer(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.enableVertexAttribArray(0);
  const texture = (w = 0, h = 0) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); if (w) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); return t; };
  const target = t => { const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); return f; };
  let size = [1, 1], small = [1, 1], maps = null;
  function fit(w, h, scale) { const W = Math.round(w * scale), H = Math.round(h * scale); if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; } size = [w, h]; const k = 128 / Math.min(w, h), s = [Math.round(w * k), Math.round(h * k)]; if (maps && s[0] === small[0] && s[1] === small[1]) return; small = s; for (const m of maps ?? []) { gl.deleteTexture(m.t); gl.deleteFramebuffer(m.f); } maps = [0, 1].map(() => { const t = texture(...s); return { t, f: target(t) }; }); }
  const bind = (unit, t, where) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(where, unit); }, strip = () => { gl.bindVertexArray(quad); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); };
  /** leaves：由下往上 [{ fore, lift, bend, tilt, right, left, hard, fade }]；flats：躺著不動的半頁 [{ page, part:[x0,y0,x1,y1] }] */
  function draw({ leaves, flats = [], box, view, area, plain }) {
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); const at4 = [view.cx, view.cy, view.far, 0], held = leaves.map(l => shape(l, l.box ?? box, l.mesh ??= new Float32Array(V * (ROWS + 1) * 5)));
    gl.bindFramebuffer(gl.FRAMEBUFFER, maps[0].f); gl.viewport(0, 0, ...small); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.enable(gl.BLEND); gl.blendEquation(gl.MAX); let u = pick('cast'); gl.uniform2f(u('size'), ...size); gl.uniform3f(u('light'), ...LIGHT); gl.uniform1f(u('tall'), box.width); gl.bindVertexArray(sheet); gl.bindBuffer(gl.ARRAY_BUFFER, points);
    for (const m of held) { gl.bufferSubData(gl.ARRAY_BUFFER, 0, m); gl.drawElements(gl.TRIANGLES, index.length, gl.UNSIGNED_SHORT, 0); } gl.blendEquation(gl.FUNC_ADD); gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, maps[1].f); u = pick('soft'); bind(0, maps[0].t, u('map')); gl.uniform2f(u('ratio'), size[1] > size[0] ? 1 : size[1] / size[0], size[1] > size[0] ? size[0] / size[1] : 1); strip();
    gl.bindFramebuffer(gl.FRAMEBUFFER, maps[0].f); u = pick('calm'); bind(0, maps[1].t, u('map')); gl.uniform2f(u('ratio'), size[1] > size[0] ? 1 : size[1] / size[0], size[1] > size[0] ? size[0] / size[1] : 1); strip();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, canvas.width, canvas.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    u = pick('flat'); gl.uniform4f(u('view'), ...at4); gl.uniform2f(u('size'), ...size); for (const f of flats) { bind(0, f.page, u('page')); gl.uniform4f(u('part'), ...f.part); strip(); }
    u = pick('dark'); bind(0, maps[0].t, u('map')); gl.uniform4f(u('area'), ...area); gl.uniform2f(u('size'), ...size); gl.uniform1f(u('fade'), Math.min(1, ...leaves.map(l => l.fade ?? 1))); strip();
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); u = pick('leaf'); gl.uniform2f(u('size'), ...size); gl.uniform3f(u('light'), ...LIGHT); gl.bindVertexArray(sheet); gl.bindBuffer(gl.ARRAY_BUFFER, points);
    leaves.forEach((l, i) => { const b = l.box ?? box, side = l.fore ? l.lift : 1 - l.lift; gl.uniform4f(u('view'), view.cx, view.cy, view.far, (l.order ?? 0) * (l.fore ? 2 * side - 1 : 1 - 2 * side) * 0.0008); gl.uniform4f(u('box'), b.spine, b.top, b.width, b.height); gl.uniform1f(u('bare'), l.left ? 0 : 1); gl.uniform1f(u('hard'), l.hard ? 1 : 0); gl.uniform1f(u('fade'), l.fade ?? 1); bind(0, l.right ?? plain, u('right')); bind(1, l.left ?? plain, u('left')); bind(2, plain ?? l.right, u('plain')); bind(3, maps[0].t, u('map')); gl.uniform2f(u('screen'), canvas.width, canvas.height); gl.uniform1f(u('under'), Math.max(0, ...leaves.map(o => (o === l || o.fore !== l.fore ? 0 : Math.min(1, Math.max(0, o.lift - l.lift) * 6) * Math.max(0, 1 - l.lift * 4))))); gl.bufferSubData(gl.ARRAY_BUFFER, 0, held[i]); gl.drawElements(gl.TRIANGLES, index.length, gl.UNSIGNED_SHORT, 0); });
  }
  return {
    fit, draw, upload(source, t = null) { const made = t ?? texture(); gl.bindTexture(gl.TEXTURE_2D, made); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source); return made; }, drop: t => { if (t) gl.deleteTexture(t); },
    close() { gl.getExtension('WEBGL_lose_context')?.loseContext(); canvas.width = canvas.height = 1; },
  };
}
