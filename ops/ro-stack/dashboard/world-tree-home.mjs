// World Tree home (user, 12/24): who is on duty in each service, and what the player can do there. It only shows what the page already holds: the pushed state body
// ('inventory-state'), the pushed mail summary and the next-character cells (service-next.mjs). No timer and no read of character data; a line without data keeps its general text.
import {nextOf} from './service-next.mjs';
import {kafraManifest} from './kafra-surface.mjs';
import {parsePools} from './card-synthesis-contract.mjs';
import {mountTidyCard} from './bag-tidy.mjs';

const GACHA_COIN = 60000; // poc/gacha-v1/gacha-client.mjs currencyItemId
// Card lines from the pushed bag: {gacha, card_synthesis}; null = say the general text.
export function cardLines(inventory, {pools = null, gachaLabel = ''} = {}) {
  const lines = {gacha: gachaLabel || null, card_synthesis: null};
  if (!Array.isArray(inventory)) return lines;
  const total = rows => rows.reduce((n, row) => n + (Number(row.amount) || 0), 0);
  lines.gacha = `${gachaLabel ? gachaLabel + '・' : ''}有\u00a0${total(inventory.filter(row => Number(row.itemId) === GACHA_COIN)).toLocaleString('en-US')}\u00a0枚轉蛋幣`; // one unit when the line wraps
  if (!pools) return lines;
  const free = inventory.filter(row => pools.poolOf.has(Number(row.itemId)) && !Number(row.equipMask) && !Number(row.b) && !Number(row.itemIdentity?.bound) && !Number(row.itemIdentity?.expireTime));
  const times = Object.values(pools.pools).reduce((n, pool) => n + Math.floor(total(free.filter(row => pools.poolOf.get(Number(row.itemId)) === pool.name)) / pool.inputCount), 0);
  lines.card_synthesis = `${total(free)} 張卡・${times ? `可合成 ${times} 次` : '還不夠合成'}`;
  return lines;
}

function mountHome(panel) {
  const cards = new Map([...panel.querySelectorAll('[data-world-tree-service]')].map(button => [button.dataset.worldTreeService, button]));
  const general = new Map([...cards].map(([service, button]) => [service, button.querySelector('small')?.textContent ?? '']));
  const badge = cards.get('auction')?.querySelector('.world-tree-service-badge'), game = document.querySelector('#game');
  let state = null, pools = null, manifest = null, loaded = false;
  const tidy = mountTidyCard(panel.querySelector('.world-tree-tidy'));
  const open = () => panel.classList.contains('active') && !document.hidden;
  const say = (service, text) => { const line = cards.get(service)?.querySelector('small'); if (line && line.textContent !== text) line.textContent = text; };
  // One picture per card: the small one, then the service's own poster, then the plain card.
  function picture(service) {
    const button = cards.get(service), next = nextOf(service, {kafraManifest: manifest});
    if (!button || button.hidden || !next || button.dataset.onDuty === next.id) return;
    button.dataset.onDuty = next.id;
    let art = button.querySelector('.world-tree-service-art');
    if (!art) { art = document.createElement('img'); art.className = 'world-tree-service-art'; art.alt = ''; art.decoding = 'async'; button.prepend(art); }
    const sources = [...new Set([next.thumb, next.poster].filter(Boolean))];
    const show = () => { const src = sources.shift(); art.hidden = !src; if (src) art.src = src; else art.removeAttribute('src'); };
    art.onerror = show; show();
  }
  function lines() {
    const text = cardLines(state?.inventory, {pools, gachaLabel: nextOf('gacha').label});
    for (const service of ['gacha', 'card_synthesis']) say(service, text[service] ?? general.get(service));
    tidy(state);
    const unread = Number(game?.dataset.auctionMailUnread) || 0;
    if (badge) { badge.hidden = !unread; badge.textContent = '郵件 ' + unread; }
  }
  function paint() {
    if (!open()) return;
    for (const service of cards.keys()) if (service !== 'hub') picture(service);
    lines();
    if (loaded) return;
    loaded = true;
    // Two static lists, once per page: the storage costumes (already loaded by the storage module) and the card pools.
    kafraManifest().then(data => { manifest = data; paint(); }).catch(() => {});
    fetch('/card-synthesis-pools.json').then(response => (response.ok ? response.json() : null)).then(doc => { pools = parsePools(doc); paint(); }).catch(() => {});
  }
  new MutationObserver(paint).observe(panel, {attributes: true, attributeFilter: ['class']});
  window.addEventListener('inventory-state', event => { state = event.detail; if (open()) lines(); });
  window.addEventListener('merchant-scope-reset', () => { state = null; }); // another character
  window.addEventListener('auction:mail-summary', () => { if (open()) lines(); });
  // Another tab took a character, or this page came back: show the current one.
  window.addEventListener('storage', paint);
  window.addEventListener('pageshow', paint);
  document.addEventListener('visibilitychange', paint);
  paint();
}
const panel = globalThis.document?.querySelector?.('#quests');
if (panel) mountHome(panel);
