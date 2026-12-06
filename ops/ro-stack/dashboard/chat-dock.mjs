// G8L-211 P1-E chat dock: the chat window is site chrome on every page. Collapsed it is a small icon at the
// left edge (a red dot when a whisper is unread, never message text); open it is the bottom sheet / panel.
// The state is remembered. Unread counting stays in chat-unread.js (window.GhostIslandChatUnread).
const KEY = 'ghost-island.chat-dock.v1';
// While typing the messages keep at least about two lines (LINE / IG keep the latest lines visible above the field).
const FEED_MIN_TYPING = 112;
const WHISPER = 'private';
// The card floats this far above the bar / keyboard (chat-dock.css `+ 6px`, mock chat-glass.html).
const DOCK_GAP = 6;

// First visit: collapsed, so the chat never covers the page the player came for.
function readOpen(storage) {
  try { return JSON.parse(storage?.getItem(KEY) ?? 'null')?.open === true; } catch { return false; }
}

const SOON = { chatRoomOpen: '聊天室下一期開放' };

// Dock chrome from mock/chat-glass.html (G8L-211 chat p1 R2): swipe hints on the tab row, the byte count in the field,
// the voice play key, and the chat room placeholder that tells the player it comes later.
function mountDockChrome({ doc, win, dock, feed }) {
  const status = doc.getElementById('chatStatus');
  // The mock has no standing status row: the confirmations, the channel hints (chat-channels.js chatChannelHint) and the first-load note
  // repeat what the field's placeholder and the mic label already say, so only real feedback (sending, results,
  // refusals) shows as the small plate.
  if (status && win.MutationObserver) {
    // A confirmed send is shown by its own bubble (LINE shows no extra line either).
    const quiet = new Set([status.textContent.trim(), '遊戲伺服器已確認送出。', '遊戲伺服器已確認送出語音。']);
    if (typeof win.chatChannelHint === 'function')
      for (const channel of ['public', 'private', 'party', 'guild', 'global', 'other']) quiet.add(win.chatChannelHint(channel));
    const sync = () => status.classList.toggle('chat-status-quiet', quiet.has(status.textContent.trim()));
    new win.MutationObserver(sync).observe(status, { childList: true, characterData: true, subtree: true });
    sync();
  }
  for (const [id, text] of Object.entries(SOON))
    doc.getElementById(id)?.addEventListener('click', () => { if (status) status.textContent = text; });

  // A rail's › scrolls its row one view to the right and goes away at the end (LINE / IG sticker rows).
  for (const rail of dock.querySelectorAll('.chat-rail')) {
    const row = rail.firstElementChild, more = rail.querySelector('.chat-rail-more');
    if (!row || !more) continue;
    const sync = () => { more.hidden = row.scrollLeft + row.clientWidth >= row.scrollWidth - 2; };
    more.addEventListener('click', () => row.scrollBy({ left: row.clientWidth * 0.7, behavior: 'smooth' }));
    row.addEventListener('scroll', sync, { passive: true });
    if (win.ResizeObserver) new win.ResizeObserver(sync).observe(row);
    sync();
  }

  // Native takes 80 UTF-8 bytes (public-chat-contract.mjs); the count shows while there is text (CSS hides it when empty).
  const input = doc.getElementById('chatInput'), count = doc.getElementById('chatByteCount');
  if (input && count) input.addEventListener('input', () => {
    count.hidden = false;
    count.textContent = `${new TextEncoder().encode(input.value.trim()).length}/80`;
  });

  // Voice lines (app.js socialNode, voice-message-ui.mjs) carry a native <audio>; the dock draws a play key + wave
  // over it and keeps the element as the player.
  const enhance = (row) => {
    const audio = row.querySelector?.('audio');
    if (!audio || audio.previousElementSibling?.classList.contains('chat-voice-play')) return;
    const play = doc.createElement('button'), wave = doc.createElement('i');
    play.type = 'button';
    play.className = 'chat-voice-play';
    play.setAttribute('aria-label', audio.getAttribute('aria-label') || '播放語音');
    wave.className = 'chat-voice-wave';
    wave.setAttribute('aria-hidden', 'true');
    const sync = () => play.classList.toggle('playing', !audio.paused && !audio.ended);
    for (const type of ['play', 'pause', 'ended']) audio.addEventListener(type, sync);
    audio.before(play, wave);
  };
  feed.addEventListener('click', (event) => {
    const audio = event.target.closest('.chat-voice-play')?.parentElement?.querySelector('audio');
    if (!audio) return;
    if (audio.paused) void audio.play()?.catch?.(() => {}); else audio.pause();
  });
  for (const row of feed.querySelectorAll('.chat-line.voice')) enhance(row);
  if (win.MutationObserver) new win.MutationObserver((records) => {
    for (const record of records) for (const node of record.addedNodes) if (node.classList?.contains('voice')) enhance(node);
  }).observe(feed, { childList: true });
}

export function mountChatDock({ doc = document, win = window, storage = win.localStorage } = {}) {
  const dock = doc.getElementById('chatDock');
  const toggle = doc.getElementById('chatDockToggle');
  const minimize = doc.getElementById('chatDockMinimize');
  const dot = doc.getElementById('chatDockDot');
  const tabs = doc.getElementById('chatChannels');
  const feed = doc.getElementById('chatFeed');
  // The page reserve lives on #game (chat-dock.css); look it up by id, not dock.parentElement.
  const game = doc.getElementById('game');
  if (!dock || !toggle || !minimize || !dot || !tabs || !feed || !game) return null;
  // Opt out of legacy .window chrome; all frosting is the existing shared .glass-pane.
  dock.classList.add('glass-pane', 'ro-ui-primitive');
  minimize.classList.add('glass-pane');
  minimize.textContent = '▾';
  const unread = () => win.GhostIslandChatUnread;
  // The old view filter and display settings live behind the title (one header row, chat-glass.html).
  const menu = doc.getElementById('chatMenu'), menuToggle = doc.getElementById('chatMenuToggle');
  const setMenu = (next) => {
    if (!menu || !menuToggle) return;
    menu.classList.toggle('hidden', !next);
    menuToggle.setAttribute('aria-expanded', String(next));
  };
  menuToggle?.addEventListener('click', () => setMenu(menu.classList.contains('hidden')));
  dock.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !menu || menu.classList.contains('hidden')) return;
    setMenu(false);
    menuToggle.focus();
  });
  let open = false, restTop = null, pinned = true;
  const typing = () => doc.body.classList.contains('chat-typing');
  const reserveSpace = () => {
    game.style.setProperty('--chat-dock-height', `${open ? dock.getBoundingClientRect().height + DOCK_GAP : 0}px`);
    // Where the open sheet rests (above the bar); the keyboard then only shortens the messages below this edge.
    if (open && !typing()) restTop = dock.getBoundingClientRect().top;
  };
  if (win.ResizeObserver) new win.ResizeObserver(reserveSpace).observe(dock);

  const render = () => {
    dock.dataset.dock = open ? 'open' : 'closed';
    toggle.hidden = open;
    toggle.setAttribute('aria-expanded', String(open));
    dot.hidden = open || !(unread()?.count(WHISPER) > 0);
    reserveSpace();
  };
  // Opening lands on the whisper tab when one is waiting; the tab click is app.js's own channel switch.
  const jumpToWhisper = () => {
    const tab = tabs.querySelector(`[data-chat-channel="${WHISPER}"]`);
    if (tab && !tab.hidden && unread()?.count(WHISPER) > 0) tab.click();
  };
  const setOpen = (next, { remember = true } = {}) => {
    open = next;
    if (remember) try { storage?.setItem(KEY, JSON.stringify({ open })); } catch { /* storage unavailable */ }
    render();
    if (!open) return;
    jumpToWhisper();
    feed.scrollTop = feed.scrollHeight;
  };

  toggle.addEventListener('click', () => setOpen(true));
  minimize.addEventListener('click', () => { setMenu(false); setOpen(false); toggle.focus(); });
  unread()?.onChange(render);
  mountDockChrome({ doc, win, dock, feed });

  // The sheet sits above the on-screen keyboard: lift it by what the visual viewport lost (iOS and Android
  // overlay the keyboard on the layout viewport, so a bottom-fixed sheet would end up behind it).
  const view = win.visualViewport;
  const topBar = doc.getElementById('topBar');
  const followKeyboard = () => {
    const height = view?.height ?? win.innerHeight;
    const offset = view?.offsetTop ?? 0;
    const lost = Math.max(0, win.innerHeight - height - offset);
    dock.style.setProperty('--chat-dock-kb', `${lost}px`);
    dock.dataset.kb = lost > 120 ? 'up' : 'off'; // R4d: any width (a phone held sideways too) sits on the keyboard (chat-dock.css)
    // The emote pad (chat-emotes.mjs) takes the keyboard's place at the keyboard's own height (LINE), so switching
    // between them does not move the sheet; until a keyboard has been seen the CSS default holds.
    if (lost > 120) doc.documentElement.style.setProperty('--chat-pad-h', `${Math.round(lost)}px`);
    dock.style.setProperty('--chat-dock-view-height', `${height}px`);
    dock.style.setProperty('--chat-dock-top', `${Math.max(0, (topBar?.getBoundingClientRect().bottom ?? 0) - offset)}px`);
    // Keyboard up (LINE / IG): the sheet keeps its top edge and the feed gives up height, so the game above stays in
    // view; only when that would leave less than FEED_MIN_TYPING of messages does the sheet grow upwards (CSS still
    // stops it at the top bar). Never a full-window input.
    if (restTop !== null) {
      const fixedRows = dock.offsetHeight - feed.offsetHeight;
      dock.style.setProperty('--chat-dock-typing-max', `${Math.max(height + offset - DOCK_GAP - restTop, fixedRows + FEED_MIN_TYPING)}px`);
    }
  };
  // roBrowserLegacy ChatBox.js:1446-1455 bottom rule: a reader at the bottom stays there when the feed shrinks
  // (keyboard) or grows; one who scrolled up keeps the place.
  // A scroll the browser makes while the feed changes size (the emote row folding, then the keyboard) is not the
  // reader's: it is skipped until the ResizeObserver below has seen the new height and re-pinned the bottom.
  let feedHeight = feed.clientHeight;
  feed.addEventListener('scroll', () => {
    if (win.ResizeObserver && feed.clientHeight !== feedHeight) return;
    pinned = feed.scrollTop + feed.clientHeight >= feed.scrollHeight - 5;
  }, { passive: true });
  if (win.ResizeObserver) new win.ResizeObserver(() => { feedHeight = feed.clientHeight; if (pinned) feed.scrollTop = feed.scrollHeight; }).observe(feed);
  if (view) for (const type of ['resize', 'scroll']) view.addEventListener(type, followKeyboard);
  win.addEventListener('resize', followKeyboard);
  if (topBar && win.ResizeObserver) new win.ResizeObserver(followKeyboard).observe(topBar);
  followKeyboard();

  setOpen(readOpen(storage), { remember: false });
  return { setOpen, isOpen: () => open };
}

mountChatDock();
