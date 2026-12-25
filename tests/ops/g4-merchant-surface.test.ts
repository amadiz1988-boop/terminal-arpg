import {afterEach, expect, it, vi} from 'vitest';
import {createRequire} from 'node:module';

vi.mock('../../ops/ro-stack/dashboard/service-entry.mjs', () => ({registerServiceEntry: vi.fn()}));
vi.mock('../../ops/ro-stack/dashboard/krm-frozen-shared.mjs', () => {
  class Element extends EventTarget {
    children: Element[] = [];
    dataset: Record<string, string> = {};
    style = {};
    className = '';
    classList = {add: (name: string) => {this.className += ` ${name}`;}};
    textContent = '';
    constructor(public tagName = 'div') {super();}
    append(...nodes: Element[]) {this.children.push(...nodes);}
    replaceChildren(...nodes: Element[]) {this.children = nodes;}
    setAttribute() {}
    toggleAttribute() {}
    querySelectorAll(selector: string): Element[] {
      return this.children.flatMap(node => [
        ...(selector.startsWith('.') ? node.className.split(' ').includes(selector.slice(1)) : node.tagName === selector) ? [node] : [],
        ...node.querySelectorAll(selector),
      ]);
    }
    querySelector(selector: string) {return this.querySelectorAll(selector)[0] ?? null;}
  }
  const create = (tag: string, className = '', text = '') => Object.assign(new Element(tag), {className, textContent: text});
  return {create, zeny: (value: number) => `${value} Zeny`, openSurface: vi.fn(), closeSurface: vi.fn(),
    merchantFilm: () => Object.assign(create('video'), {voice: create('audio')}), merchantCheer: vi.fn(), primeMerchantSounds: vi.fn(),
    forgeSoundToggle: () => create('button'), itemIcon: () => create('img'), bindDoubleActivate: vi.fn(),
    displayItem: (item: unknown) => item, lateNames: () => () => {}};
});
// 「＋」 and the queue behind 購買 are browser code with their own test (scripts/test-g211-shop-plus.mjs).
vi.mock('../../ops/ro-stack/dashboard/trade-queue.mjs', () => ({createTradeQueue: () => ({running: false, step() {}, stop() {}}), stopWhenAway: () => () => {}}));
// The shared frame and the shared sell list have their own tests; here only their places in the page.
vi.mock('../../ops/ro-stack/dashboard/service-shell.mjs', async () => {
  const {create} = await import('../../ops/ro-stack/dashboard/krm-frozen-shared.mjs');
  return {serviceDialog: vi.fn(), createServiceShell: ({stage}: {stage: (film: unknown) => void}) => {
    const root = create('div'), film = create('div'), nav = create('nav'), body = create('div'), foot = create('div');
    stage(film); root.append(film, nav, body, foot);
    return {root, nav, body, foot, setPlate() {}, selectTab() {}, dispose: vi.fn()};
  }};
});
vi.mock('../../ops/ro-stack/dashboard/bag-tidy.mjs', async () => {
  const {create} = await import('../../ops/ro-stack/dashboard/krm-frozen-shared.mjs');
  return {takeWish: () => false, createSellPart: () => ({element: create('div'), running: false, update() {}, close: vi.fn()})};
});

import {merchantSurface, mountMerchant} from '../../ops/ro-stack/dashboard/merchant-frozen-ui.mjs';
import {registerServiceEntry} from '../../ops/ro-stack/dashboard/service-entry.mjs';
import {openSurface} from '../../ops/ro-stack/dashboard/krm-frozen-shared.mjs';
import {MerchantController as SurfaceController} from '../../ops/ro-stack/dashboard/merchant-ui.mjs';
const require = createRequire(import.meta.url);
const {MerchantController} = require('../../ops/ro-stack/dashboard/merchant-ui.mjs');
afterEach(() => {vi.restoreAllMocks(); vi.unstubAllGlobals();});

it('Q20 failed surface mount disposes the inventory subscription', () => {
  const window = new EventTarget(); vi.stubGlobal('window', window); vi.stubGlobal('sessionStorage', {});
  const apply = vi.spyOn(SurfaceController.prototype, 'applyInventory');
  vi.mocked(openSurface).mockImplementationOnce(() => {throw Error('SERVICE_SURFACE_UNAVAILABLE');});
  mountMerchant();
  const binding = vi.mocked(registerServiceEntry).mock.calls.at(-1)![1];
  const snapshot = {charId: 7, consistent: true, available: true, revision: 20, inventoryGeneration: 10,
    zeny: 1000, inventory: [], shops: [{npcName: 'ToolDealer', buy: [], sell: []}]};
  expect(() => binding.mount({host: {}, snapshot, isCurrent: () => true, pending: true})).toThrow('SERVICE_SURFACE_UNAVAILABLE');
  const event = new Event('inventory-state'); Object.assign(event, {detail: {}}); window.dispatchEvent(event);
  expect(apply).not.toHaveBeenCalled();
});

// Exercise the real surface's event binding and renderer; media/DOM are presentation adapters only.
it('Q20 mounted surface consumes existing inventory-state and dispose removes its listener', () => {
  const window = new EventTarget(); vi.stubGlobal('window', window);
  const request = vi.fn();
  const controller = new MerchantController({request, storage: {}, results: null,
    update: (...args: unknown[]) => scene?.render(...args)});
  controller.snapshot = {charId: 7, consistent: true, available: true, revision: 20, inventoryGeneration: 10,
    zeny: 1000, inventory: [], shops: [{npcName: 'ToolDealer', buy: [], sell: []}]};
  controller.state = 'CONFIRMED'; controller.detail = {commandId: 'trade-a'};
  const scene = merchantSurface(controller);
  const push = (amount: number, generation: number) => {
    const event = new Event('inventory-state');
    Object.assign(event, {detail: {character: {charId: 7, zeny: 1025}, automationNative: {revision: 21},
      inventoryGeneration: generation, inventory: [{inventoryIndex: 4, itemId: 501, amount, inventoryGeneration: generation}]}});
    window.dispatchEvent(event);
  };
  push(1, 11);
  expect(controller.snapshot.inventory).toEqual([{inventoryIndex: 4, itemId: 501, amount: 1, inventoryGeneration: 11}]);
  expect(controller.state).toBe('CONFIRMED');
  expect(scene.querySelector('.town-service-notice').textContent).toBe('伺服器已確認交易');
  scene.dispose(); const before = controller.snapshot;
  push(0, 12);
  expect(controller.snapshot).toBe(before);
  expect(request).not.toHaveBeenCalled();
  controller.detach();
});
