// Classic defer entry. A visible transparent WebGL2 layer, as RBL draws straight to its GL canvas; never composited into 2D.
(() => {
  'use strict';
  const VERTEX = `#version 300 es
    in vec2 aPosition;
    in vec2 aUv;
    uniform vec2 uViewport;
    out vec2 vUv;
    void main() {
      gl_Position = vec4(aPosition / uViewport * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
      vUv = aUv;
    }`;
  const FRAGMENT = `#version 300 es
    precision mediump float;
    uniform sampler2D uTexture;
    uniform vec4 uColor;
    in vec2 vUv;
    out vec4 outColor;
    void main() { outColor = texture(uTexture, vUv) * uColor; }`;
  // RBL Effects/Cylinder.vs with the eye's fixed axes in place of its camera: +x = cell right, map y (GL z) and height (-GL y) both cell up.
  const CYLINDER_VERTEX = `#version 300 es
    in vec3 aPosition;
    in vec2 aUv;
    uniform vec2 uViewport;
    uniform vec2 uPlace;
    uniform vec4 uShape;
    uniform vec4 uTurn[3];
    out vec2 vUv;
    void main() {
      vec3 v = vec3(aPosition.x, 0.0, aPosition.y) * mix(uShape.x, uShape.y, aPosition.z) - vec3(0.0, uShape.z * aPosition.z, 0.0);
      vec3 w = vec3(dot(v, uTurn[0].xyz), dot(v, uTurn[1].xyz), dot(v, uTurn[2].xyz));
      vec2 p = uPlace + uShape.w * vec2(w.x, w.y - w.z);
      gl_Position = vec4(p / uViewport * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
      vUv = aUv;
    }`;
  // RBL Effects/Cylinder.fs:18-30.
  const CYLINDER_FRAGMENT = `#version 300 es
    precision mediump float;
    uniform sampler2D uTexture;
    uniform vec4 uColor;
    in vec2 vUv;
    out vec4 outColor;
    void main() {
      vec4 texel = texture(uTexture, vUv);
      if (uColor.a == 0.0 || texel.a == 0.0 || all(lessThan(texel.rgb, vec3(0.01)))) discard;
      outColor = texel * uColor;
    }`;
  // SPR layers (odin-fx-sprite.mjs): one atlas per file, per-corner colour, so a whole ACT frame is one draw (RBL Renderer/SpriteBatch.vs/.fs batch its sprite layers).
  const BATCH_VERTEX = `#version 300 es
    in vec2 aPosition;
    in vec2 aUv;
    in vec4 aColor;
    uniform vec2 uViewport;
    out vec2 vUv;
    out vec4 vColor;
    void main() {
      gl_Position = vec4(aPosition / uViewport * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
      vUv = aUv;
      vColor = aColor;
    }`;
  const BATCH_FRAGMENT = `#version 300 es
    precision mediump float;
    uniform sampler2D uTexture;
    in vec2 vUv;
    in vec4 vColor;
    out vec4 outColor;
    void main() { outColor = texture(uTexture, vUv) * vColor; }`;
  // RBL Effects/Cylinder.js:44-81 without its trailing out-of-range step (it only adds a degenerate triangle). Two triangles per side of x, y, top(0/1), u, v.
  function cylinderMesh(total, sides, repeat) {
    const mesh = new Float32Array(sides * 30), corner = (at, i, top) => {
      const a = i / total;
      mesh.set([Math.sin(a * Math.PI * 2), Math.cos(a * Math.PI * 2), top, a * (total / sides) * repeat, 1 - top], at * 5);
    };
    for (let i = 0; i < sides; i++) {
      corner(i * 6, i, 0); corner(i * 6 + 1, i, 1); corner(i * 6 + 2, i + 1, 0);
      corner(i * 6 + 3, i, 1); corner(i * 6 + 4, i + 1, 0); corner(i * 6 + 5, i + 1, 1);
    }
    return mesh;
  }

  const MESH_TRIES = 3;
  function create({ makeCanvas, diagnose = () => {}, maxBytes = Infinity, pinned = () => false, onEvict = () => {}, onLost = () => {}, onRestored = () => {} } = {}) {
    let canvas = null, gl = null, enabled = false, destroyed = false, lost = false, created = false, blend = [];
    let program = null, buffer = null, vao = null, viewport, color, sampler;
    let usedBytes = 0, bound = null, dirty = false, sceneWidth = 0, sceneHeight = 0;
    // RBL Effects/Cylinder.js:393 builds its program when the first cylinder needs it; a session that never draws one holds none.
    let cylinder = null, onCylinder = false, boundMesh = null, cylinderWidth = 0, cylinderHeight = 0, meshFailures = 0;
    // The SPR batch: built when the first SPR row is placed, like the cylinder program; one program and one buffer for the whole context.
    let batcher = null, onBatch = false, batchFailures = 0;
    const meshes = new Map(), textures = new Map(), vertices = new Float32Array(16), lastColor = new Float32Array(4);
    // RBL Renderer/SpriteRenderer.js:41-79,85-94,107-110 (uniform/blend/texture caches; :101-104 still sends colour/size/offset): state that did not change between quads is not sent again.
    let srcBlend = -1, dstBlend = -1, stateSent = false;
    const counts = { texturesCreated: 0, texturesDeleted: 0, programsCreated: 0,
      programsDeleted: 0, buffersCreated: 0, buffersDeleted: 0, draws: 0, evicted: 0 };
    const required = ['isContextLost', 'createVertexArray', 'bindVertexArray', 'deleteVertexArray', 'createShader',
      'shaderSource', 'compileShader', 'getShaderParameter', 'deleteShader', 'createProgram',
      'attachShader', 'linkProgram', 'getProgramParameter', 'deleteProgram', 'getAttribLocation',
      'getUniformLocation', 'createBuffer', 'deleteBuffer', 'bindBuffer', 'bufferData', 'bufferSubData',
      'enableVertexAttribArray', 'vertexAttribPointer', 'useProgram', 'uniform2f', 'uniform4fv',
      'uniform1i', 'createTexture', 'deleteTexture', 'bindTexture', 'texImage2D', 'texParameteri',
      'pixelStorei', 'activeTexture', 'enable', 'disable', 'blendFuncSeparate', 'blendEquation',
      'viewport', 'clearColor', 'clear', 'drawArrays'];
    // The context is made when the eye first opens: a page that never opens the eye holds none.
    function ensureContext() {
      if (created || destroyed) return;
      created = true;
      try {
        canvas = makeCanvas?.(1, 1);
        gl = canvas?.getContext?.('webgl2', { alpha: true, premultipliedAlpha: true,
          antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false });
        enabled = !!gl && required.every(name => typeof gl[name] === 'function');
      } catch { enabled = false; }
      // Detect by callable WebGL2 operations, not browser globals/instanceof (also works in workers).
      if (!enabled) { diagnose('webgl2', 'unavailable'); return; }
      blend = [null, gl.ZERO, gl.ONE, gl.SRC_COLOR, gl.ONE_MINUS_SRC_COLOR,
        gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.DST_ALPHA, gl.ONE_MINUS_DST_ALPHA,
        gl.DST_COLOR, gl.ONE_MINUS_DST_COLOR, gl.SRC_ALPHA_SATURATE, null, null,
        gl.CONSTANT_COLOR, gl.ONE_MINUS_CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_COLOR, gl.CONSTANT_ALPHA];
      canvas.addEventListener?.('webglcontextlost', contextLost);
      canvas.addEventListener?.('webglcontextrestored', contextRestored);
    }

    function forgetSent() { sceneWidth = sceneHeight = cylinderWidth = cylinderHeight = 0; stateSent = false; srcBlend = dstBlend = -1; meshFailures = 0; }
    // RBL Renderer/Renderer.js:147-148,190-197,218. Every handle died with the context, so nothing is deleted: the next prepare/upload rebuilds them.
    function contextLost(event) {
      event.preventDefault?.();
      lost = true; dirty = false; bound = null; usedBytes = 0;
      textures.clear(); meshes.clear();
      buffer = vao = program = cylinder = null; forgetSent();
      batcher = null; onBatch = false; batchFailures = 0;
      onLost();
    }
    function contextRestored() { lost = false; onRestored(); }
    function releaseProgram() {
      if (!gl) return;
      for (const mesh of meshes.values()) { gl.deleteBuffer(mesh.buffer); gl.deleteVertexArray(mesh.vao); counts.buffersDeleted++; }
      meshes.clear();
      if (cylinder) { gl.deleteProgram(cylinder.program); cylinder = null; counts.programsDeleted++; }
      if (batcher) { gl.deleteBuffer(batcher.buffer); gl.deleteVertexArray(batcher.vao); gl.deleteProgram(batcher.program); batcher = null; counts.buffersDeleted++; counts.programsDeleted++; }
      batchFailures = 0;
      if (buffer) { gl.deleteBuffer(buffer); buffer = null; counts.buffersDeleted++; }
      if (vao) { gl.deleteVertexArray(vao); vao = null; }
      if (program) { gl.deleteProgram(program); program = null; counts.programsDeleted++; }
      forgetSent();
    }
    function shader(type, source) {
      const result = gl.createShader(type);
      if (!result) throw new Error('FX shader allocation');
      try {
        gl.shaderSource(result, source); gl.compileShader(result);
        if (!gl.getShaderParameter(result, gl.COMPILE_STATUS)) throw new Error('FX shader compile');
        return result;
      } catch (error) { gl.deleteShader(result); throw error; }
    }
    function prepare() {
      ensureContext();
      if (!enabled || destroyed || lost) return false;
      if (program) return true;
      let vs, fs;
      try {
        vs = shader(gl.VERTEX_SHADER, VERTEX); fs = shader(gl.FRAGMENT_SHADER, FRAGMENT);
        program = gl.createProgram();
        if (!program) throw new Error('FX program allocation');
        counts.programsCreated++;
        gl.attachShader(program, vs); gl.attachShader(program, fs); gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('FX program link');
        vao = gl.createVertexArray(); buffer = gl.createBuffer();
        if (buffer) counts.buffersCreated++;
        if (!vao || !buffer) throw new Error('FX geometry allocation');
        gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, vertices.byteLength, gl.DYNAMIC_DRAW);
        const position = gl.getAttribLocation(program, 'aPosition'), uv = gl.getAttribLocation(program, 'aUv');
        if (position < 0 || uv < 0) throw new Error('FX shader attributes');
        gl.enableVertexAttribArray(position); gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 16, 0);
        gl.enableVertexAttribArray(uv); gl.vertexAttribPointer(uv, 2, gl.FLOAT, false, 16, 8);
        viewport = gl.getUniformLocation(program, 'uViewport'); color = gl.getUniformLocation(program, 'uColor');
        sampler = gl.getUniformLocation(program, 'uTexture');
        // This context has exactly one program, geometry and texture unit: state is fixed once, not per frame.
        gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.enable(gl.BLEND); gl.blendEquation(gl.FUNC_ADD);
        gl.useProgram(program); gl.activeTexture(gl.TEXTURE0); gl.uniform1i(sampler, 0); gl.clearColor(0, 0, 0, 0);
        return true;
      } catch (error) {
        // The context can already be gone with its lost event still queued; that only pauses (RBL Renderer/Renderer.js:190-197) and restored rebuilds.
        const paused = gl.isContextLost();
        releaseProgram();
        if (!paused) { enabled = false; diagnose('webgl2', error.message); }
        return false;
      } finally { if (vs) gl.deleteShader(vs); if (fs) gl.deleteShader(fs); }
    }
    function link(vsSource, fsSource) {
      let vs, fs, made = null;
      try {
        vs = shader(gl.VERTEX_SHADER, vsSource); fs = shader(gl.FRAGMENT_SHADER, fsSource);
        made = gl.createProgram();
        if (!made) throw new Error('FX program allocation');
        counts.programsCreated++;
        gl.attachShader(made, vs); gl.attachShader(made, fs); gl.linkProgram(made);
        if (!gl.getProgramParameter(made, gl.LINK_STATUS)) throw new Error('FX program link');
        return made;
      } catch (error) {
        if (made) { gl.deleteProgram(made); counts.programsDeleted++; }
        throw error;
      } finally { if (vs) gl.deleteShader(vs); if (fs) gl.deleteShader(fs); }
    }
    // Leaves the sprite program and its geometry current: every caller is outside a frame's draw pass.
    function restoreSprite() { gl.useProgram(program); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buffer); onCylinder = onBatch = false; boundMesh = null; }
    // One program, and one static buffer per shape (RBL Effects/Cylinder.js:188-195 makes one per effect). Never called from a frame.
    function mesh(total, sides, repeat) {
      if (!(total > 0) || !(sides > 0)) return null;
      const key = `${total}|${sides}|${repeat}`;
      let found = meshes.get(key);
      if (found) return found;
      // Not in RBL: a GPU that refuses the program would otherwise compile it again on the cue thread for every cylinder until the eye closes.
      if (meshFailures >= MESH_TRIES) return null;
      let made = null;
      try {
        if (!cylinder) {
          const linked = link(CYLINDER_VERTEX, CYLINDER_FRAGMENT);
          cylinder = { program: linked, viewport: gl.getUniformLocation(linked, 'uViewport'), place: gl.getUniformLocation(linked, 'uPlace'),
            shape: gl.getUniformLocation(linked, 'uShape'), turn: gl.getUniformLocation(linked, 'uTurn'), color: gl.getUniformLocation(linked, 'uColor') };
        }
        const data = cylinderMesh(total, sides, repeat), position = gl.getAttribLocation(cylinder.program, 'aPosition'), uv = gl.getAttribLocation(cylinder.program, 'aUv');
        made = { vao: gl.createVertexArray(), buffer: gl.createBuffer(), count: data.length / 5 };
        if (made.buffer) counts.buffersCreated++;
        if (!made.vao || !made.buffer) throw new Error('FX geometry allocation');
        if (position < 0 || uv < 0) throw new Error('FX shader attributes');
        gl.bindVertexArray(made.vao); gl.bindBuffer(gl.ARRAY_BUFFER, made.buffer);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(position); gl.vertexAttribPointer(position, 3, gl.FLOAT, false, 20, 0);
        gl.enableVertexAttribArray(uv); gl.vertexAttribPointer(uv, 2, gl.FLOAT, false, 20, 12);
        meshes.set(key, found = made);
        return found;
      } catch (error) {
        if (made?.buffer) { gl.deleteBuffer(made.buffer); counts.buffersDeleted++; }
        if (made?.vao) gl.deleteVertexArray(made.vao);
        if (!gl.isContextLost()) { meshFailures++; diagnose('webgl2', error.message); }
        return null;
      } finally { restoreSprite(); }
    }
    // Called where a SPR row is placed, never from a frame. floats: the vertex floats one draw may send (odin-fx-sprite.mjs BATCH).
    function batch(floats) {
      if (batcher) return true;
      if (!program || batchFailures >= MESH_TRIES) return false; // no program: not enabled, lost, cleared or destroyed (each nulls it)
      let linked = null, array = null, store = null;
      try {
        linked = link(BATCH_VERTEX, BATCH_FRAGMENT); array = gl.createVertexArray(); store = gl.createBuffer();
        if (store) counts.buffersCreated++;
        if (!array || !store) throw new Error('FX batch allocation');
        const where = name => gl.getAttribLocation(linked, name), position = where('aPosition'), uv = where('aUv'), tint = where('aColor');
        if (Math.min(position, uv, tint) < 0) throw new Error('FX batch attributes');
        gl.bindVertexArray(array); gl.bindBuffer(gl.ARRAY_BUFFER, store);
        gl.bufferData(gl.ARRAY_BUFFER, floats * 4, gl.DYNAMIC_DRAW);
        [[position, 2, 0], [uv, 2, 8], [tint, 4, 16]].forEach(([at, size, offset]) => { gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, size, gl.FLOAT, false, 32, offset); });
        gl.useProgram(linked); gl.uniform1i(gl.getUniformLocation(linked, 'uTexture'), 0);
        batcher = { program: linked, vao: array, buffer: store, viewport: gl.getUniformLocation(linked, 'uViewport') };
      } catch (error) {
        if (store) { gl.deleteBuffer(store); counts.buffersDeleted++; }
        if (array) gl.deleteVertexArray(array);
        if (linked) { gl.deleteProgram(linked); counts.programsDeleted++; }
        if (!gl.isContextLost()) { batchFailures++; diagnose('webgl2', error.message); }
      }
      restoreSprite();
      return !!batcher;
    }
    function drop(key, entry) {
      gl.deleteTexture(entry.texture); counts.texturesDeleted++; textures.delete(key); usedBytes -= entry.bytes;
      if (bound === entry.texture) bound = null;
    }
    // Upload owns the byte budget. Only a texture no live effect references may be evicted (least recently used first).
    function upload(key, image, tick) {
      if (!prepare() || gl.isContextLost()) return null; // RBL Utils/WebGL.js:195-199.
      const bytes = Math.max(1, image?.naturalWidth || image?.width || 1) * Math.max(1, image?.naturalHeight || image?.height || 1) * 4;
      if (bytes > maxBytes) { diagnose('texture-budget', key); return null; }
      while (usedBytes + bytes > maxBytes) {
        let oldestKey = null, oldest = null;
        for (const [name, entry] of textures) if (!entry.refs && !pinned(name) && (!oldest || entry.lastUsed < oldest.lastUsed)) { oldestKey = name; oldest = entry; }
        if (!oldest) { diagnose('texture-budget', key); return null; }
        drop(oldestKey, oldest); counts.evicted++; onEvict(oldestKey);
      }
      let texture;
      try {
        texture = gl.createTexture();
        if (!texture) throw new Error('FX texture allocation');
        counts.texturesCreated++;
        gl.bindTexture(gl.TEXTURE_2D, texture); bound = texture;
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        // A decoded SPR atlas is bytes (RBL Core/Client.js:316-341 uploads its frames the same way); the CPU copy is not kept.
        if (image?.rgba) { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, image.width, image.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, image.rgba); image.rgba = null; }
        else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
        const entry = { texture, refs: 0, bytes, lastUsed: tick };
        textures.set(key, entry); usedBytes += bytes;
        return entry;
      } catch (error) {
        if (texture) { gl.deleteTexture(texture); counts.texturesDeleted++; bound = null; }
        diagnose('texture', error.message); return null;
      }
    }
    function retain(key) {
      const entry = textures.get(key);
      if (!entry || !enabled || destroyed) return null;
      entry.refs++;
      return entry.texture;
    }
    // Called from the load callback, outside any frame, without taking a reference. False when it could not be uploaded.
    function warm(key, image, tick) {
      return !destroyed && (textures.has(key) || !!upload(key, image, tick));
    }
    function dropTexture(key) { const entry = textures.get(key); if (entry) drop(key, entry); }
    function release(key, tick) {
      const entry = textures.get(key);
      if (!entry || --entry.refs > 0) return;
      entry.lastUsed = tick; // RBL Core/MemoryItem.js:40,64,116 lastTimeUsed: the idle clock starts when the last user lets go.
    }
    // The eye sizes the backing store with its other layers; vertices stay in scene units.
    function begin(width, height) {
      if (!program || !enabled || destroyed || lost) return false;
      if (onBatch) restoreSprite();
      if (onCylinder) restoreSprite();
      gl.viewport(0, 0, canvas.width, canvas.height); gl.clear(gl.COLOR_BUFFER_BIT); dirty = true;
      if (width !== sceneWidth || height !== sceneHeight) { sceneWidth = width; sceneHeight = height; gl.uniform2f(viewport, width, height); }
      return true;
    }
    // A frame with nothing to draw must not leave the previous effects on the visible layer.
    function wipe() {
      if (!dirty || !enabled || destroyed || lost) return;
      gl.clear(gl.COLOR_BUFFER_BIT); dirty = false;
    }
    // quad and uv are four interleaved XY pairs in TRIANGLE_STRIP order; RGBA is unpremultiplied.
    function draw(cmd) {
      const { texture, quad, uv, color: rgba, src, dst } = cmd;
      if (!enabled || !program || !texture || destroyed) return false;
      if (cmd.count) return drawBatch(cmd);
      if (cmd.mesh) return drawCylinder(cmd);
      if (onCylinder) restoreSprite();
      if (onBatch) restoreSprite();
      let moved = false;
      for (let i = 0; i < 4; i++) {
        const n = i * 4, x = quad[i * 2], y = quad[i * 2 + 1], u = uv[i * 2], v = uv[i * 2 + 1];
        if (vertices[n] !== x || vertices[n + 1] !== y || vertices[n + 2] !== u || vertices[n + 3] !== v) {
          vertices[n] = x; vertices[n + 1] = y; vertices[n + 2] = u; vertices[n + 3] = v; moved = true;
        }
      }
      if (moved || !stateSent) gl.bufferSubData(gl.ARRAY_BUFFER, 0, vertices);
      if (!stateSent || lastColor[0] !== rgba[0] || lastColor[1] !== rgba[1] || lastColor[2] !== rgba[2] || lastColor[3] !== rgba[3]) {
        gl.uniform4fv(color, rgba);
        lastColor[0] = rgba[0]; lastColor[1] = rgba[1]; lastColor[2] = rgba[2]; lastColor[3] = rgba[3];
      }
      stateSent = true;
      paint(src, dst, texture);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); counts.draws++;
      return true;
    }
    function paint(src, dst, texture) {
      if (src !== srcBlend || dst !== dstBlend) {
        srcBlend = src; dstBlend = dst;
        // Correct coverage alpha on the transparent target (not alpha squared).
        gl.blendFuncSeparate(blend[src] ?? gl.SRC_ALPHA, blend[dst] ?? gl.ONE_MINUS_SRC_ALPHA,
          gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      }
      if (bound !== texture) { gl.bindTexture(gl.TEXTURE_2D, texture); bound = texture; }
    }
    // One draw per instance, like RBL Effects/Cylinder.js:374-376. The wrap mode follows :221-223 and stays on the shared texture.
    function drawCylinder(cmd) {
      onBatch = false;
      if (!onCylinder) { gl.useProgram(cylinder.program); onCylinder = true; }
      if (cylinderWidth !== sceneWidth || cylinderHeight !== sceneHeight) { cylinderWidth = sceneWidth; cylinderHeight = sceneHeight; gl.uniform2f(cylinder.viewport, sceneWidth, sceneHeight); }
      if (boundMesh !== cmd.mesh) { gl.bindVertexArray(cmd.mesh.vao); boundMesh = cmd.mesh; }
      gl.uniform2f(cylinder.place, cmd.x, cmd.y);
      gl.uniform4fv(cylinder.shape, cmd.shape); gl.uniform4fv(cylinder.turn, cmd.turn); gl.uniform4fv(cylinder.color, cmd.color);
      paint(cmd.src, cmd.dst, cmd.texture);
      if (cmd.repeat) gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.drawArrays(gl.TRIANGLES, 0, cmd.mesh.count); counts.draws++;
      return true;
    }
    // One draw per SPR instance: every layer of its ACT frame from its one atlas texture (RBL Renderer/SpriteBatch.js:379-476 draws a run at once).
    function drawBatch(cmd) {
      const { batch: corners, count, src, dst, texture } = cmd;
      if (!batcher) return false;
      if (!onBatch) {
        gl.useProgram(batcher.program); gl.bindVertexArray(batcher.vao); gl.uniform2f(batcher.viewport, sceneWidth, sceneHeight);
        onBatch = true; onCylinder = false; boundMesh = null;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, batcher.buffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, corners, 0, count * 48);
      paint(src, dst, texture);
      gl.drawArrays(gl.TRIANGLES, 0, count * 6); counts.draws++;
      return true;
    }
    function clear() {
      if (!gl) return;
      bound = null; // Every texture went with its cache entry (engine removeAsset) before this runs.
      wipe(); releaseProgram();
    }
    return { get enabled() { return enabled && !destroyed && !lost; }, get canvas() { ensureContext(); return enabled && !destroyed ? canvas : null; },
      prepare, mesh, batch, begin, draw, wipe, retain, warm, release, clear, drop: dropTexture,
      // A closed eye keeps no drawing buffer; the eye sizes the layer again when it opens.
      shrink() { if (enabled && canvas) canvas.width = canvas.height = 1; },
      destroy() { clear(); destroyed = true; canvas?.removeEventListener?.('webglcontextlost', contextLost); canvas?.removeEventListener?.('webglcontextrestored', contextRestored); },
      stats() { return { enabled: enabled && !destroyed && !lost, textures: textures.size, textureBytes: usedBytes,
        references: [...textures.values()].reduce((sum, entry) => sum + entry.refs, 0),
        programs: (program ? 1 : 0) + (cylinder ? 1 : 0) + (batcher ? 1 : 0), buffers: (buffer ? 1 : 0) + meshes.size + (batcher ? 1 : 0), ...counts }; } };
  }
  globalThis.roOdinFxGl = Object.freeze({ create });
})();
