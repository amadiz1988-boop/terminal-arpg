import {registerServiceEntry} from './service-entry.mjs';
import {serviceRequest} from './service-entry-session.mjs';
import {worldTreeReturn, hubReturnMessage} from './world-tree-return.mjs?v=g197-v4';
import {createAuctionAutoEntry, auctionEntryMessage} from './auction-entry-flow.mjs';

// G8L-112: one press brings the character to the World Tree (stop idling + G8L-197 travel overlay), waits for
// g8l_hub + IDLE and then runs the existing auction entry. Native still owns admission, receipt and readiness.
const auctionEntry = document.querySelector('[data-world-tree-service="auction"]');
const AUCTION_HINT = '寄售、收購與交易郵件';
const auctionAutoEntry = createAuctionAutoEntry({request:serviceRequest, hubReturn:worldTreeReturn,
  identity:() => window.getServiceEntryIdentity?.(), progress:text => {
    const hint = auctionEntry?.querySelector('small'); if (hint) hint.textContent = text; }});
let auctionEntryChecking = false, auctionEntryAdmitted = false;
auctionEntry?.addEventListener('click', async event => {
  if (auctionEntryAdmitted) return;
  event.stopImmediatePropagation();
  if (auctionEntryChecking) return;
  auctionEntryChecking = true;
  const hint = auctionEntry.querySelector('small');
  auctionEntry.setAttribute('aria-busy', 'true');
  try {
    const charId = Number(window.getServiceEntryIdentity?.());
    const result = await auctionAutoEntry.run(charId);
    if (result.status !== 'READY') throw Object.assign(Error(result.reason || 'AUCTION_ENTRY_NOT_READY'), {shown:true});
    if (hint) hint.textContent = AUCTION_HINT;
    auctionEntryAdmitted = true;
    try { auctionEntry.click(); } finally { auctionEntryAdmitted = false; }
  } catch (error) {
    const text = auctionEntryMessage(error?.message, hubReturnMessage);
    if (hint) hint.textContent = text;
    auctionEntry.dataset.auctionEntryError = String(error?.message || '');
  } finally { auctionEntryChecking = false; auctionEntry.removeAttribute('aria-busy'); }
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
// G8L-112: the main-screen Mail tab is the standalone mail panel (mail-panel.mjs); it never opens the auction page.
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
