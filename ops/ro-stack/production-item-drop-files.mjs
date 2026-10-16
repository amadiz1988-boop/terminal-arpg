import {join} from 'node:path';

// G8L-236: serve the exact deployed item-drop bytes preserved by PR #141.
// G8L-257: index.html, app.js and game-glass.css are served from dashboard/ (main is authoritative);
// pinning them to the archive would ship a frozen app.js on whole-group deploys.
const payload = 'archive/G8L-236-production-payload';
const dashboard = `${payload}/ops/ro-stack/dashboard/`;
const data = `${payload}/public/ro/data/`;
const files = new Map([
  ['/rainbow-item-search.js', `${dashboard}rainbow-item-search.js`],
  ['/ro/data/rainbow-item-drops.json', `${data}rainbow-item-drops.json`],
  ['/ro/data/rainbow-item-drops.json.gz', `${data}rainbow-item-drops.json.gz`],
]);

export function productionItemDropFile(root, pathname) {
  const file = files.get(pathname);
  return file ? join(root, file) : null;
}
