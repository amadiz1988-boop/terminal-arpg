// The production kafraSurface with a minimal DOM and a recording trade list: what the storage window gives the shared list, on both sides.
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import * as kafra from '../../ops/ro-stack/dashboard/kafra-ui.mjs';
import {createTradeQueue} from '../../ops/ro-stack/dashboard/trade-queue.mjs';
import {JUNK_ITEMS} from '../../ops/ro-stack/dashboard/bag-junk-items.mjs';
import {NO_STORAGE_ITEMS} from '../../ops/ro-stack/dashboard/no-storage-items.mjs';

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
  // The shared frame (service-shell.mjs) as far as the storage window uses it: tabs, the film's place, the board's parts.
  const createServiceShell = ({tabs, onTab, stage}) => {
    const root = create('div'), film = create('div'), nav = create('nav'), body = create('div'), foot = create('div');
    nav.append(...tabs.map(({id, label}) => { const key = create('button', '', label); key.dataset.view = id; key.addEventListener('click', () => onTab(id)); return key; }));
    nav.querySelector = selector => nav.children.find(key => selector === `[data-view="${key.dataset.view}"]`);
    stage(film); root.append(film, nav, body, foot);
    return {root, film, nav, body, foot, setPlate() {}, selectTab: id => nav.children.forEach(key => key.setAttribute('aria-selected', String(key.dataset.view === id))), dispose() {}};
  };
  const mount = runInNewContext(code.replaceAll('export ', '') + '\nkafraSurface', {...kafra, create, createTradeQueue, JUNK_ITEMS, NO_STORAGE_ITEMS, stopWhenAway: () => () => {}, createServiceShell, forgeSoundToggle: () => create('div'),
    createTradeList: options => { const element = create('div', 'trade-list'); Object.defineProperty(element, 'textContent', {get: () => options.meter().text});
      const list = {options, element, lines: [], ready: true, progress: [], setLines(lines) { list.lines = lines; }, setReady(value) { list.ready = value; }}; const log = []; list.log = log; list.progress = now => log.push({...now}); lists.push(list); return list; },
    resolveKafraTheme: () => null, readPreference: () => null, savePreference() {}, KAFRA_ROTATION_STORAGE_KEY: 'fixture', isKafraFilmTheme: () => false, takeKafraImage: () => null, document: {querySelector: () => null},
    window: {roAssetResolver: {resolveItemAsset: row => ({type: typeOf(row), slots: 1})}}, displayItem: row => ({...row, name: nameOf(row)}), lateNames: () => () => {}});
  const scene = mount(controller, {}), all = nodesOf(scene); controller.update = (...args) => scene.render(...args);
  const side = operation => { all.find(e => e.dataset.view === operation).handlers.click(); return lists[operation === 'DEPOSIT' ? 0 : 1]; };
  const breakdown = all.find(e => /\bkafra-pages\b/.test(e.className));
  // Every row of both sides as the player finds it; `disabled`: it cannot be sent now.
  const rows = (operation = null) => (operation ? [operation] : ['DEPOSIT', 'WITHDRAW']).flatMap(op => { const list = side(op), keys = breakdown.hidden ? [null] : breakdown.children; // one storage at a time: each chosen in turn
    return keys.flatMap(key => { key?.handlers.click(); return list.lines.map(line => ({operation: op, storId: line.storId, amount: line.quantity, group: line.group, tag: line.tag,
    index: line.row[op === 'DEPOSIT' ? 'inventoryIndex' : 'storageIndex'], disabled: !list.ready || line.fixed, line})); }); });
  return {scene, side, rows, meter: () => lists[0].options.meter().text, notice: all.find(e => e.id === 'kafraStatus'), check: all.find(e => e.textContent === '核對'), breakdown};
}
