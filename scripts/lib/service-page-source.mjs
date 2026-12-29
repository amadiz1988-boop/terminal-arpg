// The gacha program as a plain script for the vm fixtures: its real text, with the wrapper that gives it a mount (gachaPage's parameters) taken off.
// The fixture provides document, window, addEventListener and connectServicePush as globals; the rest comes in by `page`.
import assert from 'node:assert/strict';
export const pageShell = () => ({setPlate() {}, setFilm() {}, selectTab() {}, video: {addEventListener() {}}, song: {}, root: {addEventListener() {}}});
export function gachaScript(source) {
  const head = /function gachaPage\(\{[^}]*\}\) \{\r?\n/, tail = /\r?\nreturn \{showPage, [\s\S]*$/;
  assert.match(source, head); assert.match(source, tail);
  const start = head.exec(source);
  return 'const {shell, query, LIVE, onClose, arrival = null} = page_;\n' + source.slice(start.index + start[0].length).replace(tail, '\n');
}
// What closing runs (the shell's × and every other way off the page): the text of dispose(), as an expression that calls it.
export const gachaDispose = source => '({' + /dispose\(\) \{\r?\n  abortLiveScope\(\);[\s\S]*?\r?\n\}/.exec(source)[0] + '}).dispose();';

// auctionLife (live-bootstrap.mjs, the last function of the file) as an expression a vm fixture calls with its own document and push.
export function auctionLifeExpression(source) {
  const start = source.indexOf('export function auctionLife(');
  assert.ok(start > 0);
  return '(' + source.slice(start + 'export '.length).trimEnd() + ')';
}
