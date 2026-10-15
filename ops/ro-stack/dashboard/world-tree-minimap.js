/* G8L-269 V3B. Presentation only; map cells and marker coordinates stay authoritative. */
(function(root) {
  'use strict';
  let image = null, loading = null;
  const appliesTo = name => name === 'g8l_hub';
  function load() {
    if (!loading) {
      const candidate = new Image();
      candidate.src = '/world-tree-v3b.png?v=g269-v3b-final';
      loading = candidate.decode().then(() => { image = candidate; }).catch(() => {
        loading = null; // Existing collision terrain remains the fallback.
      });
    }
    return loading;
  }
  function paint(ctx, width, height) {
    if (!image) return false;
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#10303c';
    ctx.fillRect(0, 0, width, height);
    // Expand the original 16-colour raster to the map edges, with no blocked-cell frame.
    ctx.drawImage(image, 8, 6, 240, 244, 0, 0, width, height);
    const side = Math.min(width, height) * 0.96;
    ctx.translate((width - side) / 2, (height - side) / 2);
    drawExistingFrame(ctx, side / 1000, '#d4d5b4', '#10303c');
    ctx.restore();
    return true;
  }
  root.roWorldTreeMinimap = {load, paint, appliesTo, ready: () => Boolean(image)};
})(globalThis);
