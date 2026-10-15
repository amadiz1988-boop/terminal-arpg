/* G8L-269 V3B. Presentation only; map cells and marker coordinates stay authoritative. */
(function(root) {
  'use strict';
  const crop = Object.freeze({x: 8, y: 6, width: 240, height: 244});
  const paper = '#10303c';
  let image = null, loading = null, failed = false;
  const appliesTo = name => name === 'g8l_hub';
  function load() {
    if (!loading && !failed) {
      const candidate = new Image();
      candidate.src = '/world-tree-v3b.png?v=g269-v3b-final';
      loading = candidate.decode().then(() => { image = candidate; }).catch(() => {
        failed = true; // Keep the settled promise; retry only after a page reload.
      });
    }
    return loading;
  }
  function paint(ctx, rect) {
    if (!image || typeof root.roWorldTreeFrame?.paint !== 'function') return false;
    const {x, y, width, height} = rect;
    // Cover the viewport without stretching the raster or changing collision cells.
    const scale = Math.max(width / crop.width, height / crop.height);
    const sourceWidth = width / scale, sourceHeight = height / scale;
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = paper;
    ctx.fillRect(x, y, width, height);
    ctx.drawImage(image, crop.x + (crop.width - sourceWidth) / 2,
      crop.y + (crop.height - sourceHeight) / 2, sourceWidth, sourceHeight,
      x, y, width, height);
    const side = Math.min(width, height) * 0.96;
    ctx.translate(x + (width - side) / 2, y + (height - side) / 2);
    root.roWorldTreeFrame.paint(ctx, side / 1000, '#d4d5b4', paper);
    ctx.restore();
    return true;
  }
  root.roWorldTreeMinimap = {load, paint, appliesTo,
    ready: () => Boolean(image && typeof root.roWorldTreeFrame?.paint === 'function')};
})(globalThis);
