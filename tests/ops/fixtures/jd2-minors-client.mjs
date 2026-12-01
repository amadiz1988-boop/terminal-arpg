import assert from 'node:assert/strict';
import vm from 'node:vm';
import {createAuctionClient} from '../../../ops/ro-stack/dashboard/auction-client.mjs';
import {createMailPanel, mailMessage} from '../../../ops/ro-stack/dashboard/mail-panel.mjs';
import {ReasonText} from '../../../ops/ro-stack/dashboard/reason-text.generated.mjs';
import {loadDashboardCore} from '../../../scripts/lib/load-dashboard-core.mjs';
class Element {
  children = []; className = ''; textContent = ''; dataset = {};
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  querySelector() { return null; }
}
export function mailReasons() {
  assert.equal(mailMessage('WEB_COMMAND_FAILED'), '操作失敗，請再試一次', 'JD2_MAIL_REASON_FAILED');
  assert.equal(mailMessage('WEB_COMMAND_EXPIRED'), '這次操作等候過久，尚未執行，請重新操作', 'JD2_MAIL_REASON_EXPIRED');
}
export async function manualRefresh() {
  const context = vm.createContext({setTimeout, clearTimeout, ReasonText, console});
  loadDashboardCore({files: ['state-delta'], autoRequires: false, context: context});
  globalThis.StateDelta = {commands: context.StateDelta.createCommandBus()};
  Object.assign(globalThis, {document: {createElement: () => new Element()}});
  const values = new Map(), id = '11111111-1111-4111-8111-111111111111'; let gets = 0, resolvePost;
  const posted = new Promise(resolve => {resolvePost = resolve;});
  const snapshot = {accountId: 1, charId: 7, consistent: true, map: 'g8l_hub', items: {}, mail: [], attachments: [],
    watches: [], market: [], orders: [], myListings: [], myOrders: [], inventory: [], watchListings: [], watchOrders: []};
  const storage = {getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key)};
  const client = createAuctionClient({storage, uuid: () => id, fetcher: async (url, options) => {
    if (options?.method === 'POST') return posted;
    if (url.includes('/ownership/commands/')) gets++;
    return url.includes('/snapshot') ? new Response(JSON.stringify(snapshot)) :
      new Response(JSON.stringify({command: {commandId: id, charId: 7, action: 'web_mail_read', status: 'QUEUED'}}), {status: options?.method === 'POST' ? 202 : 200});
  }});
  const panel = createMailPanel({host: new Element(), client});
  try {
    await panel.load(); const writing = client.write('mail/meta', {id: 11, action: 'read', value: true});
    assert.equal(client.following, true); await panel.load();
    assert.equal(gets, 1, 'JD2_MANUAL_REFRESH_GET');
    resolvePost(new Response(JSON.stringify({command: {commandId: id, charId: 7, seq: 1, action: 'web_mail_read', status: 'REJECTED', reasonCode: 'WEB_COMMAND_FAILED'}})));
    assert.equal((await writing)?.state, 'REJECTED', 'JD2_REFRESH_PRESERVES_OBSERVER');
    assert.equal(client.pending, null);
    panel.detach();
  } finally { panel.detach(); globalThis.CommandTracking.cancelAll(); delete globalThis.StateDelta; delete globalThis.document; }
}
