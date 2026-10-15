import {registerServiceEntry} from './service-entry.mjs';
import {serviceRequest} from './service-entry-session.mjs';

// Read-only entry hint. Native still owns admission, receipt and readiness.
const auctionEntry = document.querySelector('[data-world-tree-service="auction"]');
let auctionEntryChecking = false, auctionEntryAdmitted = false;
auctionEntry?.addEventListener('click', async event => {
  if (auctionEntryAdmitted) return;
  event.stopImmediatePropagation();
  if (auctionEntryChecking) return;
  auctionEntryChecking = true;
  const hint = auctionEntry.querySelector('small');
  try {
    const charId = Number(window.getServiceEntryIdentity?.());
    if (!Number.isSafeInteger(charId) || charId <= 0) throw Error('AUCTION_ENTRY_NOT_READY');
    const [{ownership}, controller] = await Promise.all([
      serviceRequest('/api/ro/agents/' + charId + '/ownership'),
      serviceRequest('/api/ro/agents/' + charId + '/controller'),
    ]);
    const live = controller?.liveStatus;
    if (Number(window.getServiceEntryIdentity?.()) !== charId ||
        ownership?.charId !== charId || ownership.owner !== 'SERVER_AGENT' ||
        ownership.ownershipState !== 'SERVER_AGENT' || ownership.agentEnabled !== true ||
        ownership.agentMode !== 'PERSISTENT_IDLE' || !Number.isSafeInteger(ownership.revision) || ownership.revision < 1 ||
        controller?.charId !== charId || controller.available !== true ||
        controller.controller !== 'SERVER_AGENT' || controller.ownershipState !== 'SERVER_AGENT' ||
        controller.agentEnabled !== true || controller.revision !== ownership.revision ||
        live?.fresh !== true || live.resident !== true || live.revision !== ownership.revision ||
        live.map !== 'g8l_hub' || live.phase !== 'IDLE') throw Error('AUCTION_ENTRY_NOT_READY');
    if (hint) hint.textContent = '寄售、收購與交易郵件';
    auctionEntryAdmitted = true;
    try { auctionEntry.click(); } finally { auctionEntryAdmitted = false; }
  } catch {
    if (hint) hint.textContent = '請先到世界樹並停止掛機，再開啟拍賣';
  } finally { auctionEntryChecking = false; }
}, true);


// Full-page same-origin navigation preserves Dashboard's DENY frame policy.
async function refreshBadge() {
  if (document.hidden || document.querySelector('#game')?.classList.contains('hidden')) return;
  try {
    const response = await fetch('/api/auction/mail/summary', { credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) return;
    const { count, unread } = await response.json(), badge = document.querySelector('#mainMailBadge');
    if (![count, unread].every(n => Number.isSafeInteger(n) && n >= 0)) return;
    const game = document.querySelector('#game');
    if (game) { game.dataset.auctionMailCount = String(count); game.dataset.auctionMailUnread = String(unread); }
    if (badge) badge.textContent = count >= 100 ? '!' : unread > 0 ? '●' : '';
    window.dispatchEvent(new CustomEvent('auction:mail-summary', {detail:{count, unread}}));
  } catch {}
}
export function openAuction(tab = 'market') {
  location.assign('/poc/auction-v1/live.html?tab=' + (tab === 'mail' ? 'mail' : 'market'));
}
document.querySelector('[data-tab="mail"]')?.addEventListener('click', () => openAuction('mail'));
document.querySelector('#mailOpen')?.addEventListener('click', () => openAuction('mail'));
// ServiceEntrySession owns receipt, controller/readback and complete-media gates.
// A same-Hub pending mount remains inert until its activation callback is called.
registerServiceEntry('AUCTION', {preview:true, mount({host, snapshot, pending, isCurrent}) {
  const activate = current => {
    if (!isCurrent()) return;
    if (!current?.available || !current.consistent || current.map !== 'g8l_hub' ||
        current.charId !== Number(window.getServiceEntryIdentity?.()) ||
        !current.services?.some(s => s.serviceKind === 'AUCTION' && s.npcName === 'G8L_HubAuction' && s.targetMap === 'g8l_hub'))
      throw Error('AUCTION_ENTRY_NOT_READY');
    // Clear the settled service view so closing the full-page auction returns home.
    if (window.ServiceEntryContext.navigate('quests') === false) throw Error('AUCTION_ENTRY_BUSY');
    openAuction('market');
  };
  if (pending) { host.textContent = '正在確認拍賣場入口'; return activate; }
  return activate(snapshot);
}});
window.addEventListener('focus', refreshBadge);
document.addEventListener('visibilitychange', refreshBadge);
const game = document.querySelector('#game');
if (game) new MutationObserver(refreshBadge).observe(game, { attributes: true, attributeFilter: ['class'] });
const badgeTimer = setInterval(refreshBadge, 30000);
window.addEventListener('pagehide', () => clearInterval(badgeTimer), { once: true });
void refreshBadge();
