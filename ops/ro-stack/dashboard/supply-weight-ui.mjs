// G8L-222 supply weight sliders: markup and in-place updates while dragging.
// State is { weights: {itemId: bp}, cap, carriedBp, budget, plan }; math lives in supply-weight-alloc.mjs.
import { estimateBp, fromBp, sumBp } from './supply-weight-alloc.mjs';

const fmt = (bp) => String(Number(fromBp(bp).toFixed(2)));
const fmt1 = (bp) => fromBp(bp).toFixed(1);

export const ZENY_SHORT_TIP = 'Zeny 不足，實際購買量會少於設定';

const subText = (state, id, bp) => bp > 0
  ? '購買最大負重的 ' + fmt1(bp) + '%' + (state.plan ? '・' + state.plan.counts[id] + ' 瓶' : '') : '0% 不購買';

export function weightSection(state, potions, { ico, esc }) {
  const capBp = state.cap * 100;
  const segs = ['<i class="sw-seg is-bag" data-sw-seg="bag"></i>',
    ...potions.map((p) => '<i class="sw-seg sw-c' + (p.tone ?? 0) + '" data-sw-seg="' + p.id + '"></i>')].join('');
  const rows = potions.map((p) => {
    const bp = state.weights[p.id] ?? 0;
    return '<div class="hs-row is-stack sw-row" data-sw-row="' + p.id + '">' + ico(p.icon, '•') +
      '<div class="hs-txt"><b>' + esc(p.name) + '</b><small data-sw-sub="' + p.id + '">' + subText(state, p.id, bp) + '</small></div>' +
      '<label class="hs-ctl sw-num"><input type="number" inputmode="decimal" data-swn="' + p.id + '" min="0" max="' + fmt(state.budget) + '" step="0.01" value="' + fmt(bp) +
      '" aria-label="' + esc(p.name) + ' 百分比"><span>%</span></label>' +
      '<div class="hs-below"><div class="hs-slider sw-slider"><input type="range" data-sw="' + p.id + '" min="0" max="' + fmt(state.budget) +
      '" step="0.01" value="' + fmt(bp) + '" aria-label="' + esc(p.name) + ' 負重百分比"></div></div></div>';
  }).join('');
  return '<div class="sw-budget" data-sw-budget data-cap="' + capBp + '"><div class="sw-bar">' + segs + '</div>' +
    '<p class="sw-legend" data-sw-legend></p><p class="sw-estimate" data-sw-estimate hidden></p>' +
    '<p class="sw-zeny" data-sw-zeny role="status" hidden></p></div>' + rows;
}

export function budgetText(state) {
  const used = sumBp(state.weights); const left = state.budget - used;
  return (state.carriedBp === null ? '身上物品重量未知・' : '身上 ' + fmt1(state.carriedBp) + '%・') + '藥水 ' + fmt1(used) + '%・' +
    (left >= 0 ? '剩餘 ' + fmt1(left) + '%' : '超出 ' + fmt1(-left) + '%') + '／最多 ' + (state.cap - 1) + '%（回城 ' + state.cap + '%）';
}

// Unknown carried or max weight (carriedBp null): no estimate rather than a guess.
export const estimateText = (state) => (state.carriedBp === null || state.carriedBp === undefined ? ''
  : '預估買完後負重 ' + fmt(estimateBp(state.weights, state.carriedBp)) + '%');

export const zenyText = (state) => (state.plan?.zenyShort
  ? ZENY_SHORT_TIP + '（需要 ' + state.plan.cost.toLocaleString('en-US') + '，持有 ' + state.plan.zeny.toLocaleString('en-US') + ' Zeny）' : '');

// Inline style attributes are dropped by the page CSP, so widths go through CSSOM.
export function syncWeightDom(root, state) {
  const capBp = state.cap * 100;
  const pct = (bp) => Math.max(0, Math.min(100, bp * 100 / capBp)) + '%';
  root.querySelectorAll('[data-sw-seg]').forEach((seg) => {
    const key = seg.dataset.swSeg;
    seg.style.width = pct(key === 'bag' ? (state.carriedBp ?? 0) : (state.weights[key] ?? 0));
  });
  const legend = root.querySelector('[data-sw-legend]');
  if (legend) { legend.textContent = budgetText(state); legend.classList.toggle('is-over', sumBp(state.weights) > state.budget); }
  const estimate = root.querySelector('[data-sw-estimate]');
  if (estimate) { estimate.textContent = estimateText(state); estimate.hidden = !estimate.textContent; }
  const zeny = root.querySelector('[data-sw-zeny]');
  if (zeny) { zeny.textContent = zenyText(state); zeny.hidden = !state.plan?.zenyShort; }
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
    if (sub) sub.textContent = subText(state, id, bp);
  }
}
