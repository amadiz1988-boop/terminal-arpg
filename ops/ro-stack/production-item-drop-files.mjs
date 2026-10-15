import {join} from 'node:path';

// G8L-236: serve the exact deployed bytes preserved by PR #141.
const payload = 'archive/G8L-236-production-payload';
const dashboard = `${payload}/ops/ro-stack/dashboard/`;
const data = `${payload}/public/ro/data/`;
const files = new Map([
  ['/', `${dashboard}index.html`],
  ['/index.html', `${dashboard}index.html`],
  ['/app.js', `${dashboard}app.js`],
  ['/game-glass.css', `${dashboard}game-glass.css`],
  ['/rainbow-item-search.js', `${dashboard}rainbow-item-search.js`],
  ['/ro/data/rainbow-item-drops.json', `${data}rainbow-item-drops.json`],
  ['/ro/data/rainbow-item-drops.json.gz', `${data}rainbow-item-drops.json.gz`],
]);

export function productionItemDropFile(root, pathname) {
  const file = files.get(pathname);
  return file ? join(root, file) : null;
}
