// G8L-211 奧丁之眼發光小圖（12/02 中控 B）：盧恩的 shadowBlur 發光不再每幀對每個字重算模糊，
// 而是照主題色的「階」（odin-eye.js themeStep，32 階／5 s）先畫成小圖，之後每幀只貼圖（globalAlpha 帶淡入淡出）。
// 借鏡：web.dev「Improving HTML5 Canvas performance」Pre-render to an off-screen canvas（重複出現的圖形先畫到離屏畫布再 drawImage），
// 同文「Avoid shadowBlur」；Legacy 的同類做法是字型／傷害數字先畫成貼圖再每幀貼（vendor/rbl/Renderer/Effects/Damage.js:188-212 數字／訊息圖在初始化時先畫進畫布再當貼圖）。
// 碎片亮邊維持原畫法（見下 runes 註解）。沒有這支檔時 odin-eye.js 照原樣每幀畫陰影；每幀新做的小圖有上限（BUDGET），超過的這幀照原樣畫，不會一次卡一大段。
(function attachOdinEyeGlow(root) {
  'use strict';
  const BUDGET = 3; // 每幀最多新畫幾張小圖：換階時把重畫攤到後面幾幀，沒輪到的字先沿用上一階的圖（顏色差一階 156 ms，肉眼看不出）
  const RUNE_BLUR = 10;
  // 上一階備用圖最多留幾張（M20：原本只在 dpr 變時清，24 字×8 字級慢慢累到近 200 張、約 6 MB）。超過就丟最久沒用的；
  // 被丟的字這幀預算用完時照原樣直接畫陰影（同一個樣子，只是那幀多算一次模糊）。一階最多新畫 BUDGET×約 10 幀＝30 張，留 48 張足夠。
  const PREV_MAX = 48;
  function create(makeCanvas, font) {
    let step = -1, dpr = 0, budget = 0;
    const runes = new Map(), prev = new Map(); // 字＋整數字級 → 小圖；只存目前這一階。碎片亮邊不做小圖：每片形狀不同，量測 4× 降速下每片新建小圖（畫布配置＋模糊）比原本直接畫更貴（r3 第一版：最長任務 +20～60 ms）
    // 小圖在裝置像素上畫（與主畫布同 dpr），shadowBlur 也是裝置像素（不受 transform 縮放），所以和原本直接畫的模糊一樣寬。
    function sprite(w, h, paint) {
      const c = makeCanvas(w * dpr, h * dpr), g = c?.getContext?.('2d');
      if (!g) return null;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      paint(g);
      return c;
    }
    const pad = (blur) => Math.ceil((1.5 * blur) / dpr) + 2; // 模糊延伸約 3σ＝1.5×shadowBlur 裝置像素
    return {
      // 每幀開頭：換階時目前的圖退成「上一階」備用（換 dpr 才丟掉）；重置本幀預算。
      frame(th, scale) {
        budget = BUDGET;
        if (th.step === step && scale === dpr) return;
        // 還沒輪到重畫的字，上一階以前的圖留著
        if (scale === dpr) runes.forEach((v, k) => { prev.delete(k); prev.set(k, v); }); else prev.clear(); // forEach：不配置迭代器；先刪再放＝排到最新
        while (prev.size > PREV_MAX) prev.delete(prev.keys().next().value); // Map 依放入順序：最前面的最久沒用
        step = th.step; dpr = scale; runes.clear();
      },
      // 盧恩發光層（原：fillStyle rgba(rune, alpha)＋shadowColor rgb(rune)＋shadowBlur 10 的 fillText）。畫了回傳 true。
      rune(ctx, r, x, y, th, alpha) {
        if (!(r.size > 0) || !(dpr > 0)) return false; // 字級或 dpr 不明：照原樣直接畫
        const px = Math.max(1, Math.round(r.size)), key = r.g + px;
        let s = runes.get(key);
        if (s === undefined && budget <= 0 && (s = prev.get(key)) !== undefined) { prev.delete(key); prev.set(key, s); } // 這幀預算用完：沿用上一階的圖並排到最新（沒有才照原樣直接畫）
        if (s === undefined) {
          if (budget <= 0) return false;
          budget--;
          ctx.font = `bold ${px}px ${font}`;
          const w = Math.ceil(ctx.measureText(r.g).width) + 2 * pad(RUNE_BLUR), h = Math.ceil(px * 1.4) + 2 * pad(RUNE_BLUR);
          if (!(w > 0 && h > 0)) { runes.set(key, null); ctx.font = `bold ${r.size}px ${font}`; return false; }
          s = sprite(w, h, (g) => {
            g.font = `bold ${px}px ${font}`; g.textAlign = 'center'; g.textBaseline = 'middle';
            g.shadowColor = g.fillStyle = `rgb(${th.rune})`; g.shadowBlur = RUNE_BLUR; g.fillText(r.g, w / 2, h / 2);
          });
          s = s && { c: s, w, h };
          runes.set(key, s);
          ctx.font = `bold ${r.size}px ${font}`;
        }
        if (!s) return false;
        const k = r.size / px;
        ctx.shadowBlur = 0; ctx.globalAlpha = alpha;
        ctx.drawImage(s.c, x - (s.w * k) / 2, y - (s.h * k) / 2, s.w * k, s.h * k);
        return true;
      },
    };
  }
  root.roOdinEyeGlow = Object.freeze({ create, BUDGET, PREV_MAX });
})(typeof window !== 'undefined' ? window : globalThis);
