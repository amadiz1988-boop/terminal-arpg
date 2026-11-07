// G8L-211 奧丁之眼牆面封邊（本案自加，原廠沒有 LOG 內嵌畫布）：開眼建置時算一次，odin-eye.js 只留呼叫。
(function attachOdinEyeSeam(root) {
  'use strict';
  const CAP_RIM = 3;
  // LOG 鋸齒邊走三角形、牆面走平滑輪廓，兩者之間會直接露出地圖。把「輪廓的 LOG 側」與「鋸齒邊外緣」
  // 封成實心牆面、限制在崩掉的三角形內，烘進同一張牆面貼圖：每幀仍只畫一次。
  function capWall(field, out, makeCanvas) {
    const { W, H, gw, gh, q, DF, shards, revShards } = field;
    const zone = makeCanvas(gw, gh), zg = zone?.getContext?.('2d');
    const full = makeCanvas(W, H), g = full?.getContext?.('2d');
    if (!zg || !g) return;
    const img = zg.createImageData(gw, gh);
    for (let i = 0; i < gw * gh; i++)
      if (DF[i] > -2 * q) { img.data[i * 4] = 21; img.data[i * 4 + 1] = 19; img.data[i * 4 + 2] = 30; img.data[i * 4 + 3] = 255; }
    zg.putImageData(img, 0, 0);
    g.drawImage(zone, 0, 0, W, H);
    const trace = (list) => { g.beginPath(); for (const s of list) { g.moveTo(s.p[0][0], s.p[0][1]); g.lineTo(s.p[1][0], s.p[1][1]); g.lineTo(s.p[2][0], s.p[2][1]); g.closePath(); } };
    g.strokeStyle = '#15131e'; g.lineWidth = CAP_RIM * 2; g.lineJoin = 'round';
    trace(shards.filter((s) => !s.rev)); g.stroke();
    g.globalCompositeOperation = 'destination-in';
    trace(revShards); g.fill();
    g.globalCompositeOperation = 'source-over';
    g.drawImage(full, 0, 0); // 三角形交點的光柵覆蓋率不滿，自疊一次補實
    g.drawImage(out.wallTex, 0, 0, W, H);
    out.wallTex = full;
  }
  root.roOdinEyeSeam = Object.freeze({ capWall });
})(typeof globalThis === 'object' ? globalThis : this);
