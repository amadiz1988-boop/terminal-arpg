// Odin Eye's beam text capture. The eye owns the frame clock and calls grab() from its existing rAF; nothing runs at load.
(function attachOdinEyeText(root) {
  'use strict';
  // 使用者 11/28 同意：抓字每 ≥100 ms 一次、每次最多讀 40 個字的矩形（原 budget 600，規格寫 120；每幀 getBoundingClientRect ≤ 40 的上限更嚴，取 40）、
  // 同時被抓住的字最多 16 個。各列的矩形不在幀內讀：measureRows() 由 onRows／ResizeObserver／scroll 事件呼叫，幀內只讀候選字的矩形。
  const EVERY_MS = 100, READS = 40, MAX_TAKEN = 16, BEAM_I = 0.12;
  function create({ doc, log, st, dir: D, normal: NV, sm }) {
    // 光束脈衝抓字：只看脈衝中的光束附近那幾行；被抓的字在 DOM 裡包成隱形 span（文字內容不變），關閉後還原。
    let rowTop = new Float32Array(64), rowBottom = new Float32Array(64), rowLeft = new Float32Array(64), rowRight = new Float32Array(64);
    const rowEls = [], active = [], nodes = [], nodeRow = [];
    let rowCount = 0, lrLeft = 0, lrTop = 0, passAt = -1e9;
    function measureRows() {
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
    function grab(t) {
      const f = st.field;
      if (!st.opened || !f || st.taken.length >= MAX_TAKEN || t - passAt < EVERY_MS || !log.getBoundingClientRect || !doc.createRange) return;
      let n = 0;
      for (let i = 0; i < f.beams.length; i++) if (f.beams[i].I > BEAM_I) active[n++] = f.beams[i];
      active.length = n;
      if (!n) return;
      passAt = t;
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
      const range = doc.createRange();
      let reads = 0;
      for (let k = 0; k < n; k++) {
        const b = active[k];
        for (let r = 0; r < rowCount; r++) {
          if (!near(r, b)) continue;
          for (let ni = 0; ni < nodes.length; ni++) {
            if (nodeRow[ni] !== r) continue;
            const node = nodes[ni], text = node.nodeValue ?? '';
            for (let i = 0; i < text.length; i++) {
              if (!text[i].trim()) continue;
              if (reads >= READS) return;
              reads++;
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
              if (st.taken.length >= MAX_TAKEN) return;
              break; // 這個文字節點已切開，下一輪再看剩下的字
            }
          }
        }
      }
    }
    return { grab, measureRows };
  }
  root.roOdinEyeText = Object.freeze({ create });
})(typeof globalThis === 'object' ? globalThis : this);
