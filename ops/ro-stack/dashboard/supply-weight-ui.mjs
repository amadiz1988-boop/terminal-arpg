// G8L-222 supply weight sliders: markup and in-place updates while dragging.
// State is { weights: {itemId: bp}, cap, bagBp, budget }; math lives in supply-weight-alloc.mjs.
import { fromBp, sumBp } from './supply-weight-alloc.mjs';

const fmt = (bp) => String(Number(fromBp(bp).toFixed(2)));
const fmt1 = (bp) => fromBp(bp).toFixed(1);

export function weightSection(state, potions, { ico, esc }) {
  const capBp = state.cap * 100;
  const segs = ['<i class="sw-seg is-bag" data-sw-seg="bag"></i>',
    ...potions.map((p) => '<i class="sw-seg sw-c' + (p.tone ?? 0) + '" data-sw-seg="' + p.id + '"></i>')].join('');
  const rows = potions.map((p) => {
    const bp = state.weights[p.id] ?? 0;
    return '<div class="hs-row is-stack sw-row" data-sw-row="' + p.id + '">' + ico(p.icon, '•') +
      '<div class="hs-txt"><b>' + esc(p.name) + '</b><small data-sw-sub="' + p.id + '">' + (bp > 0 ? '最多帶到最大負重的 ' + fmt1(bp) + '%' : '0% 不購買') + '</small></div>' +
      '<label class="hs-ctl sw-num"><input type="number" inputmode="decimal" data-swn="' + p.id + '" min="0" max="' + fmt(state.budget) + '" step="0.01" value="' + fmt(bp) +
      '" aria-label="' + esc(p.name) + ' 百分比"><span>%</span></label>' +
      '<div class="hs-below"><div class="hs-slider sw-slider"><input type="range" data-sw="' + p.id + '" min="0" max="' + fmt(state.budget) +
      '" step="0.01" value="' + fmt(bp) + '" aria-label="' + esc(p.name) + ' 負重百分比"></div></div></div>';
  }).join('');
  return '<div class="sw-budget" data-sw-budget data-cap="' + capBp + '"><div class="sw-bar">' + segs + '</div>' +
    '<p class="sw-legend" data-sw-legend></p></div>' + rows;
}

export function budgetText(state) {
  const used = sumBp(state.weights); const left = state.budget - used;
  return (state.bagBp === null ? '背包重量未知・' : '背包 ' + fmt1(state.bagBp) + '%・') + '藥水 ' + fmt1(used) + '%・' +
    (left >= 0 ? '剩餘 ' + fmt1(left) + '%' : '超出 ' + fmt1(-left) + '%') + '／上限 ' + state.cap + '%';
}

// Inline style attributes are dropped by the page CSP, so widths go through CSSOM.
export function syncWeightDom(root, state) {
  const capBp = state.cap * 100;
  const pct = (bp) => Math.max(0, Math.min(100, bp * 100 / capBp)) + '%';
  root.querySelectorAll('[data-sw-seg]').forEach((seg) => {
    const key = seg.dataset.swSeg;
    seg.style.width = pct(key === 'bag' ? (state.bagBp ?? 0) : (state.weights[key] ?? 0));
  });
  const legend = root.querySelector('[data-sw-legend]');
  if (legend) { legend.textContent = budgetText(state); legend.classList.toggle('is-over', sumBp(state.weights) > state.budget); }
  for (const [id, bp] of Object.entries(state.weights)) {
    const range = root.querySelector('[data-sw="' + id + '"]');
    if (range) {
      range.max = fmt(state.budget);
      if (document.activeElement !== range) range.value = fmt(bp);
      range.style.setProperty('--p', (state.budget ? bp * 100 / state.budget : 0) + '%');
    }
    const num = root.querySelector('[data-swn="' + id + '"]');
    if (num) { num.max = fmt(state.budget); if (document.activeElement !== num) num.value = fmt(bp); }
    const sub = root.querySelector('[data-sw-sub="' + id + '"]');
    if (sub) sub.textContent = bp > 0 ? '最多帶到最大負重的 ' + fmt1(bp) + '%' : '0% 不購買';
  }
}
