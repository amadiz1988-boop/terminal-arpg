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

  function create({ makeCanvas, diagnose = () => {}, maxBytes = Infinity, pinned = () => false, onEvict = () => {}, onLost = () => {}, onRestored = () => {} } = {}) {
    let canvas = null, gl = null, enabled = false, destroyed = false, lost = false, created = false, blend = [];
    let program = null, buffer = null, vao = null, viewport, color, sampler;
    let usedBytes = 0, bound = null, dirty = false, sceneWidth = 0, sceneHeight = 0;
    const textures = new Map(), vertices = new Float32Array(16), lastColor = new Float32Array(4);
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

    function forgetSent() { sceneWidth = sceneHeight = 0; stateSent = false; srcBlend = dstBlend = -1; }
    // RBL Renderer/Renderer.js:147-148,190-197,218. Every handle died with the context, so nothing is deleted: the next prepare/upload rebuilds them.
    function contextLost(event) {
      event.preventDefault?.();
      lost = true; dirty = false; bound = null; usedBytes = 0;
      textures.clear();
      buffer = vao = program = null; forgetSent();
      onLost();
    }
    function contextRestored() { lost = false; onRestored(); }
    function releaseProgram() {
      if (!gl) return;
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
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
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
      if (src !== srcBlend || dst !== dstBlend) {
        srcBlend = src; dstBlend = dst;
        // Correct coverage alpha on the transparent target (not alpha squared).
        gl.blendFuncSeparate(blend[src] ?? gl.SRC_ALPHA, blend[dst] ?? gl.ONE_MINUS_SRC_ALPHA,
          gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      }
      if (bound !== texture) { gl.bindTexture(gl.TEXTURE_2D, texture); bound = texture; }
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); counts.draws++;
      return true;
    }
    function clear() {
      if (!gl) return;
      bound = null; // Every texture went with its cache entry (engine removeAsset) before this runs.
      wipe(); releaseProgram();
    }
    return { get enabled() { return enabled && !destroyed && !lost; }, get canvas() { ensureContext(); return enabled && !destroyed ? canvas : null; },
      prepare, begin, draw, wipe, retain, warm, release, clear, drop: dropTexture,
      // A closed eye keeps no drawing buffer; the eye sizes the layer again when it opens.
      shrink() { if (enabled && canvas) canvas.width = canvas.height = 1; },
      destroy() { clear(); destroyed = true; canvas?.removeEventListener?.('webglcontextlost', contextLost); canvas?.removeEventListener?.('webglcontextrestored', contextRestored); },
      stats() { return { enabled: enabled && !destroyed && !lost, textures: textures.size, textureBytes: usedBytes,
        references: [...textures.values()].reduce((sum, entry) => sum + entry.refs, 0),
        programs: program ? 1 : 0, buffers: buffer ? 1 : 0, ...counts }; } };
  }
  globalThis.roOdinFxGl = Object.freeze({ create });
})();
