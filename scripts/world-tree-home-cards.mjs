// The service cards of the World Tree home, written into index.html from ops/ro-stack/world-tree-services/home.json (order, names, open or not). A card with
// open: false is not in the page at all; waits: true is there but hidden, its own module shows it once the server has opened it to this character (wardrobe-session.mjs). tab: the card opens the panel of the same id (app.js); without it the service's own module listens to the card (gacha-shell.mjs).
// node scripts/world-tree-home-cards.mjs          says whether index.html is up to date
// node scripts/world-tree-home-cards.mjs --write  writes it
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';

const at = file => new URL('../ops/ro-stack/' + file, import.meta.url), BLOCK = /( *)<!-- world-tree:cards:begin[^>]*-->[\s\S]*?<!-- world-tree:cards:end -->/;
export const HOME_CARDS = JSON.parse(fs.readFileSync(at('world-tree-services/home.json'), 'utf8'));
export function cardsHtml(cards = HOME_CARDS) {
  return cards.filter(card => card.open).map(({id, tab, title, note, badge, waits}) => `            <button type="button" class="world-tree-service"${tab ? ` data-tab="${id}"` : ''} data-world-tree-service="${id}"${waits ? ' hidden' : ''}>` +
    `<span class="world-tree-service-text lg-rim"><b>${title}</b><small>${note}</small></span>${badge ? '<i class="world-tree-service-badge" hidden></i>' : ''}</button>\n`).join('');
}
export function withCards(html, cards = HOME_CARDS) {
  if (!BLOCK.test(html)) throw Error('index.html has no world-tree:cards block');
  return html.replace(BLOCK, () => `            <!-- world-tree:cards:begin from world-tree-services/home.json -->\n${cardsHtml(cards)}            <!-- world-tree:cards:end -->`);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = at('dashboard/index.html'), html = fs.readFileSync(file, 'utf8'), next = withCards(html);
  if (process.argv.includes('--write')) { if (next !== html) fs.writeFileSync(file, next); }
  else if (next !== html) { console.error('index.html is behind home.json: node scripts/world-tree-home-cards.mjs --write'); process.exitCode = 1; }
}
