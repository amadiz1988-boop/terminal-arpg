import { createAuctionClient, auctionProjection, auctionResultLines } from '../../auction-client.mjs';
import { connectServicePush } from '../../service-push.mjs';
import {stateFetch} from '../../state-write.mjs';
const client = createAuctionClient({update: showResult});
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
const message = (code) => messages[code] || `操作未完成：${code}`;
// G8L-171: dashboard app.js reopens the World Tree page for ?return=world-tree (plain / showed character select).
let opening = false, closed = false, retryButton = null;
const close = () => { closed = true; client.detach(); location.assign('/?return=world-tree'); };
function showResult(result) {
  const states = { CONFIRMED: '交易已確認', REJECTED: '交易已拒絕', UNCERTAIN: '交易結果未定，持續確認中，請勿重送', CHECKING: '結果確認中', PENDING: '交易仍待確認', AWAITING_READBACK: '交易收據已收到，等待角色資料同步', AWAITING_RECORD_READBACK: '等待原單與退款紀錄確認', CLOSED: '交易已結案' };
  const area = document.querySelector('#sheetBody'); area.replaceChildren();
  document.querySelector('#sheetTitle').textContent = states[result.state] || result.state;
  for (const text of auctionResultLines(result, message)) {
    const p = document.createElement('p'); p.className = 'hint'; p.textContent = text; area.append(p);
  }
  document.querySelector('#sheet').hidden = false;
}
async function open() {
  if (opening || closed) return;
  opening = true;
  if (retryButton) retryButton.disabled = true;
  try {
  await client.refresh();
  if (closed) return;
  connectServicePush({characterId: client.raw.charId,
    onMail: data => {if (data.snapshot && client.acceptPush(data.snapshot)) window.dispatchEvent(new Event('auction:native-update'));},
    onService: data => {if (data.snapshot && client.acceptPush(data.snapshot)) window.dispatchEvent(new Event('auction:native-update'));},
    onLock: ({locked}) => {document.querySelector('#auction').inert = locked;}});
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem('ro-audio') || '{}'); } catch {}
  try { const response = await fetch('/api/preferences', { credentials: 'same-origin', cache: 'no-store' });
    if (response.ok) saved = { ...saved, ...(await response.json()).preferences, ...(typeof saved.muted === 'boolean' ? { muted: saved.muted } : {}) };
  } catch {}
  if (closed) return;
  let audio = { volume: saved.musicVolume ?? 40, muted: !!saved.muted || saved.musicEnabled === false }, saveTimer;
  function saveAudio(value) {
    if (audio.volume === value.volume && audio.muted === value.muted) return;
    const patch = { musicVolume: value.volume, musicEnabled: !value.muted, muted: value.muted };
    saved = { ...saved, ...patch }; audio = { ...value };
    try { localStorage.setItem('ro-audio', JSON.stringify(saved)); } catch {}
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => stateFetch('/api/preferences', { method: 'POST', credentials: 'same-origin', keepalive: true,
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) }).catch(() => {}), 250);
  }
  window.AUCTION_LIVE = {
    client, initial: auctionProjection(client.raw), project: () => auctionProjection(client.raw), close, message, showResult,
    audio: { get: () => ({ ...audio }), set: saveAudio },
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
  };
  const script = document.createElement('script'); script.src = './app.js';
  script.onload = () => { if (client.pending) client.reconcile().then((r) => r && showResult(r)); };
  document.body.append(script);
  } catch (error) {
    if (closed) return;
    document.querySelector('.preview-note').textContent = message(error.message);
    const panel = document.querySelector('#panel'); panel.replaceChildren();
    panel.textContent = '服務未就緒。此頁沒有示範商品或模擬扣款。';
    document.querySelector('#closeBtn').onclick = close;
    if (error.code === 'READ_TIMEOUT') {
      retryButton = document.createElement('button'); retryButton.type = 'button';
      retryButton.className = 'pill'; retryButton.textContent = '重新讀取';
      retryButton.onclick = () => open(); panel.append(retryButton);
    }
  } finally { opening = false; }
}
await open();
