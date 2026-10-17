// World Tree "轉蛋" entry. The gacha has no Native NPC yet, so it cannot use SERVICE_ENTER travel:
// the server reports whether the character is already on the World Tree map and only then the full page opens.
// Off the World Tree it first runs the 「回世界樹」 travel and re-checks the server gate after arrival.
import { worldTreeReturn, currentCharId } from './world-tree-return.mjs?v=g197-v5';
const button = document.querySelector('[data-world-tree-service="gacha"]');
const note = button?.querySelector('small');
const original = note?.textContent ?? '';
let busy = false;
const readEntry = async () => {
  const response = await fetch('/api/gacha', { credentials: 'same-origin', cache: 'no-store' });
  return response.ok ? await response.json() : null;
};
button?.addEventListener('click', async () => {
  if (busy) return; busy = true; button.setAttribute('aria-busy', 'true');
  try {
    let entry = await readEntry();
    if (entry?.onHub) { location.assign('/poc/gacha-v1/live.html'); return; }
    if (entry) {
      const travel = await worldTreeReturn.run(currentCharId());
      if (['ARRIVED', 'ALREADY_ON_HUB'].includes(travel.status)) {
        entry = await readEntry();
        if (entry?.onHub) { location.assign('/poc/gacha-v1/live.html'); return; }
      }
      if (travel.status !== 'FAILED' && note) note.textContent = '轉蛋暫時無法開啟';
    } else if (note) note.textContent = '轉蛋暫時無法開啟';
    setTimeout(() => { if (note) note.textContent = original; }, 3000);
  } catch {
    if (note) note.textContent = '轉蛋暫時無法開啟';
  } finally { busy = false; button.removeAttribute('aria-busy'); }
});
