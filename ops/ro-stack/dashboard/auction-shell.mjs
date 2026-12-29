import {registerServiceEntry} from './service-entry.mjs';
import {mailHintSummary, AUCTION_TABS} from './auction-client.mjs';
import {auctionQuery, auctionDuty} from './service-rotation.mjs';
import {toWorldTree} from './service-back.mjs';
import {takeLink} from './service-link.mjs';
import {createServiceShell, loadStyle} from './service-shell.mjs';
import {stillBehind} from './service-ahead.mjs';

// G8L-112: the World Tree auction card uses the same shared service entry as Merchant/Refine/Kafra/
// Card Synthesis (registerServiceEntry below -> ServiceEntrySession.enter -> Native service_enter, which stops
// idling and moves the character, with the Heimdall travel film). No auction-only pre-gate intercepts the click.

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
// G8L-112: the main-screen Mail tab is the standalone mail panel (mail-panel.mjs); it never opens the auction page.
// ServiceEntrySession owns receipt, pushed-live and complete-media gates.
// A same-Hub pending mount remains inert until its activation callback is called.
let auctionHost = null, mounted = null;
const loadProgram = () => Promise.all([import('./poc/auction-v1/live-bootstrap.mjs'), loadStyle('/poc/auction-v1/styles.css')]);
// Same close contract as the sibling services: clear the inert pending surface when the session leaves.
registerServiceEntry('AUCTION', {preview:true, close() { mounted?.dispose(); mounted = null; if (auctionHost) auctionHost.textContent = ''; auctionHost = null; }, mount({host, snapshot, entry, pending, isCurrent}) {
  auctionHost = host;
  const program = loadProgram();
  void program.catch(() => {}); // activate reports it
  const activate = async (_snapshot, confirmedEntry = entry) => {
    if (!isCurrent()) return;
    const s = confirmedEntry?.receipt;
    // Like ZC_AUCTION_WINDOWS, arrival opens the window; the market owns its separate list read.
    if (confirmedEntry?.charId !== Number(window.getServiceEntryIdentity?.()) ||
        s?.operation !== 'SERVICE_ENTER' || s.status !== 'CONFIRMED' || s.ready !== true ||
        !(s.serviceKind === 'AUCTION' && s.npcName === 'G8L_HubAuction' && s.targetMap === 'g8l_hub'))
      throw Error('AUCTION_ENTRY_NOT_READY');
    const [{mountAuction}] = await program;
    if (!isCurrent()) return;
    mounted?.dispose(); host.textContent = '';
    mounted = mountAuction(host, {query: takeLink('auction') ?? 'tab=market' + auctionQuery(), onClose: toWorldTree});
    stillBehind(host, auctionDuty().thumb);
  };
  if (pending) { // the page's own frame while Native answers; it reads nothing
    const shell = createServiceShell({title: '拍賣場', tabs: AUCTION_TABS, onClose: toWorldTree, stage: () => {}});
    shell.root.dataset.service = 'auction'; shell.selectTab('market'); shell.body.append(Object.assign(document.createElement('p'), {className: 'svc-note', textContent: '讀取中'}));
    host.append(shell.root); mounted = shell; stillBehind(host, auctionDuty().thumb); return activate;
  }
  return activate(snapshot);
}, program: loadProgram});
const game = document.querySelector('#game');
let entered = false;
if (game) new MutationObserver(() => {
  const visible = !game.classList.contains('hidden');
  if (visible && !entered) void refreshBadge();
  entered = visible;
}).observe(game, { attributes: true, attributeFilter: ['class'] });
void refreshBadge();
