// World Tree "轉蛋" entry. The gacha has no Native NPC yet, so it cannot use SERVICE_ENTER travel:
// the server reports whether the character is already on the World Tree map and only then the full page opens.
const button = document.querySelector('[data-world-tree-service="gacha"]');
const note = button?.querySelector('small');
const original = note?.textContent ?? '';
let busy = false;
button?.addEventListener('click', async () => {
  if (busy) return; busy = true; button.setAttribute('aria-busy', 'true');
  try {
    const response = await fetch('/api/gacha', { credentials: 'same-origin', cache: 'no-store' });
    const entry = response.ok ? await response.json() : null;
    if (entry?.onHub) { location.assign('/poc/gacha-v1/live.html'); return; }
    if (note) note.textContent = entry ? '請先前往世界樹再開啟' : '轉蛋暫時無法開啟';
    setTimeout(() => { if (note) note.textContent = original; }, 3000);
  } catch {
    if (note) note.textContent = '轉蛋暫時無法開啟';
  } finally { busy = false; button.removeAttribute('aria-busy'); }
});
