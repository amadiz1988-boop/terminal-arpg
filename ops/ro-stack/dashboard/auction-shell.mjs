import {registerServiceEntry} from './service-entry.mjs';
import {mailHintSummary} from './auction-client.mjs';
import {auctionQuery} from './service-rotation.mjs';

// G8L-112: the World Tree auction card uses the same shared service entry as Merchant/Refine/Kafra/
// Card Synthesis (registerServiceEntry below -> ServiceEntrySession.enter -> Native service_enter, which stops
// idling and moves the character, with the Heimdall travel film). No auction-only pre-gate intercepts the click.

// Full-page same-origin navigation preserves Dashboard's DENY frame policy.
async function refreshBadge() {
  if (document.hidden || document.querySelector('#game')?.classList.contains('hidden')) return;
  try {
    const response = await fetch('/api/auction/mail/summary', { credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) return;
    applyMailSummary(await response.json());
  } catch {}
}
function applyMailSummary({ count, unread } = {}) {
  if (![count, unread].every(n => Number.isSafeInteger(n) && n >= 0)) return;
  const game = document.querySelector('#game'), badge = document.querySelector('#mainMailBadge');
  if (game) { game.dataset.auctionMailCount = String(count); game.dataset.auctionMailUnread = String(unread); }
  if (badge) badge.textContent = count >= 100 ? '!' : unread > 0 ? '●' : '';
  window.dispatchEvent(new CustomEvent('auction:mail-summary', {detail:{count, unread}}));
}
// TODO(#55): summary/snapshot pushes remain authoritative; bare hints only light the badge.
// U2 O5(b): only an open mail panel debounces a hint into one existing load().
function applyMailEvent(detail) {
  if (detail?.summary) { applyMailSummary(detail.summary); return; }
  const data = document.querySelector('#game')?.dataset;
  const summary = mailHintSummary(detail, {count: Number(data?.auctionMailCount), unread: Number(data?.auctionMailUnread)});
  if (summary) applyMailSummary(summary);
}
window.addEventListener('native:mail', ({detail}) => applyMailEvent(detail));
window.addEventListener('auction:mail-loaded', ({detail}) => applyMailSummary(detail));
export function openAuction(tab = 'market') {
  location.assign('/poc/auction-v1/live.html?tab=' + (tab === 'mail' ? 'mail' : 'market') + auctionQuery());
}
// G8L-112: the main-screen Mail tab is the standalone mail panel (mail-panel.mjs); it never opens the auction page.
// ServiceEntrySession owns receipt, pushed-live and complete-media gates.
// A same-Hub pending mount remains inert until its activation callback is called.
let auctionHost = null;
// Same close contract as the sibling services: clear the inert pending surface when the session leaves.
registerServiceEntry('AUCTION', {preview:true, close() { if (auctionHost) auctionHost.textContent = ''; auctionHost = null; }, mount({host, snapshot, entry, pending, isCurrent}) {
  auctionHost = host;
  const activate = (_snapshot, confirmedEntry = entry) => {
    if (!isCurrent()) return;
    const s = confirmedEntry?.receipt;
    // Like ZC_AUCTION_WINDOWS, arrival opens the window; the market owns its separate list read.
    if (confirmedEntry?.charId !== Number(window.getServiceEntryIdentity?.()) ||
        s?.operation !== 'SERVICE_ENTER' || s.status !== 'CONFIRMED' || s.ready !== true ||
        !(s.serviceKind === 'AUCTION' && s.npcName === 'G8L_HubAuction' && s.targetMap === 'g8l_hub'))
      throw Error('AUCTION_ENTRY_NOT_READY');
    // Clear the settled service view so closing the full-page auction returns home.
    if (window.ServiceEntryContext.navigate('quests') === false) throw Error('AUCTION_ENTRY_BUSY');
    openAuction('market');
  };
  if (pending) { host.textContent = '正在確認拍賣場入口'; return activate; }
  return activate(snapshot);
}});
const game = document.querySelector('#game');
let entered = false;
if (game) new MutationObserver(() => {
  const visible = !game.classList.contains('hidden');
  if (visible && !entered) void refreshBadge();
  entered = visible;
}).observe(game, { attributes: true, attributeFilter: ['class'] });
void refreshBadge();
