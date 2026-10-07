// Full-page same-origin navigation preserves Dashboard's DENY frame policy.
async function refreshBadge() {
  if (document.hidden || document.querySelector('#game')?.classList.contains('hidden')) return;
  try {
    const response = await fetch('/api/auction/mail/summary', { credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) return;
    const { count, unread } = await response.json(), badge = document.querySelector('#mainMailBadge');
    if (badge) { badge.textContent = count >= 100 ? ' !' : unread > 0 ? ' ●' : ''; badge.style.color = '#d23b47'; }
  } catch {}
}
export function openAuction(tab = 'market') {
  location.assign('/poc/auction-v1/live.html?tab=' + (tab === 'mail' ? 'mail' : 'market'));
}
document.querySelector('[data-tab="mail"]')?.addEventListener('click', () => openAuction('mail'));
document.querySelector('#mailOpen')?.addEventListener('click', () => openAuction('mail'));
// Integration seam for the World Tree generator. That generator and AUCTION
// service_enter are absent from this source baseline; no invented teleport.
window.addEventListener('world-tree:auction', () => openAuction('market'));
window.addEventListener('focus', refreshBadge);
document.addEventListener('visibilitychange', refreshBadge);
const game = document.querySelector('#game');
if (game) new MutationObserver(refreshBadge).observe(game, { attributes: true, attributeFilter: ['class'] });
const badgeTimer = setInterval(refreshBadge, 30000);
window.addEventListener('pagehide', () => clearInterval(badgeTimer), { once: true });
void refreshBadge();
