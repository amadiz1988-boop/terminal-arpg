'use strict';
// World Tree Auction V1 isolated preview. Presentation only: every result shown
// here is a local demonstration receipt. Production UI renders Native receipts.
(() => {
const LIVE = window.AUCTION_LIVE;
const FX = LIVE ? LIVE.initial : window.AUCTION_FIXTURES;
document.addEventListener('keydown', (e) => { const t = e.target; if ((e.key === 'Enter' || e.key === ' ') && t.getAttribute && t.getAttribute('role') === 'button' && t.tagName !== 'BUTTON') { e.preventDefault(); t.click(); } });
// Items without an original client icon keep an empty frame; no substitute art.
document.addEventListener('error', (e) => { if (e.target.tagName === 'IMG') e.target.style.visibility = 'hidden'; }, true);
const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
const STORE = 'ghost-island.auction-v1.preview';
const AUDIO = 'ghost-island.audio.preview';
const FEE = 5000, TAX_BP = 300, MAX_TOTAL = 500000000, MAIL_CAP = 100, MAIL_WARN = 90;
const tax = (t) => Math.floor(t * TAX_BP / 10000);
const fmt = (n) => Number(n).toLocaleString('en-US');
const Z = (n) => fmt(n) + ' Z';
const icon = (id) => esc(FX.items[id]?.icon || '');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const bytes = (s) => new TextEncoder().encode(s).length;
const left = (sec) => sec <= 0 ? '已到期' : sec >= 86400 ? Math.floor(sec / 86400) + ' 天 ' + Math.floor(sec % 86400 / 3600) + ' 小時' : Math.max(1, Math.floor(sec / 3600)) + ' 小時';
const KIND = { weapon: '武器', armor: '防具', card: '卡片', box: '箱子', ore: '精煉材料', use: '消耗品' };
const SUBS = {
  weapon: [['dagger', '短劍'], ['1hsword', '單手劍'], ['2hsword', '雙手劍'], ['spear', '長矛'], ['axe', '斧'], ['mace', '鈍器'], ['staff', '杖'], ['bow', '弓'], ['knuckle', '拳套'], ['musical', '樂器'], ['whip', '鞭子'], ['book', '書'], ['katar', '拳刃'], ['gun', '槍'], ['huuma', '風魔飛鏢']],
  armor: [['head', '頭飾'], ['armor', '鎧甲'], ['shield', '盾牌'], ['garment', '披肩'], ['shoes', '鞋子'], ['accessory', '飾品']],
  card: [['weapon', '武器卡'], ['armor', '鎧甲卡'], ['shield', '盾牌卡'], ['garment', '披肩卡'], ['shoes', '鞋子卡'], ['head', '頭飾卡'], ['accessory', '飾品卡']],
  box: [['random', '隨機箱'], ['album', '收集冊']],
  ore: [['rough', '原石'], ['refined', '成品'], ['advanced', '高階礦石']],
  use: [['heal', '回復'], ['teleport', '傳送'], ['buff', '輔助']],
};
const CATEGORY = { CARD: '卡片', CLEAN_EQUIPMENT: '無強化無插卡裝備', REFINE_ORE: '精煉礦石', RANDOM_BOX: '隨機箱' };

let S = (() => {
  if (LIVE) return { ...FX, tab: 'market', filter: { q: '', kind: 'all', sort: 'new' }, orderView: 'market' };
  try { const v = JSON.parse(localStorage.getItem(STORE)); if (v && v.v === 1 && !params.has('reset')) return v; } catch {}
  const base = JSON.parse(JSON.stringify(FX));
  if (params.get('mail') === 'full')
    for (let i = 0; i < 10; i++) base.mails.push({ id: 900 + i, kind: 'PLAYER', from: '公會長', title: '公會通知 ' + (i + 1), body: '週末攻城集合。', read: i < 9, star: false, at: 1700500000 + i });
  if (params.get('bag') === 'full') base.bag = { ...base.bag, otherSlots: 90, weight: 23500 };
  return { v: 1, ...base, tab: 'market', filter: { q: '', kind: 'all', sort: 'new' }, orderView: 'market', seq: 1 };
})();
const save = () => { if (LIVE) { liveFilterChanged(); return; } localStorage.setItem(STORE, JSON.stringify(S)); };
const item = (k) => FX.items[k] || { zh: '道具 #' + k, kind: 'unknown', restricted: true };
let liveView = 0;
let liveTimer, liveFilterKey = JSON.stringify({ market: S.filter, orders: S.ofilter || {} });
const liveFilter = () => ({ market: S.filter, orders: S.ofilter || {}, offset: S.liveOffset || 0 });
function liveFilterChanged() {
  const key = JSON.stringify({ market: S.filter, orders: S.ofilter || {} });
  if (key === liveFilterKey) return; liveFilterKey = key; S.liveOffset = 0;
  clearTimeout(liveTimer); liveTimer = setTimeout(() => liveWork(null, () => LIVE.client.refresh(liveFilter())), 300);
}
// J-D3 S4: a list the trade's values could not place (client.stale) is read once when the player shows it.
let staleReading = false;
function readIfStale(section) {
  if (!LIVE || staleReading || !LIVE.client.stale.has(section)) return;
  staleReading = true;
  LIVE.client.refresh(liveFilter()).then(value => { if (value && LIVE.isCurrent?.() !== false) { liveApply(); render(); } }, () => {})
    .finally(() => { staleReading = false; });
}
function liveApply() { const data = LIVE.project(); FX.items = data.items; FX.me = data.me; FX.guildLeader = data.guildLeader; Object.assign(S, data); }
if (LIVE) window.addEventListener('auction:native-update', () => {if (LIVE.isCurrent?.() === false) return; liveApply(); render();});
if (LIVE) LIVE.applyMetadata = result => {
  if (LIVE.isCurrent?.() === false) return;
  if (result.state !== 'CONFIRMED') {
    toast(result.state === 'REJECTED' ? LIVE.message(result.reason) :
      result.state === 'UNCERTAIN' ? '結果未定，持續確認中，請勿重送。' :
      result.state === 'CHECKING' ? '結果確認中' : result.state === 'CLOSED' ? '原指令已結案' : '處理中');
    return;
  }
  liveApply();
  if (result.cells.includes('mailMeta')) {
    mailBadge();
    if (S.tab === 'mail') renderMail($('#panel'));
    if (!$('#homeMail').hidden) renderMail($('#homeMail'));
  }
  if (result.cells.includes('watchMeta')) {
    if (S.tab === 'market' && result.receipt.kind === 'market') renderMarket($('#panel'));
    if (S.tab === 'orders' && result.receipt.kind === 'orders') renderOrders($('#panel'));
  }
};
async function liveWork(btn, work) {
  if (btn?.disabled || btn?.classList.contains('busy') || LIVE.isCurrent?.() === false) return;
  const scope = LIVE.scope(), view = liveView, tab = S.tab, writer = globalThis.stateWriter, token = writer?.token();
  const owner = () => globalThis.stateWriter === writer && writer?.token() === token && writer?.isCurrent?.() !== false;
  const current = () => !scope.signal.aborted && owner() && LIVE.isCurrent?.() !== false && view === liveView && tab === S.tab;
  if (btn) { btn.disabled = true; btn.classList.add('busy'); }
  const focus = document.activeElement?.id, position = document.activeElement?.selectionStart;
  let completed = false;
  try {
    const result = await work(); if (!current() || result === null) return;
    if (result?.cells?.some(cell => cell === 'mailMeta' || cell === 'watchMeta')) {
      if (result.state === 'CONFIRMED' && result.receipt?.deleted) closeSheet();
      return;
    }
    completed = true; liveApply(); closeSheet(); render(); if (result?.state) LIVE.showResult(result);
    if (result?.confirmed && result?.requestId) toast(result.cleanupPending ? '信件已寄達，信箱整理待完成' : '信件已寄達');
  } catch (error) { if (current()) toast(LIVE.message(error.message)); }
  finally {
    if (current() || completed && !scope.signal.aborted && owner() && LIVE.isCurrent?.() !== false && tab === S.tab && view + 1 === liveView) {
      if (btn) { btn.disabled = false; btn.classList.remove('busy'); }
      if (view === liveView || view + 1 === liveView) {
        const input = focus && document.getElementById(focus); if (input && ['q', 'oq'].includes(focus)) { input.focus(); try { input.setSelectionRange(position, position); } catch {} }
      }
    }
    scope.abort();
  }
}
const liveInventory = (v) => ({ itemId: Number(v.item), inventoryIndex: v.idx, inventoryGeneration: v.inventoryGeneration, itemIdentity: v.itemIdentity });
function liveClaim(atts) { return LIVE.client.command('service_mail_claim', { attachments: LIVE.client.claims(atts) }); }
function liveWatch(kind, id, enabled) { void liveWork(null, () => LIVE.client.write('watch', { kind, id, enabled })); return '更新追蹤中…'; }
function liveClearWatches(kind, ids) {
  return liveWork(null, async () => {
    let result = null;
    for (const id of ids) {
      result = await LIVE.client.write('watch', {kind, id, enabled: false});
      if (result?.state !== 'CONFIRMED') break;
    }
    return result;
  });
}
const label = (k, refine, cards) => (refine ? '+' + refine + ' ' : '') + item(k).zh + (item(k).slots ? '[' + item(k).slots + ']' : '') + (cards && cards.length ? ' · ' + cards.map((c) => item(c).zh.replace('卡片', '')).join('、') : '');

// Equipment slots and socketed card effects, so players see exactly what they buy.
const gearKind = (k) => item(k).kind === 'weapon' || item(k).kind === 'armor';
function slotTag(l) {
  if (!gearKind(l.item)) return '';
  const n = item(l.item).slots || 0, used = (l.cards || []).length;
  return n ? '<span class="tag' + (used < n ? ' ok' : '') + '">洞 ' + used + '/' + n + '</span>' : '<span class="tag">無洞</span>';
}
function cardGroups(cards) { const m = new Map(); for (const c of cards || []) m.set(c, (m.get(c) || 0) + 1); return [...m]; }
function cardLine(cards) {
  return cardGroups(cards).map(([c, n]) => item(c).zh.replace('卡片', '') + (n > 1 ? ' ×' + n : '') + '：' + (item(c).effect || '效果資料缺漏')).join('；');
}
// A card shows where it can be socketed and its own effect; equipment shows its socketed cards.
const SLOT_LABEL = { weapon: '武器', armor: '鎧甲', shield: '盾牌', garment: '披肩', shoes: '鞋子', head: '頭飾', accessory: '飾品' };
const selfEffect = (k) => item(k).kind === 'card' ? (SLOT_LABEL[item(k).sub] ? '插' + SLOT_LABEL[item(k).sub] + '：' : '') + (item(k).effect || '效果資料缺漏') : '';
const effectLine = (k, cards) => selfEffect(k) || ((cards || []).length ? cardLine(cards) : '');
// One line per card type in lists (ellipsis), full text in sheets.
const effHtml = (k, cards) => {
  const own = selfEffect(k);
  if (own) return '<span class="cards-line">' + esc(own) + '</span>';
  const groups = cardGroups(cards);
  return groups.length ? '<span class="cards-line multi">' + groups.map(([c, n]) => '<span>' + esc(item(c).zh.replace('卡片', '') + (n > 1 ? ' ×' + n : '') + '：' + (item(c).effect || '效果資料缺漏')) + '</span>').join('') + '</span>' : '';
};
const baseName = (k, refine) => (refine ? '+' + refine + ' ' : '') + item(k).zh + (item(k).slots ? '[' + item(k).slots + ']' : '');

/* ---------- Toast ---------- */
let toastTimer = 0;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), 2600); }

/* ---------- Daily sin film with shock focus ---------- */
let manifest = null, sin = null;
const video = $('#bg'), blur = $('#bgBlur');
function taipeiWeekday() {
  const d = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Taipei', weekday: 'short' }).format(new Date());
  return { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }[d];
}
// Character-centred stage. The full 16:9 frame is laid out at cover scale with the
// character anchored on screen (centred on portrait). The shock camera works
// around the window and never moves or fades it.
function shockScale() {
  if (!sin) return;
  const W = 1280, H = 720, vw = innerWidth, vh = innerHeight, [cx, cy] = sin.idleFocus;
  const k = Math.max(vw / W, vh / H), fw = W * k, fh = H * k, portrait = vw < vh;
  const ax = portrait ? vw * 0.5 : cx * vw, ay = portrait ? vh * 0.3 : cy * vh;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const left = clamp(ax - cx * fw, vw - fw, 0), top = clamp(ay - cy * fh, vh - fh, 0);
  const st = document.documentElement.style;
  st.setProperty('--fw', fw + 'px'); st.setProperty('--fh', fh + 'px');
  st.setProperty('--fl', left + 'px'); st.setProperty('--ft', top + 'px');
  const win = $('#auction'), r = win.hidden ? null : win.getBoundingClientRect();
  let scale = 1, newLeft = left, newTop = top;
  if (portrait) {
    // Phone: shrink the frame and pin it to the top so it exactly fills the band above the window.
    const band = r ? Math.max(vh * 0.25, r.top) : vh;
    scale = Math.min(1, Math.max(band / fh, vw / fw));
    const w = fw * scale;
    newLeft = clamp(vw / 2 - cx * w, vw - w, 0); newTop = 0;
  } else if (r) {
    // Web: no zoom; slide right so the character sits in the middle of the area beside the window.
    const freeLeft = Math.min(vw * 0.6, r.right + 8), charX = left + cx * fw;
    newLeft = left + clamp((freeLeft + vw) / 2 - charX, 0, freeLeft);
  }
  st.setProperty('--shock-scale', scale.toFixed(3));
  st.setProperty('--shock-dx', (newLeft - left) + 'px');
  st.setProperty('--shock-dy', (newTop - top) + 'px');
}
addEventListener('resize', shockScale);
function setFocus(f) { document.documentElement.style.setProperty('--focus-x', (f[0] * 100).toFixed(1) + '%'); document.documentElement.style.setProperty('--focus-y', (f[1] * 100).toFixed(1) + '%'); }
function watchShock() {
  if (sin && manifest && !video.paused) {
    const t = video.currentTime, tl = manifest.timeline;
    const shock = t >= tl.shockAt - 0.2 && t < tl.returnAt;
    if (shock !== document.body.classList.contains('shock')) {
      if (shock) shockScale();
      document.body.classList.toggle('shock', shock);
      setFocus(sin.idleFocus);
      if (shock && Math.abs(blur.currentTime - t) > 0.25) blur.currentTime = t;
    }
  }
  requestAnimationFrame(watchShock);
}
async function loadFilm() {
  try { const response = await fetch((LIVE ? '/api/auction/assets/' : '/sin-assets/') + 'manifest.json'); if (!response.ok) throw new Error('MEDIA_UNAVAILABLE'); manifest = await response.json(); } catch { manifest = null; }
  const day = Number(params.get('day')) || taipeiWeekday();
  sin = manifest?.sins?.find((s) => s.weekday === day) ?? null;
  $('#sinBadge').textContent = sin ? sin.name : '';
  $('#sinBadge').hidden = !sin;
  if (!sin) return;
  setFocus(sin.idleFocus);
  video.poster = (LIVE ? '/api/auction/assets/' : '/sin-assets/') + '' + sin.poster;
  video.src = blur.src = (LIVE ? '/api/auction/assets/' : '/sin-assets/') + '' + sin.video;
  shockScale();
  const seek = Number(params.get('seek'));
  if (seek > 0) video.addEventListener('loadedmetadata', () => { video.currentTime = blur.currentTime = seek; }, { once: true });
  video.play().catch(() => {}); blur.play().catch(() => {});
  requestAnimationFrame(watchShock);
  setupPlaylist();
}

/* ---------- BGM playlist + global volume ---------- */
const bgm = $('#bgm');
let audio = (() => { if (LIVE) return LIVE.audio.get(); try { return { volume: 40, muted: false, ...JSON.parse(localStorage.getItem(AUDIO)) }; } catch { return { volume: 40, muted: false }; } })();
let playlist = [], track = 0, started = false;
function trackInfo() { return manifest?.bgm.tracks.find((t) => t.id === playlist[track]); }
function applyVolume() {
  const t = trackInfo();
  bgm.volume = audio.muted ? 0 : Math.min(1, (audio.volume / (LIVE ? 200 : 100)) * (t?.playbackGain ?? 1));
  $('#audioBtn').dataset.muted = String(audio.muted || audio.volume === 0);
  $('#volume').value = audio.volume;
  $('#volumeText').textContent = audio.muted ? '靜音' : audio.volume + '%';
  $('#muteBtn').textContent = audio.muted ? '取消靜音' : '靜音';
  $('#nowPlaying').textContent = t ? (started ? '正在播放：' : '點一下畫面開始播放：') + t.title : '';
  if (LIVE) LIVE.audio.set(audio); else localStorage.setItem(AUDIO, JSON.stringify(audio));
}
function playTrack(i) {
  track = i % playlist.length;
  const t = trackInfo();
  bgm.src = (LIVE ? '/api/auction/assets/' : '/sin-assets/') + '' + encodeURIComponent(t.file).replace(/%2F/g, '/');
  applyVolume();
  if (started) bgm.play().catch(() => {});
}
function setupPlaylist() {
  if (!manifest?.bgm || !sin?.playOrder) return;
  playlist = sin.playOrder.slice();  // today's track first, then the fixed cycle
  playTrack(0);
}
bgm.addEventListener('ended', () => playTrack(track + 1));
const startAudio = () => { if (started || !playlist.length) return; started = true; bgm.play().catch(() => {}); applyVolume(); };
window.addEventListener('pointerdown', startAudio, { once: false });
$('#audioBtn').onclick = (e) => { e.stopPropagation(); const p = $('#volumePop'); p.hidden = !p.hidden; $('#audioBtn').setAttribute('aria-expanded', String(!p.hidden)); applyVolume(); };
$('#volume').oninput = (e) => { audio.volume = Number(e.target.value); if (audio.volume > 0) audio.muted = false; applyVolume(); };
$('#muteBtn').onclick = () => { audio.muted = !audio.muted; applyVolume(); };
document.addEventListener('pointerdown', (e) => { const p = $('#volumePop'); if (!p.hidden && !p.contains(e.target) && !$('#audioBtn').contains(e.target)) { p.hidden = true; $('#audioBtn').setAttribute('aria-expanded', 'false'); } });

/* ---------- Resizable window width (desktop only; phones stay full width) ---------- */
const WIDTH_KEY = 'ghost-island.auction-v1.width';
function setWidth(w) {
  const max = Math.max(360, Math.min(900, innerWidth * 0.7)), v = Math.round(Math.min(max, Math.max(360, w)));
  document.documentElement.style.setProperty('--au-w', v + 'px'); return v;
}
(() => {
  const saved = Number(localStorage.getItem(WIDTH_KEY)); if (saved) setWidth(saved);
  const handle = $('#resizeHandle'); let start = null;
  handle.addEventListener('pointerdown', (e) => { start = { x: e.clientX, w: $('#auction').getBoundingClientRect().width }; handle.setPointerCapture(e.pointerId); document.body.classList.add('resizing'); });
  handle.addEventListener('pointermove', (e) => { if (start) setWidth(start.w + e.clientX - start.x); });
  const end = () => { if (!start) return; start = null; document.body.classList.remove('resizing'); localStorage.setItem(WIDTH_KEY, String(Math.round($('#auction').getBoundingClientRect().width))); shockScale(); };
  handle.addEventListener('pointerup', end); handle.addEventListener('pointercancel', end);
  handle.addEventListener('dblclick', () => { localStorage.removeItem(WIDTH_KEY); document.documentElement.style.removeProperty('--au-w'); shockScale(); });
  handle.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); const w = setWidth($('#auction').getBoundingClientRect().width + (e.key === 'ArrowRight' ? 20 : -20)); localStorage.setItem(WIDTH_KEY, String(w)); shockScale(); } });
})();

/* ---------- Window: minimize / close / reopen ---------- */
$('#minBtn').onclick = () => { $('#auction').hidden = true; $('#volumePop').hidden = true; const r = $('#restoreBtn'); r.textContent = '拍賣場' + (sin ? '・' + sin.name : ''); r.hidden = false; };
$('#restoreBtn').onclick = () => { $('#restoreBtn').hidden = true; $('#auction').hidden = false; };
$('#closeBtn').onclick = () => { if (LIVE) { bgm.pause(); LIVE.close(); return; } $('#auction').hidden = true; $('#restoreBtn').hidden = true; $('#homePage').hidden = false; bgm.pause(); };
$('#homeMailBtn').onclick = () => { const m = $('#homeMail'); m.hidden = !m.hidden; $('#homeMailBtn').setAttribute('aria-selected', String(!m.hidden)); if (!m.hidden) renderMail(m); };
$('#reopenBtn').onclick = () => {
  $('#homeMail').hidden = true; $('#homeMailBtn').setAttribute('aria-selected', 'false');
  $('#homePage').hidden = true; const tr = $('#travel'); tr.hidden = false;
  setTimeout(() => { tr.hidden = true; $('#auction').hidden = false; if (started) bgm.play().catch(() => {}); }, 1200);
};

/* ---------- Pending command UX (receipt simulated in preview) ---------- */
function submit(btn, work) {
  if (LIVE) return liveWork(btn, work);
  if (btn.classList.contains('busy')) return;  // one command per click, never resubmit
  btn.classList.add('busy'); const text = btn.textContent; btn.textContent = '處理中…';
  setTimeout(() => { btn.classList.remove('busy'); btn.textContent = text; const msg = work(); save(); closeSheet(); render(); if (msg) toast(msg); }, 700);
}

/* ---------- Sheet ---------- */
function openSheet(title, html, bind) { liveView += 1; $('#sheetTitle').textContent = title; $('#sheetBody').innerHTML = html; $('#sheet').hidden = false; bind?.($('#sheetBody')); }
function closeSheet() { liveView += 1; $('#sheet').hidden = true; $('#sheetBody').innerHTML = ''; }
$('#sheetClose').onclick = closeSheet;
$('#sheet').addEventListener('pointerdown', (e) => { if (e.target.id === 'sheet') closeSheet(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeSheet(); $('#volumePop').hidden = true; } });

const heroHtml = (k, refine, cards, sub) => '<div class="hero"><span class="ico"><img src="' + icon(k) + '" alt=""></span><div><b>' + esc(label(k, refine, cards)) + '</b>' + (selfEffect(k) ? effHtml(k) : '') + '<small>' + esc(sub) + '</small></div></div>';
function stepper(id, value, max) {
  return '<div class="stepper"><button type="button" data-step="-1" data-for="' + id + '">−</button><input id="' + id + '" inputmode="numeric" value="' + value + '" data-max="' + max + '"><button type="button" data-step="1" data-for="' + id + '">＋</button></div>';
}
function bindSteppers(root, onChange) {
  root.querySelectorAll('[data-step]').forEach((b) => (b.onclick = () => { const i = root.querySelector('#' + b.dataset.for); const max = Number(i.dataset.max) || 1; i.value = Math.min(max, Math.max(1, (parseInt(i.value, 10) || 1) + Number(b.dataset.step))); onChange(); }));
  root.querySelectorAll('.stepper input').forEach((i) => (i.oninput = onChange));
}
const intOf = (el, min, max) => { const v = parseInt(String(el.value).replace(/[^0-9]/g, ''), 10); return Number.isSafeInteger(v) && v >= min && v <= max ? v : null; };

/* ---------- Market ---------- */
function marketRows() {
  if (LIVE) return S.listings;
  const f = S.filter, q = f.q.trim();
  const gear = f.kind === 'weapon' || f.kind === 'armor';
  let rows = S.listings.filter((l) => (f.kind === 'all' || item(l.item).kind === f.kind) && (!f.sub || f.sub === 'all' || item(l.item).sub === f.sub) &&
    (!gear || !f.noCard || !l.cards.length) && (!gear || !f.refineMin || l.refine >= f.refineMin) &&
    (!gear || !(f.cards && f.cards.length) || l.cards.some((c) => f.cards.includes(c))) &&
    (!gear || f.slots == null || f.slots === 'any' || f.slots === 'free' || (item(l.item).slots || 0) === Number(f.slots)) &&
    (!gear || !f.freeSlot || l.cards.length < (item(l.item).slots || 0)) && (!q || label(l.item, l.refine, l.cards).includes(q)));
  rows.sort(f.sort === 'low' ? (a, b) => a.unit - b.unit : f.sort === 'high' ? (a, b) => b.unit - a.unit : f.sort === 'end' ? (a, b) => a.left - b.left : (a, b) => b.id - a.id);
  return rows;
}
const WATCH_MAX = 10;
const watching = (id) => (S.watch || []).includes(id);
function toggleWatch(l) {
  if (LIVE) return liveWatch('market', l.id, !watching(l.id));
  S.watch = S.watch || []; S.watchSnap = S.watchSnap || {};
  if (watching(l.id)) { S.watch = S.watch.filter((x) => x !== l.id); delete S.watchSnap[l.id]; save(); return '已取消追蹤'; }
  if (S.watch.length >= WATCH_MAX) return '追蹤最多 ' + WATCH_MAX + ' 筆，請先移除一筆';
  S.watch.unshift(l.id); S.watchSnap[l.id] = { item: l.item, refine: l.refine, cards: l.cards, qty: l.qty, unit: l.unit, seller: l.seller }; save(); return '已加入追蹤';
}
const refreshIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 5v6h-6"/></svg>';
const refreshedText = () => '更新於 ' + new Date(S.refreshedAt || Date.now()).toLocaleTimeString('zh-TW', { hour12: false });
function refreshBtn() { return '<button class="icon-btn dark refresh" id="refresh" type="button" aria-label="重新整理">' + refreshIcon + '</button>'; }
function bindRefresh(p, again) { p.querySelector('#refresh').onclick = () => { if (LIVE) return liveWork(null, async () => { await LIVE.client.refresh(liveFilter()); return LIVE.client.reconcile(); }); S.refreshedAt = Date.now(); save(); again(p); toast('已更新'); }; }
function marketRow(l, gone) {
  return '<div class="row' + (gone ? ' disabled' : '') + '" role="button" tabindex="0" data-id="' + l.id + '"><span class="ico"><img src="' + icon(l.item) + '" alt="" loading="lazy"></span><span><span class="name">' + esc(baseName(l.item, l.refine)) + (l.qty > 1 ? ' ×' + l.qty : '') + slotTag(l) + (gone ? '<span class="tag bad">已下架</span>' : l.seller === FX.me ? '<span class="tag ok">你的商品</span>' : '') + '</span>' + effHtml(l.item, l.cards) + '<span class="meta">' + esc(l.seller) + (gone ? '' : '・剩 ' + left(l.left)) + '</span></span><span class="price">' + Z(l.unit * l.qty) + (l.qty > 1 ? '<small>單價 ' + Z(l.unit) + '</small>' : '') + '</span>' +
    (gone ? '<button class="star" type="button" data-unwatch="' + l.id + '" aria-label="移除追蹤">✕</button>' : '<button class="star" type="button" data-watch="' + l.id + '" aria-label="' + (watching(l.id) ? '取消追蹤' : '加入追蹤') + '">' + (watching(l.id) ? '★' : '☆') + '</button>') + '</div>';
}
function bindMarketRows(p) {
  p.querySelectorAll('.row[data-id]').forEach((r) => (r.onclick = () => { const l = (LIVE && S.mview === 'watch' ? Object.values(S.watchSnap).filter((x) => x.state === 'ACTIVE' && x.left > 0) : S.listings).find((x) => x.id === Number(r.dataset.id)); if (l) buySheet(l); }));
  p.querySelectorAll('[data-watch]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); const l = (LIVE && S.mview === 'watch' ? Object.values(S.watchSnap).filter((x) => x.state === 'ACTIVE' && x.left > 0) : S.listings).find((x) => x.id === Number(b.dataset.watch)); toast(toggleWatch(l)); renderMarket(p); }));
  p.querySelectorAll('[data-unwatch]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); const id = Number(b.dataset.unwatch); if (LIVE) return liveWatch('market', id, false); S.watch = S.watch.filter((x) => x !== id); delete S.watchSnap[id]; save(); renderMarket(p); }));
}
function renderWatch(p, head) {
  const ids = S.watch || [], gone = ids.filter((id) => !(LIVE ? Object.values(S.watchSnap).filter((l) => l.state === 'ACTIVE' && l.left > 0) : S.listings).some((l) => l.id === id));
  p.innerHTML = head + '<div class="section-title"><span>追蹤 ' + ids.length + ' / ' + WATCH_MAX + '</span>' + (gone.length ? '<button class="pill small" id="clearGone" type="button">清除已下架（' + gone.length + '）</button>' : '') + '</div>' +
    '<div class="list">' + (ids.length ? ids.map((id) => { const l = (LIVE && S.mview === 'watch' ? Object.values(S.watchSnap).filter((x) => x.state === 'ACTIVE' && x.left > 0) : S.listings).find((x) => x.id === id); return l ? marketRow(l, false) : marketRow({ id, ...S.watchSnap[id] }, true); }).join('') : '<p class="empty">在商品旁點 ☆ 就能追蹤，錢夠了再回來買。</p>') + '</div>';
  p.querySelector('#clearGone')?.addEventListener('click', () => { if (LIVE) return liveClearWatches('market', gone); for (const id of gone) delete S.watchSnap[id]; S.watch = ids.filter((id) => !gone.includes(id)); save(); renderMarket(p); });
}
function renderMarket(p) {
  const f = S.filter, view = S.mview || 'all';
  if (view === 'all') readIfStale('market');
  const head = '<nav class="seg small" role="tablist" id="mview"><button role="tab" data-v="all" aria-selected="' + (view === 'all') + '">全部商品</button><button role="tab" data-v="watch" aria-selected="' + (view === 'watch') + '">追蹤 ' + (S.watchCounts?.market ?? (S.watch || []).length) + '/' + WATCH_MAX + '</button></nav>';
  const bindView = () => p.querySelectorAll('#mview button').forEach((b) => (b.onclick = () => { S.mview = b.dataset.v; save(); renderMarket(p); }));
  if (view === 'watch') { renderWatch(p, head); bindView(); bindMarketRows(p); return; }
  p.innerHTML = head + '<div class="toolbar"><div class="search"><input id="q" type="search" placeholder="搜尋道具名稱" value="' + esc(f.q) + '" enterkeyhint="search"><select id="sort" aria-label="排序"><option value="new">最新上架</option><option value="low">價格低</option><option value="high">價格高</option><option value="end">即將結束</option></select>' + refreshBtn() + '</div>' +
    '<div class="chips" id="kinds">' + [['all', '全部'], ...Object.entries(KIND)].map(([k, v]) => '<button type="button" data-kind="' + k + '" aria-pressed="' + (f.kind === k) + '">' + v + '</button>').join('') + '</div>' +
    (SUBS[f.kind] ? '<div class="chips sub" id="subs">' + [['all', '全部' + KIND[f.kind]], ...SUBS[f.kind]].filter(([k]) => k === 'all' || f.allSubs || f.sub === k || S.listings.some((l) => item(l.item).kind === f.kind && item(l.item).sub === k)).map(([k, v]) => { const n = k === 'all' ? 0 : S.listings.filter((l) => item(l.item).kind === f.kind && item(l.item).sub === k).length; return '<button type="button" data-sub="' + k + '" aria-pressed="' + ((f.sub || 'all') === k) + '"' + (k !== 'all' && !n ? ' class="none"' : '') + '>' + v + (k !== 'all' ? ' <small>' + n + '</small>' : '') + '</button>'; }).join('') + '<button type="button" id="allSubs" class="more-chip">' + (f.allSubs ? '只看有商品' : '顯示全部') + '</button></div>' : '') +
    (f.kind === 'weapon' || f.kind === 'armor' ? '<div class="chips sub" id="gearFlags"><button type="button" id="cardPick" aria-pressed="' + !!(f.cards && f.cards.length) + '">' + (f.cards && f.cards.length ? '插卡：' + esc(f.cards.map((c) => item(c).zh.replace('卡片', '')).join('、')) + ' ✕' : '插卡 ▾') + '</button><button type="button" data-flag="noCard" aria-pressed="' + !!f.noCard + '">未插卡</button>' +
      '<label class="chip-select' + (f.refineMin ? ' on' : '') + '">精煉 ≥<select id="refineMin" aria-label="精煉值下限"><option value="0">不限</option>' + Array.from({ length: 20 }, (_, i) => '<option value="' + (i + 1) + '">+' + (i + 1) + '</option>').join('') + '</select></label></div>' +
      '<div class="chips sub" id="slotChips"><label class="chip-select' + (f.slots != null && f.slots !== 'any' && f.slots !== 'free' ? ' on' : '') + '">洞數<select id="slotCount" aria-label="洞數"><option value="any">不限</option><option value="0">無洞</option>' + [1, 2, 3, 4].map((n) => '<option value="' + n + '">' + n + ' 洞</option>').join('') + '</select></label>' +
      '<button type="button" data-flag="freeSlot" aria-pressed="' + !!f.freeSlot + '">還有空洞</button></div>' : '') + '</div>' +
    '<p class="hint refreshed">' + refreshedText() + '</p><div class="list" id="list"></div>';
  p.querySelector('#sort').value = f.sort;
  const draw = () => {
    const rows = marketRows();
    p.querySelector('#list').innerHTML = rows.length ? rows.map((l) => marketRow(l, false)).join('') : '<p class="empty">找不到符合的商品</p>';
    bindMarketRows(p);
  };
  bindView(); bindRefresh(p, renderMarket);
  p.querySelector('#q').oninput = (e) => { f.q = e.target.value; if (LIVE) save(); draw(); };
  p.querySelector('#sort').onchange = (e) => { f.sort = e.target.value; save(); draw(); };
  p.querySelectorAll('#kinds button').forEach((b) => (b.onclick = () => { f.kind = b.dataset.kind; f.sub = 'all'; f.cards = []; f.slots = 'any'; f.freeSlot = false; f.refineMin = 0; save(); renderMarket(p); }));
  p.querySelectorAll('#subs button').forEach((b) => (b.onclick = () => { f.sub = b.dataset.sub; save(); renderMarket(p); }));
  p.querySelectorAll('#gearFlags button[data-flag]').forEach((b) => (b.onclick = () => { f[b.dataset.flag] = !f[b.dataset.flag]; if (b.dataset.flag === 'noCard' && f.noCard) f.cards = []; save(); renderMarket(p); }));
  p.querySelector('#allSubs')?.addEventListener('click', () => { f.allSubs = !f.allSubs; save(); renderMarket(p); });
  const rm = p.querySelector('#refineMin'); if (rm) { rm.value = String(f.refineMin || 0); rm.onchange = () => { f.refineMin = Number(rm.value) || 0; save(); renderMarket(p); }; }
  const sc = p.querySelector('#slotCount'); if (sc) { sc.value = f.slots == null || f.slots === 'free' ? 'any' : String(f.slots); sc.onchange = () => { f.slots = sc.value; save(); renderMarket(p); }; }
  p.querySelectorAll('#slotChips button[data-flag]').forEach((b) => (b.onclick = () => { f.freeSlot = !f.freeSlot; save(); renderMarket(p); }));
  p.querySelector('#cardPick')?.addEventListener('click', () => { if (f.cards && f.cards.length) { f.cards = []; save(); renderMarket(p); } else cardFilterSheet(p); });
  draw();
}
// Equipment card filter: cards actually socketed in current gear listings, with counts.
function cardFilterSheet(p) {
  const f = S.filter, counts = {};
  for (const l of S.listings) if (item(l.item).kind === f.kind) for (const c of new Set(l.cards)) counts[c] = (counts[c] || 0) + 1;
  if (LIVE) { for (const key of Object.keys(counts)) delete counts[key]; for (const row of LIVE.client.raw.marketCards || []) if (item(row.itemId).kind === f.kind) counts[row.cardId] = (counts[row.cardId] || 0) + row.count; }
  const all = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
  let picked = new Set(f.cards || []);
  openSheet('依插卡篩選' + KIND[f.kind], '<input id="cardQ" class="card-search" type="search" placeholder="搜尋卡片名稱">' +
    '<div class="grid-pick card" id="cardGrid"></div><p class="hint">可複選；裝備只要插了其中一張就會列出。</p>' +
    '<div class="actions"><button class="pill" id="cardClear" type="button">清除</button><button class="pill primary" id="cardApply" type="button">套用</button></div>', (root) => {
    const draw = () => {
      const q = root.querySelector('#cardQ').value.trim();
      const list = all.filter((c) => !q || item(c).zh.includes(q));
      root.querySelector('#cardGrid').innerHTML = list.length ? list.map((c) => '<button type="button" data-card="' + c + '" aria-pressed="' + picked.has(c) + '"><img src="' + icon(c) + '" alt=""><span>' + esc(item(c).zh) + '</span><i>' + counts[c] + '</i></button>').join('') : '<p class="empty">目前市場上沒有插這張卡的' + KIND[f.kind] + '</p>';
      root.querySelectorAll('[data-card]').forEach((b) => (b.onclick = () => { const c = b.dataset.card; picked.has(c) ? picked.delete(c) : picked.add(c); draw(); }));
    };
    root.querySelector('#cardQ').oninput = draw;
    root.querySelector('#cardClear').onclick = () => { picked = new Set(); draw(); };
    root.querySelector('#cardApply').onclick = () => { f.cards = [...picked]; if (f.cards.length) f.noCard = false; save(); closeSheet(); renderMarket(p); };
    draw();
  });
}
function buySheet(l) {
  const total = l.unit * l.qty, enough = S.zeny >= total && (!LIVE || !l.frozen), own = LIVE ? !!l.own : l.seller === FX.me;
  openSheet('購買', heroHtml(l.item, l.refine, l.cards, '賣家 ' + l.seller + '・剩 ' + left(l.left)) +
    (gearKind(l.item) ? '<div class="card kv"><span>洞數</span><b>' + (item(l.item).slots ? (l.cards || []).length + ' / ' + item(l.item).slots + (item(l.item).slots > (l.cards || []).length ? '（還有空洞）' : '（已插滿）') : '無洞') + '</b>' + cardGroups(l.cards).map(([c, n]) => '<span class="card-name">' + esc(item(c).zh) + (n > 1 ? ' ×' + n : '') + '</span><b class="effect">' + esc(item(c).effect || '效果資料缺漏') + '</b>').join('') + '</div>' : '') +
    '<div class="card kv"><span>數量</span><b>' + l.qty + '</b><span>單價</span><b>' + Z(l.unit) + '</b><hr><span>支付</span><b class="total">' + Z(total) + '</b>' + (enough ? '<span>購買後持有</span><b>' + Z(S.zeny - total) : '<span>還差</span><b>' + Z(total - S.zeny)) + '</b></div>' +
    '<p class="hint">購買後物品會寄到郵件，到郵件領取即可。手續費由賣家支付。</p>' +
    (own ? '<div class="banner">這是你的商品，可到「寄售」分頁下架。</div>' : enough ? '' : '<div class="banner alert">Zeny 不足</div>') +
    '<div class="actions"><button class="pill" id="watchGo" type="button">' + (watching(l.id) ? '★ 已追蹤' : '☆ 追蹤') + '</button><button class="pill primary" id="buyGo" type="button"' + (enough && !own ? '' : ' disabled') + '>確認購買</button></div>', (root) => {
    root.querySelector('#watchGo').onclick = () => { toast(toggleWatch(l)); closeSheet(); render(); };
    root.querySelector('#buyGo').onclick = (e) => submit(e.currentTarget, () => {
      if (LIVE) return LIVE.client.command('service_auction_buy', { listingId: l.id, listingVersion: l.version, expectedTotal: total });
      S.zeny -= total; S.listings = S.listings.filter((x) => x.id !== l.id);
      S.mails.push({ id: Date.now(), kind: 'SYSTEM', from: '拍賣場', title: '購買成功：' + label(l.item, l.refine, l.cards) + ' ×' + l.qty, body: '單價 ' + Z(l.unit) + ' × ' + l.qty + '\n支付 ' + Z(total), read: false, star: false, at: Date.now() / 1000, attach: { item: l.item, amount: l.qty, refine: l.refine, cards: l.cards, state: 'UNCLAIMED' } });
      return '購買成功，物品已寄到郵件';
    });
  });
}

/* ---------- Sell ---------- */
function sellBlock(inv) {
  const it = item(inv.item);
  if (it.restricted) return '無法交易';
  if (inv.equipped) return '裝備中';
  if (inv.bound) return '已綁定';
  return '';
}
function renderSell(p) {
  const open = S.myListings.filter((l) => l.state === 'ACTIVE').length;
  p.innerHTML = '<div class="section-title"><span>上架道具</span><span>寄售中 ' + open + ' / 10</span></div>' +
    '<div class="grid-pick card">' + S.inventory.map((v) => { const b = sellBlock(v); return '<button type="button" data-idx="' + v.idx + '" class="' + (b ? 'locked' : '') + '" title="' + esc(b) + '"><img src="' + icon(v.item) + '" alt=""><span>' + esc(item(v.item).zh) + '</span>' + (v.amount > 1 ? '<i>' + v.amount + '</i>' : '') + '</button>'; }).join('') + '</div>' +
    '<p class="hint">上架費每筆 5,000 Z，成交時收成交金額 3%。期限三天，到期未售出會寄回郵件。</p>' +
    '<div class="section-title"><span>我的寄售</span></div><div class="list">' +
    (S.myListings.length ? S.myListings.map((l) => '<div class="row static"><span class="ico"><img src="' + icon(l.item) + '" alt=""></span><span><span class="name">' + esc(label(l.item, l.refine, l.cards)) + (l.qty > 1 ? ' ×' + l.qty : '') + '</span>' + effHtml(l.item, l.cards) + '<span class="meta">' + (l.state === 'ACTIVE' ? '<span class="tag ok">寄售中</span> 剩 ' + left(l.left) : (LIVE ? '<span class="tag warn">' + esc(({ SOLD: '已售出', CANCELLED: '已下架', EXPIRED: '已到期', RESERVED: '處理中' })[l.state] || l.state) + '</span>' : '<span class="tag warn">已到期，已寄回郵件</span>')) + '</span></span><span class="price">' + Z(l.unit * l.qty) + (l.state === 'ACTIVE' ? '<br><button class="pill small" type="button" data-cancel="' + l.id + '">下架</button>' : '') + '</span></div>').join('') : '<p class="empty">尚未寄售任何道具</p>') + '</div>';
  p.querySelectorAll('.grid-pick button').forEach((b) => (b.onclick = () => {
    const v = S.inventory.find((x) => x.idx === Number(b.dataset.idx)); const why = sellBlock(v);
    if (why) return toast(item(v.item).zh + '：' + why + '，不能上架');
    if (open >= 10) return toast('寄售中已達 10 筆上限');
    listSheet(v);
  }));
  p.querySelectorAll('[data-cancel]').forEach((b) => (b.onclick = () => {
    const l = S.myListings.find((x) => x.id === Number(b.dataset.cancel));
    openSheet('下架', heroHtml(l.item, l.refine, l.cards, '下架後物品會寄回郵件，上架費不退還。') + '<div class="actions"><button class="pill danger" id="cancelGo" type="button">確認下架</button></div>', (root) => {
      root.querySelector('#cancelGo').onclick = (e) => submit(e.currentTarget, () => {
        if (LIVE) return LIVE.client.command('auction_cancel', { listingId: l.id, listingVersion: l.version });
        l.state = 'CANCELLED'; S.myListings = S.myListings.filter((x) => x !== l);
        S.mails.push({ id: Date.now(), kind: 'SYSTEM', from: '拍賣場', title: '寄售下架退回：' + label(l.item, l.refine, l.cards), body: '已依你的要求下架，物品已退回。上架費不退還。', read: false, star: false, at: Date.now() / 1000, attach: { item: l.item, amount: l.qty, refine: l.refine, state: 'UNCLAIMED' } });
        return '已下架，物品已寄回郵件';
      });
    });
  }));
}
function listSheet(v) {
  const max = item(v.item).stack ? v.amount : 1;
  openSheet('上架寄售', heroHtml(v.item, v.refine, v.cards, '背包持有 ' + v.amount) +
    '<label class="field"><span>數量</span>' + stepper('qty', max, max) + '</label>' +
    '<label class="field"><span>單價（Z）<em id="priceErr" class="err"></em></span><input id="unit" inputmode="numeric" placeholder="輸入單價"></label>' +
    '<div class="card kv" id="calc"></div><div class="actions"><button class="pill primary" id="listGo" type="button" disabled>上架</button></div>', (root) => {
    const calc = () => {
      const qty = intOf(root.querySelector('#qty'), 1, max) ?? 1, unit = intOf(root.querySelector('#unit'), 1, MAX_TOTAL);
      const total = unit ? unit * qty : 0, t = tax(total), ok = unit && total <= MAX_TOTAL && S.zeny >= FEE;
      root.querySelector('#priceErr').textContent = unit && total > MAX_TOTAL ? '總價上限 5 億' : S.zeny < FEE ? 'Zeny 不足以支付上架費' : '';
      root.querySelector('#calc').innerHTML = '<span>成交金額</span><b>' + Z(total) + '</b><span>成交稅 3%</span><b>−' + Z(t) + '</b><hr><span>售出後實收</span><b class="total">' + Z(total - t) + '</b><span>上架費（現在支付）</span><b>' + Z(FEE) + '</b>';
      root.querySelector('#listGo').disabled = !ok;
      return { qty, unit, total };
    };
    bindSteppers(root, calc); root.querySelector('#unit').oninput = calc; calc();
    root.querySelector('#listGo').onclick = (e) => submit(e.currentTarget, () => {
      const { qty, unit } = calc();
      if (LIVE) return LIVE.client.command('service_auction_list', { ...liveInventory(v), quantity: qty, unitPrice: unit, expectedFee: FEE });
      S.zeny -= FEE; v.amount -= qty; if (v.amount <= 0) S.inventory = S.inventory.filter((x) => x !== v);
      S.myListings.unshift({ id: Date.now(), item: v.item, qty, refine: v.refine, cards: v.cards, unit, left: 3 * 86400, state: 'ACTIVE' });
      return '已上架，期限三天';
    });
  });
}

/* ---------- Buy orders ---------- */
function orderCategory(k) { const it = item(k); if (it.restricted) return null; return it.kind === 'card' ? 'CARD' : it.kind === 'ore' ? 'REFINE_ORE' : it.kind === 'box' ? 'RANDOM_BOX' : (it.kind === 'weapon' || it.kind === 'armor') ? 'CLEAN_EQUIPMENT' : null; }
function fillable(o) { return S.inventory.filter((v) => v.item === o.item && !sellBlock(v) && (o.category !== 'CLEAN_EQUIPMENT' || (!v.refine && !v.cards.length))); }
const OWATCH_MAX = 10;
const owatching = (id) => (S.owatch || []).includes(id);
const orderGone = (id) => { const o = (LIVE && S.orderView === 'watch' ? Object.values(S.owatchSnap) : S.orders).find((x) => x.id === id); return !o || o.filled >= o.total || (LIVE && (o.state !== 'ACTIVE' || o.left <= 0)); };
function toggleOWatch(o) {
  if (LIVE) return liveWatch('orders', o.id, !owatching(o.id));
  S.owatch = S.owatch || []; S.owatchSnap = S.owatchSnap || {};
  if (owatching(o.id)) { S.owatch = S.owatch.filter((x) => x !== o.id); delete S.owatchSnap[o.id]; save(); return '已取消追蹤'; }
  if (S.owatch.length >= OWATCH_MAX) return '收購追蹤最多 ' + OWATCH_MAX + ' 筆，請先移除一筆';
  S.owatch.unshift(o.id); S.owatchSnap[o.id] = { item: o.item, category: o.category, unit: o.unit, total: o.total, filled: o.filled, buyer: o.buyer, left: 0 }; save(); return '已加入收購追蹤';
}
function renderOrders(p) {
  const view = S.orderView || 'market';
  if (view === 'market') readIfStale('orders');
  p.innerHTML = '<nav class="seg small" role="tablist" id="oview"><button role="tab" data-v="market" aria-selected="' + (view === 'market') + '">收購市場</button><button role="tab" data-v="watch" aria-selected="' + (view === 'watch') + '">追蹤 ' + (S.watchCounts?.orders ?? (S.owatch || []).length) + '/' + OWATCH_MAX + '</button><button role="tab" data-v="mine" aria-selected="' + (view === 'mine') + '">我的收購</button></nav>' +
    (view === 'mine' ? '<div class="actions"><button class="pill primary" id="newOrder" type="button">刊登收購</button></div><div class="list">' + (S.myOrders.length ? S.myOrders.map((o) => orderRow(o, 'mine')).join('') : '<p class="empty">尚未刊登收購</p>') + '</div>'
      : view === 'watch' ? orderWatchHtml()
      : orderToolbar() + '<p class="hint">' + refreshedText() + '・可直接把背包裡符合的道具賣給收購者，成交後 Zeny 會寄到郵件。</p><div class="list" id="olist"></div>');
  p.querySelectorAll('#oview button').forEach((b) => (b.onclick = () => { S.orderView = b.dataset.v; save(); renderOrders(p); }));
  p.querySelector('#newOrder')?.addEventListener('click', orderSheet);
  if (view === 'market') bindOrderToolbar(p);
  if (view === 'watch') {
    p.querySelector('#clearOGone')?.addEventListener('click', () => { const gone = (S.owatch || []).filter(orderGone); if (LIVE) return liveClearWatches('orders', gone); for (const id of gone) delete S.owatchSnap[id]; S.owatch = S.owatch.filter((id) => !gone.includes(id)); save(); renderOrders(p); });
  }
  bindOrderRows(p);
  p.querySelectorAll('[data-ocancel]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); cancelOrderSheet(S.myOrders.find((o) => o.id === Number(b.dataset.ocancel))); }));
}
function orderWatchHtml() {
  const ids = S.owatch || [], gone = ids.filter(orderGone);
  return '<div class="section-title"><span>收購追蹤 ' + ids.length + ' / ' + OWATCH_MAX + '</span>' + (gone.length ? '<button class="pill small" id="clearOGone" type="button">清除已結束（' + gone.length + '）</button>' : '') + '</div>' +
    '<div class="list">' + (ids.length ? ids.map((id) => orderGone(id) ? orderRow((LIVE && S.orderView === 'watch' ? Object.values(S.owatchSnap) : S.orders).find((o) => o.id === id) || { id, ...S.owatchSnap[id] }, 'gone') : orderRow((LIVE && S.orderView === 'watch' ? Object.values(S.owatchSnap) : S.orders).find((o) => o.id === id), 'watch')).join('') : '<p class="empty">在收購單旁點 ☆ 就能追蹤，打到貨再回來交貨。</p>') + '</div>';
}
function bindOrderRows(p) {
  p.querySelectorAll("[data-progress]").forEach((el) => { el.style.width = Math.max(0, Math.min(100, Number(el.dataset.progress))) + "%"; });
  p.querySelectorAll('[data-order]').forEach((r) => (r.onclick = () => fillSheet((LIVE && S.orderView === 'watch' ? Object.values(S.owatchSnap) : S.orders).find((o) => o.id === Number(r.dataset.order)))));
  p.querySelectorAll('[data-owatch]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); toast(toggleOWatch((LIVE && S.orderView === 'watch' ? Object.values(S.owatchSnap) : S.orders).find((o) => o.id === Number(b.dataset.owatch)))); renderOrders(p); }));
  p.querySelectorAll('[data-ounwatch]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); const id = Number(b.dataset.ounwatch); if (LIVE) return liveWatch('orders', id, false); S.owatch = S.owatch.filter((x) => x !== id); delete S.owatchSnap[id]; save(); renderOrders(p); }));
}
// Buy-order market filters: name, category, only orders I can fill, sort.
function orderRows() {
  if (LIVE) return S.orders;
  const f = S.ofilter || (S.ofilter = { q: '', cat: 'all', mine: false, sort: 'new' }), q = f.q.trim();
  const rows = S.orders.filter((o) => o.filled < o.total && (f.cat === 'all' || o.category === f.cat) && (!q || item(o.item).zh.includes(q)) && (!f.mine || fillable(o).length > 0));
  const by = { new: (a, b) => b.id - a.id, high: (a, b) => b.unit - a.unit, low: (a, b) => a.unit - b.unit, qty: (a, b) => (b.total - b.filled) - (a.total - a.filled), end: (a, b) => a.left - b.left }[f.sort];
  return rows.sort(by);
}
function orderToolbar() {
  const f = S.ofilter || (S.ofilter = { q: '', cat: 'all', mine: false, sort: 'new' });
  return '<div class="toolbar"><div class="search"><input id="oq" type="search" placeholder="搜尋收購道具" value="' + esc(f.q) + '"><select id="osort" aria-label="排序"><option value="new">最新刊登</option><option value="high">單價高</option><option value="low">單價低</option><option value="qty">剩餘數量多</option><option value="end">即將結束</option></select>' + refreshBtn() + '</div>' +
    '<div class="chips" id="ocats">' + [['all', '全部'], ...Object.entries(CATEGORY)].map(([k, v]) => '<button type="button" data-cat="' + k + '" aria-pressed="' + (f.cat === k) + '">' + v.replace('無強化無插卡', '') + '</button>').join('') + '</div>' +
    '<div class="chips sub"><button type="button" id="omine" aria-pressed="' + f.mine + '">我能交貨 <small>' + S.orders.filter((o) => o.filled < o.total && fillable(o).length).length + '</small></button></div></div>';
}
function bindOrderToolbar(p) {
  const f = S.ofilter;
  p.querySelector('#osort').value = f.sort;
  const draw = () => {
    const rows = orderRows();
    p.querySelector('#olist').innerHTML = rows.length ? rows.map((o) => orderRow(o, 'market')).join('') : '<p class="empty">' + (f.mine ? '背包裡沒有符合任何收購單的道具' : '找不到符合的收購') + '</p>';
    bindOrderRows(p);
  };
  p.querySelector('#oq').oninput = (e) => { f.q = e.target.value; if (LIVE) save(); draw(); };
  p.querySelector('#osort').onchange = (e) => { f.sort = e.target.value; save(); draw(); };
  p.querySelectorAll('#ocats button').forEach((b) => (b.onclick = () => { f.cat = b.dataset.cat; save(); renderOrders(p); }));
  bindRefresh(p, renderOrders);
  p.querySelector('#omine').onclick = () => { f.mine = !f.mine; save(); renderOrders(p); };
  draw();
}
function orderRow(o, mode) {
  const mine = mode === 'mine', gone = mode === 'gone';
  const pct = Math.round(o.filled / o.total * 100), can = !mine && !gone && fillable(o).length > 0;
  const open = mine ? '<div class="row static">' : gone ? '<div class="row disabled">' : '<div class="row' + (can ? '' : ' dim') + '" role="button" tabindex="0" data-order="' + o.id + '">';
  const star = mine ? '' : gone ? '<button class="star" type="button" data-ounwatch="' + o.id + '" aria-label="移除追蹤">✕</button>' : '<button class="star" type="button" data-owatch="' + o.id + '" aria-label="' + (owatching(o.id) ? '取消追蹤' : '加入追蹤') + '">' + (owatching(o.id) ? '★' : '☆') + '</button>';
  return open + '<span class="ico"><img src="' + icon(o.item) + '" alt=""></span><span><span class="name">' + esc(item(o.item).zh) + '<span class="tag">' + CATEGORY[o.category] + '</span>' + (gone ? '<span class="tag bad">已結束</span>' : '') + '</span>' + effHtml(o.item) + '<span class="meta">' + (mine ? '' : esc(o.buyer) + '・') + '已收 ' + o.filled + ' / ' + o.total + (gone ? '' : '・剩 ' + left(o.left)) + (can ? '・<b>你有可交貨的道具</b>' : '') + '</span><div class="progress"><i data-progress="' + pct + '"></i></div></span><span class="price">' + Z(o.unit) + '<small>單價</small>' + (mine && (!LIVE || o.state === 'ACTIVE') ? '<button class="pill small" type="button" data-ocancel="' + o.id + '">取消</button>' : '') + '</span>' + star + '</div>';
}
function fillSheet(o) {
  if (LIVE && o.own) return toast('不能成交自己的收購單');
  const have = LIVE ? fillable(o).slice(0, 1) : fillable(o), stock = have.reduce((s, v) => s + v.amount, 0), max = Math.min(stock, o.total - o.filled - (o.reserved || 0));
  if (!max) return toast('背包裡沒有符合條件的' + item(o.item).zh + (o.category === 'CLEAN_EQUIPMENT' ? '（需為 +0 且未插卡）' : ''));
  openSheet('賣給收購者', heroHtml(o.item, 0, [], '收購者 ' + o.buyer + '・' + CATEGORY[o.category]) +
    '<label class="field"><span>交貨數量（可交 ' + max + '）</span>' + stepper('fq', max, max) + '</label><div class="card kv" id="fcalc"></div><p class="hint">賣給收購者不收手續費，Zeny 會寄到郵件。</p><div class="actions"><button class="pill primary" id="fillGo" type="button">確認交貨</button></div>', (root) => {
    const calc = () => { const q = intOf(root.querySelector('#fq'), 1, max) ?? 1; root.querySelector('#fcalc').innerHTML = '<span>單價</span><b>' + Z(o.unit) + '</b><hr><span>可得</span><b class="total">' + Z(o.unit * q) + '</b>'; return q; };
    bindSteppers(root, calc); calc();
    root.querySelector('#fillGo').onclick = (e) => submit(e.currentTarget, () => {
      if (LIVE) return LIVE.client.command('service_auction_order_fill', { ...liveInventory(have[0]), orderId: o.id, expectedUnitPrice: o.unit, quantity: calc() });
      let q = calc(); const pay = o.unit * q; o.filled += q;
      for (const v of have) { const take = Math.min(v.amount, q); v.amount -= take; q -= take; if (!q) break; }
      S.inventory = S.inventory.filter((v) => v.amount > 0);
      S.mails.push({ id: Date.now(), kind: 'SYSTEM', from: '拍賣場', title: '收購成交：' + item(o.item).zh + ' ×' + (o.unit ? pay / o.unit : 0), body: '單價 ' + Z(o.unit) + '\n實收 ' + Z(pay), read: false, star: false, at: Date.now() / 1000, attach: { zeny: pay, state: 'UNCLAIMED' } });
      return '交貨完成，Zeny 已寄到郵件';
    });
  });
}
function orderSheet() {
  const choices = Object.keys(FX.items).filter(orderCategory);
  let pick = choices[0];
  openSheet('刊登收購', (LIVE ? '<input id="orderItemSearch" type="search" class="card-search" placeholder="搜尋要收購的道具">' : '') + '<div class="grid-pick card" id="opick">' + (LIVE ? choices.slice(0, 60) : choices).map((k) => '<button type="button" data-k="' + k + '" aria-pressed="' + (k === pick) + '"><img src="' + icon(k) + '" alt=""><span>' + esc(item(k).zh) + '</span></button>').join('') + '</div>' +
    '<p class="hint" id="ocat"></p><label class="field"><span>數量</span>' + stepper('oq', 1, 30000) + '</label>' +
    '<label class="field"><span>單價（Z）<em id="oerr" class="err"></em></span><input id="ou" inputmode="numeric" placeholder="輸入單價"></label><div class="card kv" id="ocalc"></div>' +
    '<p class="hint">刊登時先支付全部金額，期限三天；到期或取消時，未成交的金額與對應的 3% 會退回郵件，刊登費不退還。</p><div class="actions"><button class="pill primary" id="orderGo" type="button" disabled>刊登</button></div>', (root) => {
    const calc = () => {
      const q = intOf(root.querySelector('#oq'), 1, 30000) ?? 1, u = intOf(root.querySelector('#ou'), 1, MAX_TOTAL);
      const total = u ? u * q : 0, t = tax(total), debit = FEE + total + t, ok = u && total <= MAX_TOTAL && S.zeny >= debit;
      root.querySelector('#ocat').textContent = '收購類別：' + CATEGORY[orderCategory(pick)] + (orderCategory(pick) === 'CLEAN_EQUIPMENT' ? '（只收 +0、未插卡的裝備）' : '') + (selfEffect(pick) ? '・' + selfEffect(pick) : '');
      root.querySelector('#oerr').textContent = u && total > MAX_TOTAL ? '總價上限 5 億' : u && S.zeny < debit ? 'Zeny 不足' : '';
      root.querySelector('#ocalc').innerHTML = '<span>收購金額</span><b>' + Z(total) + '</b><span>成交稅 3%</span><b>' + Z(t) + '</b><span>刊登費</span><b>' + Z(FEE) + '</b><hr><span>現在支付</span><b class="total">' + Z(debit) + '</b>';
      root.querySelector('#orderGo').disabled = !ok; return { q, u, debit };
    };
    root.querySelectorAll('#opick button').forEach((b) => (b.onclick = () => { pick = b.dataset.k; root.querySelectorAll('#opick button').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); calc(); }));
    if (LIVE) root.querySelector('#orderItemSearch').oninput = (e) => {
      const q = e.target.value.trim(); const visible = choices.filter((k) => !q || item(k).zh.includes(q) || k === q).slice(0, 60);
      const grid = root.querySelector('#opick'); grid.replaceChildren();
      for (const k of visible) { const b = document.createElement('button'); b.type = 'button'; b.textContent = item(k).zh; b.setAttribute('aria-pressed', String(k === pick)); b.onclick = () => { pick = k; grid.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); calc(); }; grid.append(b); }
    };
    bindSteppers(root, calc); root.querySelector('#ou').oninput = calc; calc();
    root.querySelector('#orderGo').onclick = (e) => submit(e.currentTarget, () => {
      const { q, u, debit } = calc(); if (LIVE) return LIVE.client.command('service_auction_order_create', { itemId: Number(pick), quantity: q, unitPrice: u, expectedDebit: debit }); S.zeny -= debit;
      S.myOrders.unshift({ id: Date.now(), item: pick, category: orderCategory(pick), unit: u, total: q, filled: 0, left: 3 * 86400, state: 'ACTIVE' });
      return '已刊登收購，期限三天';
    });
  });
}
function cancelOrderSheet(o) {
  const rest = (o.total - o.filled) * o.unit, refund = LIVE ? o.depositRemaining : rest + tax(rest);
  openSheet('取消收購', heroHtml(o.item, 0, [], '已收 ' + o.filled + ' / ' + o.total) + '<div class="card kv"><span>退回金額（含對應 3%）</span><b class="total">' + Z(refund) + '</b></div><p class="hint">退回的 Zeny 會寄到郵件，刊登費不退還。</p><div class="actions"><button class="pill danger" id="ocGo" type="button">確認取消</button></div>', (root) => {
    root.querySelector('#ocGo').onclick = (e) => submit(e.currentTarget, () => {
      if (LIVE) return LIVE.client.command('auction_order_cancel', { orderId: o.id });
      S.myOrders = S.myOrders.filter((x) => x !== o);
      S.mails.push({ id: Date.now(), kind: 'SYSTEM', from: '拍賣場', title: '收購取消退款：' + item(o.item).zh, body: '未成交金額與對應稅額已退回。', read: false, star: false, at: Date.now() / 1000, attach: { zeny: refund, state: 'UNCLAIMED' } });
      return '已取消，退款已寄到郵件';
    });
  });
}

/* ---------- Claim admission (mirror of Native g8l_auction::claim_admission; Native decides in production) ---------- */
const MAX_STACK = 30000, MAX_ZENY = 2147483647;
const bagUsed = () => S.bag.otherSlots + S.inventory.length;
const stackOf = (k) => item(k).stack ? S.inventory.find((v) => v.item === k && !v.refine && !(v.cards && v.cards.length)) : null;
function claimAdmission(atts) {
  if (LIVE) return LIVE.claimAdmission(atts);
  const stacks = new Map(); let slots = 0, weight = 0, zeny = 0;
  for (const a of atts) {
    if (a.zeny) { zeny += a.zeny; continue; }
    const it = item(a.item); weight += (it.weight || 0) * a.amount;
    if (!it.stack) { slots += a.amount; continue; }
    if (!stacks.has(a.item)) { const ex = stackOf(a.item); stacks.set(a.item, (ex ? ex.amount : 0)); if (!ex) slots += 1; }
    stacks.set(a.item, stacks.get(a.item) + a.amount);
  }
  const free = S.bag.maxSlots - bagUsed(), room = S.bag.maxWeight - S.bag.weight;
  let reason = null;
  if ([...stacks.values()].some((n) => n > MAX_STACK)) reason = '同一種道具超過 30,000 個上限';
  else if (slots > free) reason = '背包空格不足：需要 ' + slots + ' 格，剩 ' + free + ' 格';
  else if (weight > room) reason = '負重不足：需要 ' + fmt(weight / 10) + '，剩 ' + fmt(room / 10);
  else if (zeny > MAX_ZENY - S.zeny) reason = '領取後 Zeny 會超過上限';
  return { ok: !reason, reason, slots, weight, zeny };
}
function applyClaim(a) {
  if (a.zeny) S.zeny += a.zeny;
  else {
    const ex = stackOf(a.item);
    if (ex) ex.amount += a.amount; else S.inventory.push({ idx: Date.now() + Math.random(), item: a.item, amount: a.amount, refine: a.refine ?? 0, cards: a.cards ?? [] });
    S.bag.weight += (item(a.item).weight || 0) * a.amount;
  }
  a.state = 'CLAIMED';
}
const pendingAtts = () => LIVE ? S.mails.flatMap((m) => m.attachments).filter((a) => a.state !== 'CLAIMED') : S.mails.filter((m) => m.attach && m.attach.state !== 'CLAIMED').map((m) => m.attach);
const bagLine = () => '背包 ' + bagUsed() + ' / ' + S.bag.maxSlots + '・負重 ' + fmt(S.bag.weight / 10) + ' / ' + fmt(S.bag.maxWeight / 10);

/* ---------- Mail ---------- */
const unread = () => LIVE ? LIVE.client.raw.mailSummary[0].unread : S.mails.filter((m) => !m.read).length;
// One mailbox, two entries: the main menu and the auction window share the same data and badge.
function mailBadge() {
  const n = LIVE ? LIVE.client.raw.mailSummary[0].count : S.mails.length, u = unread();
  for (const b of [$('#mailBadge'), $('#homeMailBadge')]) { b.hidden = u === 0 && n < MAIL_CAP; b.className = 'badge' + (n >= MAIL_CAP ? ' alert' : ''); b.textContent = n >= MAIL_CAP ? '!' : ''; }
  if (LIVE && parent !== window) parent.postMessage({ type: 'auction:mail-summary', count: n, unread: u }, location.origin);
}
function renderMail(p) {
  readIfStale('mail');
  const n = LIVE ? LIVE.client.raw.mailSummary[0].count : S.mails.length, list = S.mails.slice().sort((a, b) => b.at - a.at);
  p.innerHTML = (n >= MAIL_CAP ? '<div class="banner alert">信箱已滿（' + n + ' / 100）。新郵件仍會寄達，最舊的未加星號信件會被自動刪除；有附件未領的信不會刪除。</div>' : n >= MAIL_WARN ? '<div class="banner">信箱 ' + n + ' / 100。超過 100 封後，最舊的未加星號信件會被自動刪除。</div>' : '') +
    (() => { const atts = pendingAtts(), adm = claimAdmission(atts); return '<div class="card claim-all"><span class="hint">' + bagLine() + '</span><button class="pill primary" id="claimAll" type="button"' + (atts.length && adm.ok ? '' : ' disabled') + '>全部領取' + (atts.length ? '（' + atts.length + '）' : '') + '</button>' + (atts.length && !adm.ok ? '<p class="err">' + esc(adm.reason) + '，請先整理背包，或逐封領取。</p>' : '') + '</div>'; })() +
    '<div class="actions"><button class="pill" id="compose" type="button">寫信</button>' + (FX.guildLeader ? '<button class="pill" id="guildMail" type="button">公會群發</button>' : '') + '</div>' +
    '<div class="section-title"><span>收件匣</span><span>' + n + ' / 100</span></div><div class="list">' +
    list.map((m) => '<div class="row mail-row' + (m.read ? '' : ' unread') + '" data-mail="' + m.id + '" role="button" tabindex="0"><span class="ico">' + (m.attach?.item ? '<img src="' + icon(m.attach.item) + '" alt="">' : m.attach ? '<b>Z</b>' : '✉') + '</span><span><span class="name">' + esc(m.title) + '</span><span class="meta">' + esc(m.from) + (m.attach ? (m.attach.state === 'CLAIMED' ? ' <span class="tag">已領取</span>' : ' <span class="tag warn">附件未領</span>') : '') + '</span></span><button class="star" type="button" data-star="' + m.id + '" aria-label="' + (m.star ? '取消星號' : '加星號') + '">' + (m.star ? '★' : '☆') + '</button></div>').join('') + '</div>';
  p.querySelectorAll('[data-star]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); const m = S.mails.find((x) => x.id === Number(b.dataset.star)); if (LIVE) return liveWork(b, () => LIVE.client.write('mail/meta', { id: m.id, action: 'star', value: !m.star })); m.star = !m.star; save(); renderMail(p); }));
  p.querySelectorAll('[data-mail]').forEach((r) => (r.onclick = () => readMail(S.mails.find((x) => x.id === Number(r.dataset.mail)))));
  p.querySelector('#compose').onclick = () => composeSheet(false);
  p.querySelector('#claimAll')?.addEventListener('click', (e) => submit(e.currentTarget, () => { const atts = pendingAtts(); if (LIVE) { if (atts.length !== LIVE.client.raw.mailSummary[0].unclaimed) throw new Error('MAIL_ALL_NOT_LOADED'); return liveClaim(atts); } if (!claimAdmission(atts).ok) return '背包空間不足，未領取'; atts.forEach(applyClaim); return '已領取 ' + atts.length + ' 件附件'; }));
  p.querySelector('#guildMail')?.addEventListener('click', () => composeSheet(true));
}
function readMail(m) {
  if (LIVE) {
    const scope = LIVE.scope();
    LIVE.client.write('mail/meta', {id: m.id, action: 'read', value: true})
      .catch(error => { if (!scope.signal.aborted && LIVE.isCurrent?.() !== false) toast(LIVE.message(error.message)); }).finally(() => scope.abort());
  } else { m.read = true; save(); mailBadge(); }
  const a = m.attach;
  const att = a ? (a.zeny ? '<div class="card kv"><span>附件</span><b>' + Z(a.zeny) + '</b></div>' : '<div class="card kv"><span>附件</span><b>' + esc(label(a.item, a.refine, a.cards)) + ' ×' + a.amount + '</b></div>') : '';
  openSheet(m.title, '<div class="card"><p class="mail-body"><b>' + esc(m.from) + '</b>\n' + esc(m.body) + '</p></div>' + att +
    (!a || a.state === 'CLAIMED' ? '<div class="actions"><button class="pill danger" id="delMail" type="button">刪除這封信</button></div>' : '') +
    (a && a.state !== 'CLAIMED' ? (() => { const adm = claimAdmission([a]); return '<p class="hint">' + bagLine() + '</p>' + (adm.ok ? '' : '<p class="err">' + esc(adm.reason) + '</p>') + '<div class="actions"><button class="pill primary" id="claim" type="button"' + (adm.ok ? '' : ' disabled') + '>領取附件</button></div>'; })() : a ? '<p class="hint">附件已領取</p>' : ''), (root) => {
    root.querySelector('#delMail')?.addEventListener('click', (e) => submit(e.currentTarget, () => { if (LIVE) return LIVE.client.write('mail/meta', { id: m.id, action: 'delete' }); if (m.attach && m.attach.state !== 'CLAIMED') return '附件未領取，不能刪除'; S.mails = S.mails.filter((x) => x !== m); return '已刪除'; }));
    root.querySelector('#claim')?.addEventListener('click', (e) => submit(e.currentTarget, () => {
      if (LIVE) return liveClaim([a]);
      const adm = claimAdmission([a]); if (!adm.ok) return adm.reason;
      applyClaim(a); return '已領取附件';
    }));
  });
  render();
}
function composeSheet(guild) {
  if (LIVE && !LIVE.client.raw.capabilities.textMail) return toast('V1 僅開放系統信，玩家文字信暫不開放');
  const pending = LIVE?.client.pendingText;
  if (pending) guild = pending.guild;
  openSheet(guild ? '公會群發' : '寫信', (guild ? '<p class="hint">寄給全體公會成員，每天 3 次。</p>' : '<label class="field"><span>收件角色</span><input id="to" placeholder="角色名稱"></label>') +
    '<label class="field"><span>標題 <em id="tb"></em></span><input id="title" maxlength="40"></label><label class="field"><span>內容 <em id="bb"></em></span><textarea id="body"></textarea></label><p class="hint">信件只能寄文字；交易請使用拍賣場。</p><div class="actions"><button class="pill primary" id="send" type="button" disabled>寄出</button></div>', (root) => {
    const check = () => {
      const t = root.querySelector('#title').value, b = root.querySelector('#body').value, tb = bytes(t), bb = bytes(b);
      root.querySelector('#tb').textContent = tb + ' / 40'; root.querySelector('#bb').textContent = bb + ' / 500';
      root.querySelector('#tb').className = tb > 40 ? 'err' : ''; root.querySelector('#bb').className = bb > 500 ? 'err' : '';
      root.querySelector('#send').disabled = !(t && tb <= 40 && bb <= 500 && (guild || root.querySelector('#to').value.trim()));
    };
    root.querySelectorAll('input,textarea').forEach((i) => (i.oninput = check)); check();
    if (pending) {
      for (const field of ['to', 'title', 'body']) { const input = root.querySelector('#' + field); if (input) { input.value = pending[field] || ''; input.readOnly = true; } }
      const hint = document.createElement('p'); hint.className = 'hint'; hint.textContent = '上次寄信結果待確認。按下寄出會確認同一封信。'; root.prepend(hint); check();
    }
    root.querySelector('#send').onclick = (e) => submit(e.currentTarget, () => LIVE ? LIVE.client.sendText({ guild, ...(guild ? {} : { to: root.querySelector('#to').value }), title: root.querySelector('#title').value, body: root.querySelector('#body').value }) : guild ? '已寄給公會成員' : '已寄出');
  });
}

/* ---------- Render ---------- */
function render() {
  $('#zenyText').textContent = Z(S.zeny);
  document.querySelectorAll('#tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === S.tab)));
  mailBadge();
  const p = $('#panel');
  ({ market: renderMarket, sell: renderSell, orders: renderOrders, mail: renderMail })[S.tab](p);
  if (!$('#homeMail').hidden) renderMail($('#homeMail'));
  if (LIVE) {
    const note = document.querySelector('.preview-note'); note.textContent = LIVE.client.pending ? '有待確認的指令，重新整理只查詢原指令結果。' : LIVE.client.raw.map !== 'g8l_hub' ? '郵件可查閱；交易與附件領取需位於世界樹，傳送入口尚未接妥。' : !LIVE.client.raw.consistent ? '角色資料尚未同步，暫停交易。' : '交易以伺服器收據為準';
    const bar = document.createElement('div'); bar.className = 'actions';
    for (const [text, delta] of [['上一頁', -100], ['重新整理', 0], ['下一頁', 100]]) { const b = document.createElement('button'); b.className = 'pill small'; b.textContent = text; b.disabled = delta < 0 && !S.liveOffset; b.onclick = () => liveWork(b, async () => { S.liveOffset = Math.max(0, (S.liveOffset || 0) + delta); await LIVE.client.refresh(liveFilter()); return LIVE.client.reconcile(); }); bar.append(b); }
    p.append(bar);
    const all = p.querySelector('#claimAll'); if (all && pendingAtts().length !== LIVE.client.raw.mailSummary[0].unclaimed) { all.disabled = true; all.title = '附件未全部載入，請逐封領取'; }
  }
}
document.querySelectorAll('#tabs button').forEach((b) => (b.onclick = () => { liveView += 1; S.tab = b.dataset.tab; save(); render(); $('#panel').scrollTop = 0; }));
if (['market','sell','orders','mail'].includes(params.get('tab'))) S.tab = params.get('tab');
applyVolume(); render(); loadFilm();
})();
