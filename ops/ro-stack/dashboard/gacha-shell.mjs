// World Tree "轉蛋" entry. The gacha has no Native NPC yet, so it cannot use SERVICE_ENTER travel:
// the server reports whether the character is already on the World Tree map and only then the full page opens.
// Off the World Tree it first runs the 「回世界樹」 travel; its arrival result is the answer (no re-read, G8L-211 PK-W1).
import { worldTreeReturn, currentCharId } from './world-tree-return.mjs?v=g197-v5';
import { gachaDuty } from './service-rotation.mjs';
const button = document.querySelector('[data-world-tree-service="gacha"]');
const note = button?.querySelector('small');
const UNAVAILABLE = '轉蛋暫時無法開啟';
let original = note?.textContent ?? '';
let busy = false;
// The god on the World Tree card is the machine that opens; taking it draws the next one.
const openGacha = () => location.assign('/poc/gacha-v1/live.html?machine=' + gachaDuty.take().machine);
const readEntry = async () => {
  const response = await fetch('/api/gacha', { credentials: 'same-origin', cache: 'no-store' });
  return response.ok ? await response.json() : null;
};
button?.addEventListener('click', async () => {
  if (busy) return; busy = true; button.setAttribute('aria-busy', 'true');
  if (note && note.textContent !== UNAVAILABLE) original = note.textContent; // the home keeps this line current (world-tree-home.mjs)
  try {
    const entry = await readEntry();
    if (entry?.onHub) { openGacha(); return; }
    if (entry) {
      const travel = await worldTreeReturn.run(currentCharId());
      if (['ARRIVED', 'ALREADY_ON_HUB'].includes(travel.status)) { openGacha(); return; }
      if (travel.status !== 'FAILED' && note) note.textContent = UNAVAILABLE;
    } else if (note) note.textContent = UNAVAILABLE;
    setTimeout(() => { if (note) note.textContent = original; }, 3000);
  } catch {
    if (note) note.textContent = UNAVAILABLE;
  } finally { busy = false; button.removeAttribute('aria-busy'); }
});
