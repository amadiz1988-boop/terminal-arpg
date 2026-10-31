import {afterEach, expect, it, vi} from 'vitest';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createAuctionClient} from '../../ops/ro-stack/dashboard/auction-client.mjs';
import {createMailPanel, mailMessage} from '../../ops/ro-stack/dashboard/mail-panel.mjs';
import {ReasonText} from '../../ops/ro-stack/dashboard/reason-text.generated.mjs';

class Element {
  children: Element[] = []; className = ''; textContent = ''; dataset = {}; type = '';
  onclick = () => {};
  append(...nodes: Element[]) { this.children.push(...nodes); }
  replaceChildren(...nodes: Element[]) { this.children = nodes; }
  querySelector(selector: string): Element | null {
    return this.children.find(node => node.className.split(' ').includes(selector.slice(1))) ??
      this.children.map(node => node.querySelector(selector)).find(Boolean) ?? null;
  }
  button(text: string): Element | undefined {
    return this.children.find(node => node.textContent === text) ?? this.children.map(node => node.button(text)).find(Boolean);
  }
}
// Match the existing shared registry sentences, not a second panel-local dictionary.
it.each([
  ['WEB_COMMAND_FAILED', '操作失敗，請再試一次'],
  ['WEB_COMMAND_EXPIRED', '這次操作等候過久，尚未執行，請重新操作'],
])('mail displays the registered Chinese result for %s', (code, sentence) => {
  expect(mailMessage(code), 'JD2_MAIL_REASON_TEXT').toBe(sentence);
  expect(ReasonText.display(code)).toBe(sentence); // Auction/watch use the default chain.
  expect(mailMessage('UNREGISTERED_REASON')).toBe(ReasonText.GENERIC);
});
const clients: ReturnType<typeof createAuctionClient>[] = [];
afterEach(() => {
  clients.splice(0).forEach(client => client.detach());
  (globalThis as typeof globalThis & {CommandTracking: {cancelAll(): void}}).CommandTracking.cancelAll(); vi.useRealTimers(); vi.unstubAllGlobals();
});
const snapshot = () => ({accountId: 1, charId: 7, consistent: true, map: 'g8l_hub', revision: 1, items: {},
  mail: [{id: '11', read: false, starred: false, title: 'test'}], mailSummary: [{count: 1, unread: 1, unclaimed: 0}],
  attachments: [], watches: [], watchListings: [], watchOrders: [], market: [], orders: [], myListings: [], myOrders: [], inventory: []});

it.each([false, true])('manual refresh preserves the original POST and observer; result GET failed=%s', async failedRead => {
  vi.useFakeTimers();
  const context = vm.createContext({setTimeout, clearTimeout, ReasonText, console});
  vm.runInContext(readFileSync(new URL('../../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8'), context);
  vi.stubGlobal('StateDelta', {commands: context.StateDelta.createCommandBus()});
  vi.stubGlobal('document', {createElement: () => new Element()});
  const values = new Map<string, string>();
  const storage: Storage = {get length() {return values.size;}, clear: () => values.clear(), key: index => [...values.keys()][index] ?? null,
    getItem: key => values.get(key) ?? null, setItem: (key, value) => {values.set(key, value);}, removeItem: key => {values.delete(key);}};
  const id = '22222222-2222-4222-8222-222222222222';
  let postSignal: AbortSignal | null | undefined, resolvePost!: (value: Response) => void, resolveGet!: (value: Response) => void;
  const client = createAuctionClient({storage, uuid: () => id, fetcher: async (url: string, options?: RequestInit) => {
    if (options?.method === 'POST') { postSignal = options.signal; return new Promise<Response>(resolve => {resolvePost = resolve;}); }
    if (url.includes('/ownership/commands/')) return failedRead ? new Response(JSON.stringify({code: 'READ_TIMEOUT'}), {status: 503}) : new Promise<Response>(resolve => {resolveGet = resolve;});
    return new Response(JSON.stringify(snapshot()));
  }}); clients.push(client);
  const host = new Element(), panel = createMailPanel({host, client}); await panel.load();
  host.querySelector('.mail-row')!.onclick(); await vi.advanceTimersByTimeAsync(0);
  host.button('重新整理')!.onclick(); await vi.advanceTimersByTimeAsync(0);
  try {
    expect(postSignal?.aborted, 'JD2_REFRESH_PRESERVES_OBSERVER').toBe(false);
    resolvePost(new Response(JSON.stringify({command: {commandId: id, charId: 7, seq: 1, action: 'web_mail_read', status: 'REJECTED', reasonCode: 'WEB_COMMAND_FAILED'}})));
    await vi.advanceTimersByTimeAsync(0);
    expect(client.pending).toBeNull();
    expect(host.querySelector('.mail-status')?.textContent).toBe('操作失敗，請再試一次');
  } finally { resolveGet?.(new Response(JSON.stringify({command: {commandId: id, charId: 7, action: 'web_mail_read', status: 'QUEUED'}}))); panel.detach(); }
});

// Explicit refresh is a user action (agents-connection §exceptions), not an automatic deadline read.
// rAthena clif.cpp:16327-16329 / roBrowser Mail.js:88-91 both honor explicit refresh.
it.each([0, 30_000])('mail toolbar refresh reads the saved ID once while following at +%dms, then waits for push', async elapsed => {
  vi.useFakeTimers();
  const context = vm.createContext({setTimeout, clearTimeout, ReasonText, console});
  vm.runInContext(readFileSync(new URL('../../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8'), context);
  const commands = context.StateDelta.createCommandBus(); vi.stubGlobal('StateDelta', {commands});
  vi.stubGlobal('document', {createElement: () => new Element()});
  const values = new Map<string, string>();
  const storage: Storage = {get length() {return values.size;}, clear: () => values.clear(), key: index => [...values.keys()][index] ?? null,
    getItem: key => values.get(key) ?? null, setItem: (key, value) => {values.set(key, value);}, removeItem: key => {values.delete(key);}};
  const id = '11111111-1111-4111-8111-111111111111';
  const calls: {url: string; method: string}[] = [];
  const client = createAuctionClient({storage, uuid: () => id, fetcher: async (url: string, options?: RequestInit) => {
    calls.push({url, method: options?.method ?? 'GET'});
    if (url.includes('/ownership/commands/')) return new Response(JSON.stringify({command: {commandId: id, charId: 7, action: 'web_mail_read', status: 'QUEUED'}}));
    if (options?.method === 'POST') return new Response(JSON.stringify({command: {commandId: id, charId: 7, action: 'web_mail_read', status: 'QUEUED'}}), {status: 202});
    return new Response(JSON.stringify(snapshot()));
  }}); clients.push(client);
  const host = new Element(), panel = createMailPanel({host, client}); await panel.load();
  host.querySelector('.mail-row')!.onclick();
  await vi.advanceTimersByTimeAsync(elapsed);
  expect(client.following).toBe(true); expect(client.pending?.commandId).toBe(id);
  if (elapsed) expect(host.querySelector('.mail-status')?.textContent).toBe('結果確認中');
  expect(calls.filter(call => call.url.includes('/ownership/commands/'))).toHaveLength(0);
  host.button('重新整理')!.onclick(); await vi.advanceTimersByTimeAsync(0);
  expect(calls.filter(call => call.url.includes('/ownership/commands/')), 'JD2_MANUAL_REFRESH_GET').toEqual([
    {url: `/api/ro/agents/7/ownership/commands/${id}`, method: 'GET'},
  ]);
  expect(calls.filter(call => call.method === 'POST')).toHaveLength(1);
  const before = calls.length;
  commands.deliver({command: {commandId: id, charId: 7, seq: 1, action: 'web_mail_read', status: 'CONFIRMED', receipt: {mailId: 11, isRead: true, unread: 0}}});
  await vi.advanceTimersByTimeAsync(0);
  expect(panel.model.mails[0]).toMatchObject({read: true}); expect(client.pending).toBeNull();
  expect(calls).toHaveLength(before); panel.detach();
});
