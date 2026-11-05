// Classic defer entry. Offscreen WebGL2 only; no Canvas2D imitation of RO's quads.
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
  const UV = [0, 0, 1, 0, 0, 1, 1, 1];

  function create({ makeCanvas, diagnose = () => {} } = {}) {
    let canvas = null, gl = null, enabled = false, destroyed = false;
    let program = null, buffer = null, vao = null, viewport, color, sampler;
    const textures = new Map(), vertices = new Float32Array(16);
    const counts = { texturesCreated: 0, texturesDeleted: 0, programsCreated: 0,
      programsDeleted: 0, buffersCreated: 0, buffersDeleted: 0, draws: 0, composites: 0 };
    const required = ['createVertexArray', 'bindVertexArray', 'deleteVertexArray', 'createShader',
      'shaderSource', 'compileShader', 'getShaderParameter', 'deleteShader', 'createProgram',
      'attachShader', 'linkProgram', 'getProgramParameter', 'deleteProgram', 'getAttribLocation',
      'getUniformLocation', 'createBuffer', 'deleteBuffer', 'bindBuffer', 'bufferData', 'bufferSubData',
      'enableVertexAttribArray', 'vertexAttribPointer', 'useProgram', 'uniform2f', 'uniform4fv',
      'uniform1i', 'createTexture', 'deleteTexture', 'bindTexture', 'texImage2D', 'texParameteri',
      'pixelStorei', 'activeTexture', 'enable', 'disable', 'blendFuncSeparate', 'blendEquation',
      'viewport', 'clearColor', 'clear', 'drawArrays'];
    try {
      canvas = makeCanvas?.(1, 1);
      gl = canvas?.getContext?.('webgl2', { alpha: true, premultipliedAlpha: true,
        antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false });
      enabled = !!gl && required.every(name => typeof gl[name] === 'function');
    } catch { enabled = false; }
    // Detect by callable WebGL2 operations, not browser globals/instanceof (also works in workers).
    const blend = enabled ? [null, gl.ZERO, gl.ONE, gl.SRC_COLOR, gl.ONE_MINUS_SRC_COLOR,
      gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.DST_ALPHA, gl.ONE_MINUS_DST_ALPHA,
      gl.DST_COLOR, gl.ONE_MINUS_DST_COLOR, gl.SRC_ALPHA_SATURATE, null, null,
      gl.CONSTANT_COLOR, gl.ONE_MINUS_CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_COLOR, gl.CONSTANT_ALPHA] : [];

    function releaseIdle() {
      if (!gl || textures.size) return;
      if (buffer) { gl.deleteBuffer(buffer); buffer = null; counts.buffersDeleted++; }
      if (vao) { gl.deleteVertexArray(vao); vao = null; }
      if (program) { gl.deleteProgram(program); program = null; counts.programsDeleted++; }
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
      if (!enabled || destroyed || gl.isContextLost?.()) return false;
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
        return true;
      } catch (error) {
        releaseIdle(); enabled = false; diagnose('webgl2', error.message); return false;
      } finally { if (vs) gl.deleteShader(vs); if (fs) gl.deleteShader(fs); }
    }
    function retain(key, image) {
      if (!enabled || destroyed) return null;
      const existing = textures.get(key);
      if (existing) { existing.refs++; return existing.texture; }
      if (!prepare()) return null;
      let texture;
      try {
        texture = gl.createTexture();
        if (!texture) throw new Error('FX texture allocation');
        counts.texturesCreated++;
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
        textures.set(key, { texture, refs: 1 });
        return texture;
      } catch (error) {
        if (texture) { gl.deleteTexture(texture); counts.texturesDeleted++; }
        releaseIdle(); diagnose('texture', error.message); return null;
      }
    }
    function release(key) {
      const entry = textures.get(key);
      if (!entry || --entry.refs > 0) return;
      gl.deleteTexture(entry.texture); counts.texturesDeleted++; textures.delete(key);
      releaseIdle();
    }
    function begin(width, height) {
      if (!program || !enabled || destroyed || gl.isContextLost?.()) return false;
      width = Math.max(1, Math.ceil(width)); height = Math.max(1, Math.ceil(height));
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      gl.viewport(0, 0, width, height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.enable(gl.BLEND);
      gl.blendEquation(gl.FUNC_ADD); gl.useProgram(program); gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.uniform2f(viewport, width, height);
      gl.activeTexture(gl.TEXTURE0); gl.uniform1i(sampler, 0);
      return true;
    }
    // quad and uv are four interleaved XY pairs in TRIANGLE_STRIP order; RGBA is unpremultiplied.
    function draw({ texture, quad, uv = UV, color: rgba = [1, 1, 1, 1], src = 5, dst = 6 }) {
      if (!enabled || !program || !texture || destroyed) return false;
      for (let i = 0; i < 4; i++) {
        vertices[i * 4] = quad[i * 2]; vertices[i * 4 + 1] = quad[i * 2 + 1];
        vertices[i * 4 + 2] = uv[i * 2]; vertices[i * 4 + 3] = uv[i * 2 + 1];
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, vertices); gl.uniform4fv(color, rgba);
      // Correct coverage alpha on the transparent offscreen target (not alpha squared).
      gl.blendFuncSeparate(blend[src] ?? gl.SRC_ALPHA, blend[dst] ?? gl.ONE_MINUS_SRC_ALPHA,
        gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindTexture(gl.TEXTURE_2D, texture); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); counts.draws++;
      return true;
    }
    function composite(ctx) {
      if (!enabled || destroyed || !program) return;
      ctx.drawImage(canvas, 0, 0); counts.composites++;
    }
    function clear() {
      for (const entry of textures.values()) { gl.deleteTexture(entry.texture); counts.texturesDeleted++; }
      textures.clear(); releaseIdle();
    }
    return { get enabled() { return enabled && !destroyed; }, begin, draw, composite, retain, release,
      releaseIdle, clear, destroy() { clear(); destroyed = true; },
      stats() { return { enabled: enabled && !destroyed, textures: textures.size,
        references: [...textures.values()].reduce((sum, entry) => sum + entry.refs, 0),
        programs: program ? 1 : 0, buffers: buffer ? 1 : 0, ...counts }; } };
  }
  globalThis.roOdinFxGl = Object.freeze({ create });
})();
