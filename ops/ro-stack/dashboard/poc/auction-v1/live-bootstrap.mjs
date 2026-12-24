import { createAuctionClient, auctionProjection, auctionResultLines } from '../../auction-client.mjs';
import {ReasonText} from '../../reason-text.generated.mjs';
import {createServiceShell, mountScope, connectPagePush} from '../../service-shell.mjs';
import {auctionPage} from './app.js';

// 世界樹拍賣場：遊戲頁裡的服務面板（auction-shell.mjs 掛上）。關掉就整份收掉，再開重新掛。
export function mountAuction(root, {query = '', onClose = () => {}, connectServicePush = connectPagePush} = {}) {
  let page = null;
  const shell = createServiceShell({title: '拍賣場', tabs: [['market', '市場'], ['sell', '寄售'], ['orders', '收購'], ['mail', '郵件']].map(([id, label]) => ({id, label})),
    onTab: id => page?.showTab(id), onClose});
  shell.root.dataset.service = 'auction'; shell.aside.id = 'zenyText'; shell.body.id = 'panel';
  const make = (tag, props) => Object.assign(document.createElement(tag), props);
  shell.nav.lastChild.append(make('i', {id: 'mailBadge', className: 'svc-dot', hidden: true}));
  shell.body.before(make('p', {className: 'svc-note preview-note', textContent: '正在讀取伺服器資料…'}));
  const sheet = make('div', {id: 'sheet', className: 'sheet', hidden: true});
  sheet.innerHTML = '<div class="sheet-card" role="dialog" aria-modal="true" aria-labelledby="sheetTitle"><header><b id="sheetTitle"></b>' +
    '<button class="svc-round svc-x lg-rim" id="sheetClose" type="button" aria-label="關閉"></button></header><div id="sheetBody" class="sheet-body"></div></div>';
  shell.root.append(sheet, make('div', {id: 'toast', className: 'toast', role: 'status', hidden: true}));
  root.append(shell.root);
  const scope = mountScope(shell.root);
  const life = auctionLife({...scope, connectServicePush, showPage: live => { page = auctionPage({...scope, shell, query, LIVE: live}); }});
  return {dispose() { life.dispose(); page?.dispose(); scope.dispose(); shell.dispose(); }};
}
// The page's data: opening read, live push, results. document and window are this mount's own.
export function auctionLife({document, window, showPage, connectServicePush}) {
// G8L-211 J-D3 S4: a trade completes from Native's pushed values and this page's live push (no automatic readback);
// a result still missing at its deadline stays checking (Q1); the player's 重新整理 reads it once.
const client = createAuctionClient({update: showResult, characterLive: true});
const messages = {
  READ_TIMEOUT: '讀取逾時，請按「重新整理」手動再讀一次。',
  READ_CANCELLED: '已停止讀取。',
  MAIL_TEXT_PENDING: '上次寄信結果待確認，請重新開啟寫信以確認同一封信。',
  AUCTION_COMMAND_PENDING: '有一筆待確認的交易，請先重新整理查詢結果。',
  AUCTION_READ_MODEL_STALE: '角色資料尚未同步，請重新整理。',
  AUCTION_WORLD_TREE_REQUIRED: '交易與領取附件需位於世界樹，請回到世界樹並停止掛機後再試。',
  MAIL_ALL_NOT_LOADED: '附件未全部載入，請逐封領取。',
  WATCH_LIMIT: '此類追蹤已達 10 筆，請先移除一筆。',
  AUCTION_UNAVAILABLE: '拍賣服務尚未就緒，請稍後重新整理。',
  MAIL_PROTECTED_OR_MISSING: '信件尚有未領附件或已不存在。',
  AUCTION_SAVE_PENDING: '角色資料存檔中，結果稍後確認；請重新整理查詢，勿重送。',
};
const message = (code) => messages[code] || ReasonText.display(code);
let opening = false, closed = false, retryButton = null, push = null, live = null;
let lifetime = globalThis.CommandTracking.scope(), resumeOnPageshow = false;
const current = () => !closed && !lifetime.signal.aborted;
function suspend(reason = 'closed') { resumeOnPageshow = reason === 'pagehide' && !closed; closed = true; lifetime.abort(); client.detach(); push?.stop(); push = null; }
window.addEventListener('pagehide', () => suspend('pagehide'));
window.addEventListener('g211-command-scope-end', () => suspend('scope-end'));
window.addEventListener('pageshow', event => {
  if (!event.persisted || !closed || !resumeOnPageshow) return;
  resumeOnPageshow = false;
  closed = false; opening = false; lifetime = globalThis.CommandTracking.scope(); void open();
});
function showResult(result) {
  if (!current()) return;
  if (result.cells?.some(cell => cell === 'mailMeta' || cell === 'watchMeta')) {
    live?.applyMetadata?.(result);
    return;
  }
  const states = { CONFIRMED: '交易已確認', REJECTED: '交易已拒絕', UNCERTAIN: '交易結果未定，持續確認中，請勿重送', CHECKING: '結果確認中', PENDING: '交易仍待確認', AWAITING_READBACK: '交易收據已收到，等待角色資料同步', AWAITING_RECORD_READBACK: '等待原單與退款紀錄確認', CLOSED: '交易已結案' };
  const area = document.querySelector('#sheetBody'); area.replaceChildren();
  document.querySelector('#sheetTitle').textContent = states[result.state] || result.state;
  for (const text of auctionResultLines(result, message)) {
    const p = document.createElement('p'); p.className = 'hint'; p.textContent = text; area.append(p);
  }
  document.querySelector('#sheet').hidden = false;
}
async function open() {
  if (opening || !current()) return;
  const origin = lifetime, owns = () => current() && lifetime === origin;
  opening = true;
  if (retryButton) retryButton.disabled = true;
  try {
  await client.refresh(undefined, {signal: origin.signal});
  if (!owns()) return;
  push?.stop();
  push = connectServicePush({characterId: client.raw.charId, accountId: client.raw.accountId,
    onMail: data => {if (owns() && client.acceptMailEvent(data)) window.dispatchEvent(new Event('auction:native-update'));},
    onService: data => {if (owns() && data.snapshot && client.acceptPush(data.snapshot)) window.dispatchEvent(new Event('auction:native-update'));},
    onState: state => {if (owns()) client.acceptLive(state);}});
  // The service connection installs the writer after the opening read. Rebind
  // the metadata observer to that writer before C8 can deliver a saved receipt.
  client.detach(); client.acceptPush(client.raw);
  const first = !live;
  Object.assign(live ??= {}, {
    client, initial: auctionProjection(client.raw), project: () => auctionProjection(client.raw), message, showResult,
    isCurrent: current, scope: () => globalThis.CommandTracking.scope(lifetime.signal),
    claimAdmission(atts) {
      const s = client.raw;
      let reason = !s.consistent ? '角色資料尚未同步' : s.map !== 'g8l_hub' ? '領取附件需位於世界樹' : client.pending ? '上一筆指令待確認' :
        atts.length > 20 ? '每次最多 20 個附件，請逐封領取' : atts.some((a) => a.frozen || a.state !== 'UNCLAIMED') ? '附件正在處理或已受保護' : null;
      const zeny = atts.reduce((sum, a) => sum + (a.zeny || 0), 0);
      if (!reason && zeny + s.zeny > 2147483647) reason = '領取後 Zeny 超過上限';
      const itemAtts = atts.filter((a) => a.item);
      if (!reason && itemAtts.every((a) => Number.isFinite(s.items[a.item]?.weight)) &&
        itemAtts.reduce((sum, a) => sum + s.items[a.item].weight * a.amount, s.weight) > s.maxWeight) reason = '負重不足';
      // Full identity-sensitive stack/capacity admission stays Native. Do not
      // pretend matching item IDs alone imply compatible stacks.
      return { ok: !reason, reason };
    },
  });
  if (first) showPage(live); else window.dispatchEvent(new Event('auction:native-update'));
  if (client.pending && !client.following) void client.reconcile().then(r => {if (r && owns() && !r.cells?.some(cell => cell === 'mailMeta' || cell === 'watchMeta')) showResult(r);});
  } catch (error) {
    if (!owns()) return;
    document.querySelector('.preview-note').textContent = message(error.message);
    const panel = document.querySelector('#panel'); panel.replaceChildren();
    panel.textContent = '服務未就緒。此頁沒有示範商品或模擬扣款。';
    if (error.code === 'READ_TIMEOUT') {
      retryButton = document.createElement('button'); retryButton.type = 'button';
      retryButton.className = 'svc-plain'; retryButton.textContent = '重新讀取';
      retryButton.onclick = () => open(); panel.append(retryButton);
    }
  } finally { if (lifetime === origin) opening = false; }
}
return {opened: open(), dispose: suspend, get live() { return live; }};
}
