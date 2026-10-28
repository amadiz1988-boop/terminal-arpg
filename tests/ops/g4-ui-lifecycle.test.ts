import {afterEach, expect, it, vi} from 'vitest';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const {createMailPanel, mailMessage} = require('../../ops/ro-stack/dashboard/mail-panel.mjs');
const {createAuctionClient} = require('../../ops/ro-stack/dashboard/auction-client.mjs');
const dashboard = new URL('../../ops/ro-stack/dashboard/', import.meta.url);
const panels: {detach: () => void}[] = [];
afterEach(() => { for (const panel of panels.splice(0)) panel.detach(); vi.unstubAllGlobals(); });

class Element {
  children: Element[] = [];
  tagName: string;
  className = '';
  textContent = '';
  name = '';
  value = '';
  checked = false;
  disabled = false;
  type = '';
  dataset: Record<string, string> = {};
  onclick?: () => void;
  oninput?: () => void;
  onchange?: () => void;
  onsubmit?: (event: {preventDefault: () => void}) => void;
  constructor(tag = 'div') { this.tagName = tag; }
  append(...nodes: Element[]) { this.children.push(...nodes); }
  replaceChildren(...nodes: Element[]) { this.children = nodes; }
  all(): Element[] { return this.children.flatMap(node => [node, ...node.all()]); }
  querySelector(selector: string) { return this.all().find(node => node.className.split(' ').includes(selector.slice(1))) ?? null; }
}
function deferred() {
  let resolve!: (value?: unknown) => void;
  const promise = new Promise(r => {resolve = r;});
  return {promise, resolve};
}
const rawMail = (capabilities?: unknown, charId = 7) => ({
  accountId: 8, charId, capabilities, items: {}, attachments: [], market: [], myListings: [],
  orders: [], myOrders: [], inventory: [], watches: [], watchListings: [], watchOrders: [], mail: [],
});
function mailFixture(initial = rawMail(), refresh: () => Promise<unknown> = async () => {}) {
  const context = vm.createContext({AbortController, setTimeout, clearTimeout});
  vm.runInContext(readFileSync(new URL('command-tracking.js', dashboard), 'utf8'), context);
  vi.stubGlobal('CommandTracking', context.CommandTracking);
  vi.stubGlobal('document', {createElement: (tag: string) => new Element(tag)});
  const host = new Element();
  let snapshot = initial, reason = 'MAIL_TEXT_DISABLED';
  const saved = new Map<string, string>();
  const client = createAuctionClient({
    storage: {getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value), removeItem: (key: string) => saved.delete(key)},
    uuid: () => '00000000-0000-4000-8000-000000000007',
    fetcher: async (url: string) => {
      if (url.startsWith('/api/auction/snapshot?')) {
        await refresh();
        return {ok: true, status: 200, json: async () => snapshot};
      }
      if (url === '/api/auction/mail/text') return reason === 'MAIL_TEXT_PENDING'
        ? {ok: true, status: 200, json: async () => ({confirmed: false})}
        : {ok: false, status: 403, json: async () => ({code: reason})};
      throw Error(`Unexpected request: ${url}`);
    },
  });
  const panel = createMailPanel({host, client}); panels.push(panel);
  return {host, panel, client, setFailure: (code: string) => { reason = code; },
    refreshTo: (next: typeof initial) => { snapshot = next; },
    button: (text: string) => host.all().find(node => node.tagName === 'button' && node.textContent === text)};
}

// V1 system-mail-only decision: capabilities.textMail is the only compose authority.
it.each([undefined, {textMail: false}, {textMail: true}])('Q07 compose follows snapshot capability %j', async capabilities => {
  const f = mailFixture(rawMail(capabilities));
  expect(f.button('寫信')).toBeUndefined();
  await f.panel.load();
  expect(Boolean(f.button('寫信'))).toBe(capabilities?.textMail === true);
  expect(f.button('重新整理')).toBeDefined();
});
it('Q07 opening and manual refresh show loading, never a settled empty inbox during a read', async () => {
  const read = deferred();
  const f = mailFixture(rawMail(), () => read.promise);
  const work = f.panel.load();
  expect(f.host.querySelector('.mail-empty')?.textContent).toBe('正在讀取信件…');
  read.resolve(); await work;
  expect(f.host.querySelector('.mail-empty')?.textContent).toBe('信箱是空的');
  const again = f.panel.load();
  expect(f.host.querySelector('.mail-empty')?.textContent).toBe('正在讀取信件…');
  await again;
});

it('Q07 a pushed snapshot during opening cannot leave loading stuck or block manual refresh', async () => {
  const read = deferred();
  const refresh = vi.fn(() => read.promise);
  const f = mailFixture(rawMail(), refresh);
  const opening = f.panel.load();
  expect(f.panel.push(rawMail({textMail: true}))).toBe(true);
  read.resolve(); await opening;
  expect(f.host.querySelector('.mail-empty')?.textContent).toBe('信箱是空的');
  await f.panel.load();
  expect(refresh).toHaveBeenCalledTimes(2);
});

it('Q11 disabled text mail has the prescribed Chinese reason', () => {
  expect(mailMessage('MAIL_TEXT_DISABLED')).toBe('目前只提供系統信件，暫不開放玩家寫信。');
});
it.each(['MAIL_TEXT_DISABLED', 'MAIL_TEXT_PENDING'])('Q11 %s keeps every draft field through failure and pushed redraw', async reason => {
  const f = mailFixture(rawMail({textMail: true})); await f.panel.load();
  f.button('寫信')!.onclick!();
  const fields = Object.fromEntries(f.host.all().filter(node => node.name).map(node => [node.name, node]));
  for (const [name, value] of Object.entries({to: '阿修羅', title: '週末見', body: '保留信件內容'})) {
    fields[name].value = value; fields[name].oninput?.();
  }
  fields.guild.checked = true; fields.guild.onchange?.();
  f.setFailure(reason);
  f.host.querySelector('.mail-compose')!.onsubmit!({preventDefault() {}});
  await new Promise(resolve => setImmediate(resolve));
  expect(f.host.querySelector('.mail-status')?.textContent).toBe(reason === 'MAIL_TEXT_DISABLED'
    ? '目前只提供系統信件，暫不開放玩家寫信。' : '上次寄信結果待確認，請重新開啟寫信以確認同一封信。');
  expect(Boolean(f.client.pendingText)).toBe(reason === 'MAIL_TEXT_PENDING');
  const checkDraft = () => {
    const current = Object.fromEntries(f.host.all().filter(node => node.name).map(node => [node.name, node]));
    expect([current.to.value, current.title.value, current.body.value, current.guild.checked, current.to.disabled])
      .toEqual(['阿修羅', '週末見', '保留信件內容', true, true]);
  };
  checkDraft();
  f.panel.push(rawMail({textMail: true})); checkDraft();
  expect(f.panel.push(rawMail({textMail: true}, 9))).toBe(false);
  checkDraft();
  f.refreshTo(rawMail({textMail: true}, 9)); await f.panel.load();
  expect(f.host.querySelector('.mail-compose')).toBeNull();
  f.button('寫信')!.onclick!();
  expect(f.host.all().find(node => node.name === 'body')?.value).toBe('');
});
it('Q11 pushed capability revocation removes an already open compose form', async () => {
  const f = mailFixture(rawMail({textMail: true})); await f.panel.load();
  f.button('寫信')!.onclick!();
  f.panel.push(rawMail({textMail: false}));
  expect(f.button('寫信')).toBeUndefined();
  expect(f.host.querySelector('.mail-compose')).toBeNull();
});

class HuntElement extends Element {
  innerHTML = '';
  isConnected = true;
  listeners = new Map<string, (event: unknown) => void>();
  addEventListener(type: string, fn: (event: unknown) => void) { this.listeners.set(type, fn); }
  querySelectorAll() { return []; }
  remove() { this.isConnected = false; }
}
const {defaultCanonicalConfig} = require('../../ops/ro-stack/dashboard/config-schema.mjs');
let huntUI: {mount: (root: HuntElement, options: unknown) => Promise<void>};
async function huntFixture(applied: boolean) {
  const window = {addEventListener() {}, dispatchEvent() {}, GhostIslandHuntSettings: undefined};
  vi.stubGlobal('window', window);
  vi.stubGlobal('document', {createElement: () => new HuntElement(), body: new Element()});
  vi.stubGlobal('CommandTracking', {readClassicAsset: async () => ({jobs: {}})});
  if (!huntUI) {
    require('../../ops/ro-stack/dashboard/hunt-settings.js');
    huntUI = window.GhostIslandHuntSettings!;
  }
  const execution = {editable: true, applied, capabilities: {'supply.weightTriggerPercent': 'SUPPORTED'}};
  const root = new HuntElement();
  await huntUI.mount(root, {getContext: () => ({characterId: 7}), adapter: {
    getConfig: async () => ({config: defaultCanonicalConfig(0), execution}),
    putConfig: async (body: {config: unknown}) => ({config: body.config, execution}),
  }});
  const click = (dataset: Record<string, string>) => root.listeners.get('click')!({target: {
    matches: () => false, closest: () => ({disabled: false, dataset}),
  }});
  return {root, click};
}
// configure_supply_policy CONFIRMED attests supply only; combat is next-start.
it.each([true, false])('Q12 load separates combat and supply execution (applied=%s)', async applied => {
  const f = await huntFixture(applied);
  expect(f.root.innerHTML).toContain('戰鬥設定下次開始掛機時生效');
  expect(f.root.innerHTML).toContain(applied ? '補給設定已由伺服器確認' : '補給設定尚未經伺服器確認');
});
it.each([['combat', true], ['supply', true], ['mixed', true], ['combat', false], ['supply', false], ['mixed', false]] as const)
('Q12 %s save never expands applied=%s into whole-current execution', async (kind, applied) => {
  const f = await huntFixture(applied);
  if (kind !== 'supply') f.root.listeners.get('change')!({target: {type: 'checkbox', dataset: {k: 'combat.flySearch'}, checked: false}});
  if (kind !== 'combat') f.click({k: 'supply.potionBelow', step: '1', min: '0', max: '100'});
  f.click({save: ''});
  await new Promise(resolve => setImmediate(resolve));
  expect(f.root.innerHTML).toContain('已儲存；戰鬥設定下次開始掛機時生效；');
  expect(f.root.innerHTML).toContain(applied ? '補給設定已由伺服器確認' : '補給設定尚未經伺服器確認');
  expect(f.root.innerHTML).not.toContain('套用到目前掛機');
});
