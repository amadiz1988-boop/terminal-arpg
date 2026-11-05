// Odin Eye's beam text capture. The eye owns the frame clock and calls grab() from its existing rAF; nothing runs at load.
(function attachOdinEyeText(root) {
  'use strict';
  function create({ doc, log, st, dir: D, normal: NV, sm }) {
    // 光束脈衝抓字：只看脈衝中的光束附近那幾行；被抓的字在 DOM 裡包成隱形 span（文字內容不變），關閉後還原。
    function grab(t) {
      const f = st.field;
      if (!st.opened || !log.getBoundingClientRect || !doc.createRange) return;
      const active = f.beams.filter((b) => b.I > 0.12);
      if (!active.length) return;
      const lr = log.getBoundingClientRect(), range = doc.createRange();
      let budget = 600, taken = 0;
      for (const b of active) {
        for (const row of log.children) {
          if (budget <= 0 || taken >= 16) return;
          const rr = row.getBoundingClientRect(), top = rr.top - lr.top, bottom = rr.bottom - lr.top;
          if (bottom < b.y - 40 || top > b.y + 90 || rr.right - lr.left < b.x - 60 || rr.left - lr.left > b.x + 60) continue;
          const walker = doc.createTreeWalker(row, 4);
          const nodes = [];
          for (let n = walker.nextNode(); n; n = walker.nextNode()) if (!n.parentElement?.classList?.contains('odin-eye-taken')) nodes.push(n);
          for (const node of nodes) {
            const text = node.nodeValue ?? '';
            for (let i = 0; i < text.length && budget > 0; i++) {
              if (!text[i].trim()) continue;
              budget--;
              range.setStart(node, i); range.setEnd(node, i + 1);
              const cr = range.getBoundingClientRect(), cx = (cr.left + cr.right) / 2 - lr.left, cy = (cr.top + cr.bottom) / 2 - lr.top;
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
              taken++;
              break; // 這個文字節點已切開，下一輪再看剩下的字
            }
          }
        }
      }
    }
    return { grab };
  }
  root.roOdinEyeText = Object.freeze({ create });
})(typeof globalThis === 'object' ? globalThis : this);
