// World Tree "轉蛋" entry. The gacha has no Native NPC yet, so it cannot use SERVICE_ENTER travel:
// the server reports whether the character is already on the World Tree map and only then its panel opens, in the game page.
// Off the World Tree it first runs the 「回世界樹」 travel; its arrival result is the answer (no re-read, G8L-211 PK-W1).
import { worldTreeReturn, currentCharId, awayFromHub } from './world-tree-return.mjs?v=g197-v5';
import { gachaDuty } from './service-rotation.mjs';
import { toWorldTree, holdBack, dropBack } from './service-back.mjs';
import { takeLink } from './service-link.mjs';
import { loadStyle } from './service-shell.mjs';
const button = document.querySelector('[data-world-tree-service="gacha"]');
const note = button?.querySelector('small');
const UNAVAILABLE = '轉蛋暫時無法開啟';
let original = note?.textContent ?? '';
let busy = false;
// The god on the World Tree card is the machine that opens; taking it draws the next one.
const program = () => Promise.all([import('./poc/gacha-v1/app.js'), loadStyle('/poc/gacha-v1/styles.css')]);
// G8L-211 (user, 12/29: eight seconds after the arrival): the page is fetched while the trip runs, not after it: its program and the files its first screen asks
// (poc/gacha-v1/app.js loadGachaPage, the god's poster), by the same URLs, so it finds them on the device. One that fails is asked for again when the page opens.
const MEDIA = '/api/gacha/assets/';
const fetchAhead = async () => {
  const page = program(); void page.catch(() => {});
  const [gods] = await Promise.all(['gods/manifest-r2.json', 'gods/pools.json', 'exchange/manifest.json'].map(async file => {
    const response = await fetch(MEDIA + file, { credentials: 'same-origin' });
    return response.json();
  }));
  await new Promise(done => { const image = new Image(); image.onload = image.onerror = done; image.src = MEDIA + 'gods/' + gods.machines[gachaDuty.peek().machine - 1].poster; });
  await page;
};
const openGacha = async arrival => {
  const [{ mountGacha }] = await program();
  if (window.ServiceEntryContext?.navigate('gacha') === false) return; // another service is still on its way
  showPanel(panel => mountGacha(panel, { query: takeLink('gacha') ?? 'machine=' + gachaDuty.take().machine, onClose: toWorldTree, arrival }));
};
// Its panel, beside the other services'. Whatever takes the page away (X, a menu key, another service, 上一頁, another character) takes the
// `active` class with it, and that alone puts the gacha away: film, push listeners, timers and a draw on screen.
let panel = null, mounted = null;
function closePanel() { mounted?.dispose(); mounted = null; dropBack(); }
function showPanel(mount) {
  globalThis.roNpcTalkEnd?.(); // 正在和 NPC 聊天：好好結束（app.js）
  if (!panel) {
    panel = Object.assign(document.createElement('section'), { id: 'gacha', className: 'panel' });
    document.querySelector('#auction').after(panel);
    new MutationObserver(() => { if (mounted && !panel.classList.contains('active')) closePanel(); }).observe(panel, { attributes: true, attributeFilter: ['class'] });
    window.addEventListener('merchant-scope-reset', () => { if (mounted) toWorldTree(); });
  }
  closePanel();
  for (const other of document.querySelectorAll('.panel')) other.classList.remove('active');
  panel.classList.add('active');
  mounted = mount(panel);
  holdBack(toWorldTree);
}
const readEntry = async () => {
  const response = await fetch('/api/gacha', { credentials: 'same-origin', cache: 'no-store' });
  return response.ok ? await response.json() : null;
};
button?.addEventListener('click', async () => {
  if (busy) return; busy = true; button.setAttribute('aria-busy', 'true');
  if (note && note.textContent !== UNAVAILABLE) original = note.textContent; // the home keeps this line current (world-tree-home.mjs)
  try {
    const entry = awayFromHub(currentCharId()) ? { onHub: false } : await readEntry();
    if (entry?.onHub) { await openGacha(); return; }
    if (entry) {
      const travel = await worldTreeReturn.run(currentCharId(), { page: fetchAhead().catch(() => {}) });
      if (['ARRIVED', 'ALREADY_ON_HUB'].includes(travel.status)) { await openGacha(travel.commandId); return; }
      if (travel.status !== 'FAILED' && note) note.textContent = UNAVAILABLE;
    } else if (note) note.textContent = UNAVAILABLE;
    setTimeout(() => { if (note) note.textContent = original; }, 3000);
  } catch {
    if (note) note.textContent = UNAVAILABLE;
  } finally { busy = false; button.removeAttribute('aria-busy'); }
});
