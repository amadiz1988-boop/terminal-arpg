// G8L-222 isolated preview of the real Hunt Settings component with the mock
// /api/config transport. ?mockSupply=1 is required; &demo=shrink drags 橙色藥水 to 50%;
// &zeny=<n> sets the sample zeny (default 500000); &carried=unknown previews carriedWeight=null.
import { createMockAdapter } from './mock-adapter.mjs';
import '/hunt-settings.js';

const params = new URLSearchParams(location.search);
const root = document.getElementById('configEditor');
if (params.get('mockSupply') !== '1') {
  root.innerHTML = '<p class="note">此預覽只使用模擬資料，請加上 ?mockSupply=1。</p>';
} else {
  const zeny = params.has('zeny') ? Number(params.get('zeny')) : undefined;
  const carriedWeight = params.get('carried') === 'unknown' ? null : undefined;
  const adapter = createMockAdapter({ fail: params.get('fail') || null, zeny, carriedWeight });
  await window.GhostIslandHuntSettings.mount(root, { getContext: () => ({ classId: 0, skills: [], inventory: [] }), adapter });
  root.querySelector('[data-tab="supply"]').click();
  if (params.get('demo') === 'shrink') {
    const orange = root.querySelector('[data-sw="502"]');
    orange.value = '50';
    orange.dispatchEvent(new Event('input', { bubbles: true }));
    orange.dispatchEvent(new Event('change', { bubbles: true }));
  }
  if (params.get('scroll') === 'weights') root.querySelector('[data-sw-budget]')?.scrollIntoView();
  // Layout probes for headless checks: horizontal overflow and the smallest weight control height.
  const html = document.documentElement;
  html.dataset.overflowX = String(html.scrollWidth > window.innerWidth);
  html.dataset.minTarget = String(Math.min(...[...root.querySelectorAll('[data-sw],[data-swn]')].map((el) => el.getBoundingClientRect().height)));
  html.dataset.innerWidth = String(window.innerWidth);
  html.dataset.ready = 'true';
}
