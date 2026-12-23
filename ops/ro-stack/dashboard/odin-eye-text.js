// Odin Eye's beam text capture. The eye owns the frame clock and calls grab() from its existing rAF; nothing runs at load.
(function attachOdinEyeText(root) {
  'use strict';
  // 使用者 11/28 同意：抓字每 ≥100 ms 一次、一個 pass 最多讀 120 個字的矩形（budget 600→120），分多幀續跑、每幀 ≤ 40 次讀取（S-D 上限）、
  // 同時被抓住的字最多 16 個。各列的矩形：measureRows()（onRows／ResizeObserver／scroll 事件）只記「動過了」，下一個真的要抓字的 pass 才量一次
  // （g211-fps-main：以前每批戰鬥紀錄把 220 列量兩遍，而全開、沒有光束在跳的時候根本不抓字）；其他幀只讀候選字的矩形。
  const EVERY_MS = 100, READS = 40, PASS_READS = 120, MAX_TAKEN = 16, BEAM_I = 0.12;
  function create({ doc, log, st, dir: D, normal: NV, sm }) {
    // 光束脈衝抓字：只看脈衝中的光束附近那幾行；被抓的字在 DOM 裡包成隱形 span（文字內容不變），關閉後還原。
    let rowTop = new Float32Array(64), rowBottom = new Float32Array(64), rowLeft = new Float32Array(64), rowRight = new Float32Array(64);
    const rowEls = [], active = [], nodes = [], nodeRow = [];
    let rowCount = 0, lrLeft = 0, lrTop = 0, passAt = -1e9, moved = false;
    function measureRows() { moved = true; gen++; }
    function measure() {
      moved = false;
      if (!log.getBoundingClientRect) return;
      const lr = log.getBoundingClientRect(), kids = log.children, n = kids.length;
      if (n > rowTop.length) { rowTop = new Float32Array(n * 2); rowBottom = new Float32Array(n * 2); rowLeft = new Float32Array(n * 2); rowRight = new Float32Array(n * 2); }
      lrLeft = lr.left; lrTop = lr.top;
      for (let i = 0; i < n; i++) {
        const row = kids[i], rr = row.getBoundingClientRect();
        rowEls[i] = row; rowTop[i] = rr.top - lr.top; rowBottom[i] = rr.bottom - lr.top; rowLeft[i] = rr.left - lr.left; rowRight[i] = rr.right - lr.left;
      }
      rowEls.length = rowCount = n;
    }
    function near(r, b) { return !(rowBottom[r] < b.y - 40 || rowTop[r] > b.y + 90 || rowRight[r] < b.x - 60 || rowLeft[r] > b.x + 60); }
    // 一個 pass 最多讀 PASS_READS 個字，分成多幀續跑（每幀 ≤ READS）；游標存在 pass 裡，掛在既有 rAF，不加計時器。
    // 列重新量測（內容／捲動／縮放）→ gen 變了 → 目前 pass 作廢重來；關眼或已抓滿 → pass 丟掉。
    const P = { k: 0, r: 0, ni: 0, i: 0, reads: 0, gen: 0, range: null }; // 游標物件只有一個，重複使用
    let pass = null, gen = 0;
    function startPass(t) {
      const f = st.field;
      let n = 0;
      for (let i = 0; i < f.beams.length; i++) if (f.beams[i].I > BEAM_I) active[n++] = f.beams[i];
      active.length = n;
      if (!n) return;
      passAt = t;
      if (moved) measure();
      let any = false;
      for (let k = 0; k < n && !any; k++) for (let r = 0; r < rowCount; r++) if (near(r, active[k])) { any = true; break; }
      if (!any) return;
      // 一次走過 LOG 的文字節點（文件順序＝列順序），記下各節點屬於哪一列；被抓的字已在 taken span 裡，略過。
      const walker = doc.createTreeWalker(log, 4);
      nodes.length = nodeRow.length = 0;
      let cur = 0;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.parentElement?.classList?.contains('odin-eye-taken')) continue;
        while (cur < rowCount && !rowEls[cur].contains(node)) cur++;
        if (cur >= rowCount) break;
        nodes.push(node); nodeRow.push(cur);
      }
      P.k = P.r = P.ni = P.i = P.reads = 0; P.gen = gen; P.range ??= doc.createRange();
      pass = P;
    }
    function grab(t) {
      const f = st.field;
      if (!st.opened || !f || !log.getBoundingClientRect || !doc.createRange) { pass = null; return; }
      if (st.taken.length >= MAX_TAKEN) { pass = null; return; }
      if (pass && pass.gen !== gen) pass = null;
      if (!pass) { if (t - passAt < EVERY_MS) return; startPass(t); if (!pass) return; }
      const p = pass, range = p.range, n = active.length;
      let frameReads = 0;
      for (; p.k < n; p.k++, p.r = 0) {
        const b = active[p.k];
        for (; p.r < rowCount; p.r++, p.ni = 0) {
          if (!near(p.r, b)) continue;
          for (; p.ni < nodes.length; p.ni++, p.i = 0) {
            if (nodeRow[p.ni] !== p.r) continue;
            const node = nodes[p.ni], text = node.nodeValue ?? '';
            for (; p.i < text.length; p.i++) {
              const i = p.i;
              if (!text[i].trim()) continue;
              if (p.reads >= PASS_READS) { pass = null; return; }
              if (frameReads >= READS) return; // 本幀讀滿，游標留著下一幀續跑
              frameReads++; p.reads++;
              range.setStart(node, i); range.setEnd(node, i + 1);
              const cr = range.getBoundingClientRect(), cx = (cr.left + cr.right) / 2 - lrLeft, cy = (cr.top + cr.bottom) / 2 - lrTop;
              if (f.S(cx, cy) < 0) continue;
              const along = (cx - b.x) * D.x + (cy - b.y) * D.y, perp = (cx - b.x) * NV.x + (cy - b.y) * NV.y;
              if (along < -90 || along > 40) continue;
              if (b.I * Math.exp(-((perp / 34) ** 2)) * sm((along + 90) / 90) <= 0.12) continue;
              const cs = root.getComputedStyle?.(node.parentElement);
              const span = doc.createElement('span');
              span.className = 'odin-eye-taken';
              const rest = node.splitText(i);
              rest.splitText(1);
              rest.replaceWith(span); span.append(rest);
              st.taken.push(span);
              st.flyers.push({ ch: text[i], c: cs?.color || '#e8eef6', font: cs ? `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}` : '14px sans-serif', b, along, perp, born: t, w: cr.width || 8 });
              if (st.taken.length >= MAX_TAKEN) { pass = null; return; }
              break; // 這個文字節點已切開，下一輪再看剩下的字
            }
          }
        }
      }
      pass = null;
    }
    return { grab, measureRows };
  }
  root.roOdinEyeText = Object.freeze({ create });
})(typeof globalThis === 'object' ? globalThis : this);
