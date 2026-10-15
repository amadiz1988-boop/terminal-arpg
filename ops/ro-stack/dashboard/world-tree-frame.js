(function(root) {
  'use strict';
  function paint(ctx, s, INK, PAPER) {
    // outer ring
    ctx.strokeStyle = INK; ctx.lineWidth = 9 * s; ctx.beginPath(); ctx.arc(500*s, 470*s, 400*s, 0, Math.PI*2); ctx.stroke();
    ctx.lineWidth = 3 * s; ctx.beginPath(); ctx.arc(500*s, 470*s, 382*s, 0, Math.PI*2); ctx.stroke();
    // compass arrows N, W, E
    const arrow = (x, y, dx, dy, label, lx, ly) => {
      const px = -dy, py = dx; ctx.fillStyle = INK; ctx.beginPath();
      ctx.moveTo((x+dx*70)*s, (y+dy*70)*s); ctx.lineTo((x+px*22)*s, (y+py*22)*s); ctx.lineTo((x-dx*20)*s, (y-dy*20)*s); ctx.lineTo((x-px*22)*s, (y-py*22)*s); ctx.closePath(); ctx.fill();
      ctx.fillStyle = PAPER; ctx.beginPath(); ctx.moveTo((x+dx*62)*s, (y+dy*62)*s); ctx.lineTo((x+px*10)*s, (y+py*10)*s); ctx.lineTo(x*s, y*s); ctx.closePath(); ctx.fill();
      ctx.fillStyle = INK; ctx.font = `bold ${44*s}px Georgia, serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(label, lx*s, ly*s);
    };
    arrow(500, 80, 0, -1, 'N', 560, 40); arrow(110, 470, -1, 0, 'W', 70, 400); arrow(890, 470, 1, 0, 'E', 930, 400);
  }
  root.roWorldTreeFrame = {paint};
})(globalThis);
