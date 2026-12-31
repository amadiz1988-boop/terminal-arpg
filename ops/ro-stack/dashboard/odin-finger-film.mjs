// G8L-294 大招「神王天威指滅」的底片：兩支預先算好的影片（和玩家無關的畫面全在裡面），角色、數字、玩家的地圖、玻璃由遊戲即時畫。
// 影片不進公開庫，部署時和斷界的星雲放在一起（/ro/client/sky/）；換內容就換檔名，不蓋掉線上那支。前段共用；後段跟著當晚的星雲，手機只下載那一支。
// 兩種放法：over＝直接蓋在畫布上（遊戲停畫，最省）；不然 upload＋draw 把影片當貼圖畫進畫面（玻璃裂痕要折射它、收束要露出玩家的地圖時才需要）。
const NL = String.fromCharCode(10), clip = (name, from, to, bytes, v, file = name) => Object.freeze({ name, from, to, bytes, url: `/ro/client/sky/finger-${file}.mp4?v=${v}` });
export const FPS = 30, SIZE = Object.freeze([720, 1560]);
export const OPEN = clip('open', 22, 233, 2651259, '3e3b28128e11'); // from、to：整招的第幾格。前段多留 6 格和後段重疊：後段真的有畫面了才換過去
export const BLASTS = Object.freeze({ cathead: clip('cathead', 228, 643, 6207503, '365b875eda5c', 'cathead-365b875eda5c') });
// 影片該播到第幾秒（q＝大招開始後第幾秒）
export const clipTime = (c, q) => Math.min(Math.max(q * FPS - c.from, 0), c.to - c.from + 0.5) / FPS;
// 差多少就怎麼追：差太多直接跳，差一點用快慢播 8% 追，看不出來
export const chase = off => (Math.abs(off) > 0.25 ? 'seek' : Math.abs(off) > 0.04 ? 1 + Math.sign(off) * 0.08 : 1);
const VS = ['#version 300 es', 'uniform vec2 uCrop; out vec2 vAt; void main() { vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1); vAt = vec2(0.5) + (vec2(p.x, 1.0 - p.y) - 0.5) * uCrop; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }'].join(NL);
const FS = ['#version 300 es', 'precision mediump float; in vec2 vAt; out vec4 o; uniform sampler2D uFilm; void main() { o = vec4(texture(uFilm, vAt).rgb, 1.0); }'].join(NL);
// 和 object-fit: cover 一樣的裁法：畫布比影片胖就裁上下，瘦就裁左右
export const cropOf = (w, h) => { const k = w / h / (SIZE[0] / SIZE[1]); return k > 1 ? [1, 1 / k] : [k, 1]; };

export function createFilm({ gl, blast = BLASTS.cathead, canvas = gl.canvas, document = globalThis.document, fetch = globalThis.fetch, URL = globalThis.URL }) {
  const request = new AbortController();
  const reels = [OPEN, blast].map(c => ({ c, video: null, url: null, play: null, fresh: false, shown: false, frames: 0, at: -1 }));
  let state = 'idle', why = null, cur = null, tex = null, prog = null, crop = null, uploads = 0, gone = false, stale = false; // stale：貼圖裡還是上一次大招的最後一格
  function release() {
    request.abort(); cur = null; stale = true;
    if (tex) { gl.deleteTexture(tex); tex = null; }
    for (const r of reels) {
      const { video, url } = r;
      r.video = r.url = r.play = null;
      if (video) { video.pause(); video.removeAttribute('src'); video.load(); video.remove(); }
      if (url) URL.revokeObjectURL(url);
    }
  }
  const fail = error => { if (state === 'failed' || gone) return; state = 'failed'; why = String(error?.name && error.name !== 'Error' ? error.name : error?.message ?? error).slice(0, 60); release(); }; // 省電模式不給自動播、下載失敗、解不開：都是「這次不演」
  async function open(r) {
    const video = r.video = document.createElement('video'); Object.assign(video, { muted: true, playsInline: true, preload: 'auto', disableRemotePlayback: true }); video.setAttribute('playsinline', '');
    const seen = (_, m) => { if (r.video !== video) return; r.fresh = r.shown = true; r.frames++; r.at = m.mediaTime; video.requestVideoFrameCallback(seen); }; if (!video.requestVideoFrameCallback) throw Error('no-frame-callback'); video.requestVideoFrameCallback(seen);
    const res = await fetch(r.c.url, { signal: request.signal, priority: 'low' }); if (!res.ok) throw Error(`http-${res.status}`); const body = await res.arrayBuffer(); if (request.signal.aborted) return; // 整支先抓進記憶體再播：iPhone 直接播網址要伺服器支援分段下載
    video.src = r.url = URL.createObjectURL(new Blob([body], { type: 'video/mp4' })); video.addEventListener('error', () => { if (r.video === video) fail('decode'); });
    put(r);
    try { await video.play(); } catch (error) {
      // 暖機被打斷時，只重播同一個靜音 blob 一次。拒播、解碼失敗或已取消仍走斷界。
      if (error?.name !== 'AbortError' || request.signal.aborted || document.hidden) throw error;
      await video.play();
    }
    if (!request.signal.aborted) { video.pause(); video.currentTime = 0; }
  }
  // 影片一直放在頁面上、墊在畫布後面，要直接看時才換到前面：有的手機對不在頁面上或藏起來的影片不給畫面
  function put(r) { const { style } = r.video; Object.assign(style, { position: 'fixed', objectFit: 'cover', pointerEvents: 'none', margin: '0', zIndex: '-1', background: 'transparent' }); const b = canvas.getBoundingClientRect(); for (const [k, v] of [['left', b.left], ['top', b.top], ['width', b.width], ['height', b.height]]) style[k] = `${v}px`; canvas.after(r.video); }
  function pause(r) { r.play = null; r.video?.pause(); }
  const self = {
    get ready() { return state === 'ready'; }, get texture() { return tex; }, get current() { return cur?.c.name ?? null; }, get at() { return cur ? cur.at + cur.c.from / FPS : null; }, // at：現在給出來的那一格是大招第幾秒
    load() { if (state !== 'idle') return; state = 'loading'; Promise.all(reels.map(open)).then(() => { if (state === 'loading') state = 'ready'; }, fail); },
    // 每格一次：對時、換片
    sync(q) {
      if (state !== 'ready') return; const next = q * FPS < blast.from ? reels[0] : reels[1]; if (!cur) cur = next;
      for (const r of reels) {
        const on = r === cur || r === next, { video } = r; if (!on) { if (!video.paused || r.play) pause(r); continue; }
        const want = clipTime(r.c, q), how = chase(want - video.currentTime); if (how === 'seek') { if (!video.seeking) video.currentTime = want; } else video.playbackRate = how;
        if (video.paused && !r.play && q * FPS < r.c.to) {
          r.fresh = r.shown = false;
          const play = r.play = video.play();
          play.then(() => { if (r.play === play) r.play = null; }, error => { if (r.play === play) fail(error); });
        } // 切出去再回來，瀏覽器會自己停掉：接著播
      }
      if (next !== cur && next.shown && (!cur.shown || next.at + next.c.from / FPS > cur.at + cur.c.from / FPS - 0.5 / FPS)) cur = next; // 後段開播慢了：先停在前段最後一格等它追上，換過去才不會倒退一下
    },
    over(on) { for (const r of reels) if (r.video) r.video.style.zIndex = on && r === cur ? 'auto' : '-1'; },
    // 有新的一格才傳進顯示卡。again：量測用，同一格也重傳
    upload(again = false) {
      if (!cur?.shown || (!cur.fresh && !again)) return Boolean(tex) && !stale; gl.activeTexture(gl.TEXTURE0);
      if (!tex) { tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); } else gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, cur.video); cur.fresh = stale = false; uploads++; return true;
    },
    warm() { if (prog) return; prog = gl.createProgram(); for (const [type, source] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); gl.attachShader(prog, s); gl.deleteShader(s); } gl.linkProgram(prog); if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { fail('shader'); return; } crop = gl.getUniformLocation(prog, 'uCrop'); },
    draw() { // 畫滿現在綁著的目標
      if (!tex || !prog) return; gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.depthMask(false); gl.useProgram(prog); gl.bindVertexArray(null); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform2f(crop, ...cropOf(gl.drawingBufferWidth, gl.drawingBufferHeight)); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.bindTexture(gl.TEXTURE_2D, null); gl.useProgram(null); gl.depthMask(true); gl.enable(gl.BLEND); gl.enable(gl.DEPTH_TEST);
    },
    pause() { for (const r of reels) pause(r); },
    rest(dropTexture = false) { self.pause(); for (const r of reels) r.fresh = r.shown = false; cur = null; stale = true; self.over(false); if (dropTexture && tex) { gl.deleteTexture(tex); tex = null; } },
    stop() { gone = true; state = 'stopped'; release(); if (prog) gl.deleteProgram(prog); prog = null; },
    diagnostics: () => ({ state, why, uploads, clip: cur?.c.name ?? null, frames: reels.map(r => r.frames), dropped: reels.map(r => r.video?.getVideoPlaybackQuality?.().droppedVideoFrames ?? 0) }),
  };
  return self;
}
