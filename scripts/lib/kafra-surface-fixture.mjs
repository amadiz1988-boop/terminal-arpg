// The production kafraSurface with a minimal DOM and a recording trade list: what the storage window gives the shared list, on both sides.
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import * as kafra from '../../ops/ro-stack/dashboard/kafra-ui.mjs';
import {createTradeQueue} from '../../ops/ro-stack/dashboard/trade-queue.mjs';
import {JUNK_ITEMS} from '../../ops/ro-stack/dashboard/bag-junk-items.mjs';

class Element {
  constructor(tag, className = '', text = '') { Object.assign(this, {tag, className, textContent: text, children: [], dataset: {}, handlers: {}, style: {}, attributes: {}, classList: {add() {}}}); }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(name, fn) { this.handlers[name] = fn; }
}
export const nodesOf = node => [node, ...node.children.flatMap(nodesOf)];
export const textOf = node => nodesOf(node).map(e => e.textContent).join('\n');

export function mountKafraSurface(controller, {typeOf = () => 'Healing', nameOf = row => row.name} = {}) {
  const source = readFileSync(new URL('../../ops/ro-stack/dashboard/kafra-surface.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n'), lists = [];
  const code = source.slice(source.indexOf('const categories='), source.indexOf('const readPreference=')) + source.slice(source.indexOf('export function kafraSurface'), source.indexOf('export function mountKafra'));
  const create = (...args) => new Element(...args);
  const mount = runInNewContext(code.replaceAll('export ', '') + '\nkafraSurface', {...kafra, create, createTradeQueue, JUNK_ITEMS, stopWhenAway: () => () => {}, roWindow: () => create('section'),
    createTradeList: options => { const element = create('div', 'trade-list'); Object.defineProperty(element, 'textContent', {get: () => options.meter().text});
      const list = {options, element, lines: [], ready: true, progress: [], setLines(lines) { list.lines = lines; }, setReady(value) { list.ready = value; }}; const log = []; list.log = log; list.progress = now => log.push({...now}); lists.push(list); return list; },
    resolveKafraTheme: () => null, readPreference: () => null, savePreference() {}, KAFRA_ROTATION_STORAGE_KEY: 'fixture', isKafraFilmTheme: () => false, takeKafraImage: () => null, document: {querySelector: () => null},
    window: {roAssetResolver: {resolveItemAsset: row => ({type: typeOf(row)})}}, displayItem: row => ({...row, name: nameOf(row)})});
  const scene = mount(controller, {}), all = nodesOf(scene); controller.update = (...args) => scene.render(...args);
  const side = operation => { all.find(e => e.dataset.operation === operation).handlers.click(); return lists[operation === 'DEPOSIT' ? 0 : 1]; };
  // Every row of both sides as the player finds it; `disabled`: it cannot be sent now.
  const rows = (operation = null) => (operation ? [operation] : ['DEPOSIT', 'WITHDRAW']).flatMap(op => { const list = side(op); return list.lines.map(line => ({operation: op, storId: line.storId, amount: line.quantity, group: line.group, tag: line.tag,
    index: line.row[op === 'DEPOSIT' ? 'inventoryIndex' : 'storageIndex'], disabled: !list.ready || line.fixed, line})); });
  return {scene, side, rows, meter: () => lists[0].options.meter().text, notice: all.find(e => e.id === 'kafraStatus'), check: all.find(e => e.textContent === '核對'), breakdown: all.find(e => e.className === 'kafra-storage-breakdown')};
}
