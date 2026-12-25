// G8L-211 the page's portable storage and shop (portable-session.mjs) against the server's own check and Native's answers (portable-service-data.mjs), without a browser.
import assert from 'node:assert/strict';
import {loadDashboardCore} from './load-dashboard-core.mjs';
import {portableWorld, received, wireBytes, CID, AID} from './portable-service-data.mjs';
import {portablePayload, portableWindow, PORTABLE_MOVED} from '../../ops/ro-stack/persistent-agent/portable-window.mjs';
import {createServiceSnapshots} from '../../ops/ro-stack/persistent-agent/service-snapshots.mjs';
import {projectMerchantCategory} from '../../ops/ro-stack/merchant-category-projection.mjs';
import {PortableStorage, PortableShop} from '../../ops/ro-stack/dashboard/portable-session.mjs';

export const context = {setTimeout, clearTimeout}; context.globalThis = context;
export const flush = async () => { for (let n = 0; n < 30; n++) await new Promise(r => setImmediate(r)); };
export const ids = {charId: CID, accountId: AID};

// The page: what it sends goes through the server's own check, the answer comes as a pushed row, the content as a notice and one read.
export function rig(kind, {lazyNotice = false, world = {}} = {}) {
  loadDashboardCore({files: ['state-delta'], autoRequires: false, context});
  const w = portableWorld(world), results = context.StateDelta.createCommandBus?.() ?? context.StateDelta.commands, seen = {posts: [], bodies: [], reads: [], states: [], bytes: []};
  let next = 0, sid = 0, bag = w.state(), pushed = null, asked = {};
  const snapshots = createServiceSnapshots({relay: {onEvent() {}, position: () => ({epoch: 'e1'})}});
  const push = () => { pushed = w.body(kind, asked); seen.bytes.push(wireBytes(pushed)); snapshots.accept({type: 'svcsnap', cid: CID, epoch: 'e1', serviceKind: kind, sid: ++sid, body: received(pushed)}); }; push(); seen.bytes.length = 0;
  const answer = (id, action, extra) => results.deliver({command: {commandId: id, charId: CID, action, reasonCode: null, ...extra}});
  const notice = (o = {}) => { push(); view.flow.notice({cid: CID, serviceKind: kind, sid: 1, ...o}); };
  const request = async (path, {body} = {}) => {
    if (!body) { seen.reads.push(path); const params = new URL(path, 'http://x').searchParams, window = portableWindow(snapshots.latest(CID, kind), {...ids, page: Number(params.get('page') ?? 0), view: snapshots.view(CID, kind)});
      if (params.get('bag') === String(window.inventoryGeneration)) delete window.inventory; return kind === 'KAFRA' ? window : projectMerchantCategory(window, {accountId: AID, sessionScope: 's', params}); }
    const {action, commandId, ...rest} = JSON.parse(body), payload = portablePayload(action, rest, {body: snapshots.latest(CID, kind), view: snapshots.view(CID, kind)}); assert.ok(payload, body); seen.bodies.push(body);
    if (Buffer.byteLength(body) > 8192) throw Object.assign(Error('x'), {code: 'REQUEST_TOO_LARGE', data: {admission: 'refused'}}); if (payload.moved) throw Object.assign(Error('x'), {code: PORTABLE_MOVED, data: {admission: 'refused'}});
    seen.posts.push(payload); asked = {page: payload.storId ?? 0, bag: payload.bag !== false};
    const extra = o.reply?.(action, payload); if (extra?.throw) throw extra.throw;
    const done = action === 'portable_open' ? o.open ?? {} : extra ?? w.transact(payload);
    setImmediate(() => {
      answer(commandId, action, done.status ? done : done.reason ? {status: 'REJECTED', reasonCode: done.reason} : {status: 'CONFIRMED', receipt: done.receipt ?? null, resultingRevision: w.revision});
      if (action === 'portable_transact') bag = w.state();
      if (!done.reason && !done.status && !o.quiet) (lazyNotice ? o.later = () => notice() : notice());
    });
    return {command: {commandId, charId: CID, action, status: 'QUEUED', reasonCode: null}};
  };
  const o = {}, view = new (kind === 'KAFRA' ? PortableStorage : PortableShop)({charId: CID, live: () => bag, request, results, noticeMs: 60, newId: () => `00000000-0000-4000-8000-${String(++next).padStart(12, '0')}`, update: state => seen.states.push(state)});
  return {w, view, seen, o, notice, snapshots, answer, loot: row => { w.loot(row); bag = w.state(); view.applyInventory(); }};
}
