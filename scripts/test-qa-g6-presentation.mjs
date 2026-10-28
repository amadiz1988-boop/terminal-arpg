import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from 'parse5';

const html = readFileSync(new URL('../ops/ro-stack/dashboard/index.html', import.meta.url), 'utf8');
function find(node, predicate) {
  if (predicate(node)) return node;
  for (const child of node.childNodes ?? []) { const match = find(child, predicate); if (match) return match; }
}
const text = node => node?.nodeName === '#text' ? node.value : (node?.childNodes ?? []).map(text).join('');

test('Q16 initial document has the existing Chinese site name before any script runs', () => {
  const doc = parse(html);
  const title = find(doc, node => node.tagName === 'title');
  const appName = find(doc, node => node.tagName === 'meta' && node.attrs.some(attr => attr.name === 'name' && attr.value === 'apple-mobile-web-app-title'));
  assert.equal(text(title), appName.attrs.find(attr => attr.name === 'content').value);
  assert.equal(text(title), '鬼島傳說');
});
