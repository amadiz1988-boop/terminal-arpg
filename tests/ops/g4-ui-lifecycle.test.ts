import {afterEach, expect, it, vi} from 'vitest';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const {createMailPanel, mailMessage} = require('../../ops/ro-stack/dashboard/mail-panel.mjs');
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
const rawMail = (capabilities: unknown = {textMail: false}, charId = 7) => ({
  accountId: 8, charId, capabilities, items: {}, attachments: [], market: [], myListings: [],
  orders: [], myOrders: [], inventory: [], watches: [], watchListings: [], watchOrders: [], mail: [],
});
function mailFixture(initial = rawMail(), refresh = async () => {}) {
  const context = vm.createContext({AbortController, setTimeout, clearTimeout});
  vm.runInContext(readFileSync(new URL('command-tracking.js', dashboard), 'utf8'), context);
  vi.stubGlobal('CommandTracking', context.CommandTracking);
  vi.stubGlobal('document', {createElement: (tag: string) => new Element(tag)});
  const host = new Element();
  const client = {raw: initial, refresh, detach() {}, acceptPush(snapshot: typeof initial) { this.raw = snapshot; return true; },
    sendText: async (_fields: unknown) => {throw Error('MAIL_TEXT_DISABLED');}};
  const panel = createMailPanel({host, client}); panels.push(panel);
  return {host, panel, client, button: (text: string) => host.all().find(node => node.tagName === 'button' && node.textContent === text)};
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
  f.client.sendText = async () => {throw Error(reason);};
  f.host.querySelector('.mail-compose')!.onsubmit!({preventDefault() {}});
  await new Promise(resolve => setImmediate(resolve));
  const checkDraft = () => {
    const current = Object.fromEntries(f.host.all().filter(node => node.name).map(node => [node.name, node]));
    expect([current.to.value, current.title.value, current.body.value, current.guild.checked, current.to.disabled])
      .toEqual(['阿修羅', '週末見', '保留信件內容', true, true]);
  };
  checkDraft();
  f.panel.push(rawMail({textMail: true})); checkDraft();
  f.panel.push(rawMail({textMail: true}, 9));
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
