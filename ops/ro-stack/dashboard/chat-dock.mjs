// G8L-211 P1-E chat dock: the chat window is site chrome on every page. Collapsed it is a small icon at the
// left edge (a red dot when a whisper is unread, never message text); open it is the bottom sheet / panel.
// The state is remembered. Unread counting stays in chat-unread.js (window.GhostIslandChatUnread).
const KEY = 'ghost-island.chat-dock.v1';
// While typing the messages keep at least about two lines (LINE / IG keep the latest lines visible above the field).
const FEED_MIN_TYPING = 112;
const WHISPER = 'private';

// First visit: collapsed, so the chat never covers the page the player came for.
function readOpen(storage) {
  try { return JSON.parse(storage?.getItem(KEY) ?? 'null')?.open === true; } catch { return false; }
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
  let open = false, restTop = null, pinned = true;
  const typing = () => doc.body.classList.contains('chat-typing');
  const reserveSpace = () => {
    game.style.setProperty('--chat-dock-height', `${open ? dock.getBoundingClientRect().height : 0}px`);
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
  minimize.addEventListener('click', () => { setOpen(false); toggle.focus(); });
  unread()?.onChange(render);

  // The sheet sits above the on-screen keyboard: lift it by what the visual viewport lost (iOS and Android
  // overlay the keyboard on the layout viewport, so a bottom-fixed sheet would end up behind it).
  const view = win.visualViewport;
  const topBar = doc.getElementById('topBar');
  const followKeyboard = () => {
    const height = view?.height ?? win.innerHeight;
    const offset = view?.offsetTop ?? 0;
    const lost = Math.max(0, win.innerHeight - height - offset);
    dock.style.setProperty('--chat-dock-kb', `${lost}px`);
    dock.style.setProperty('--chat-dock-view-height', `${height}px`);
    dock.style.setProperty('--chat-dock-top', `${Math.max(0, (topBar?.getBoundingClientRect().bottom ?? 0) - offset)}px`);
    // Keyboard up (LINE / IG): the sheet keeps its top edge and the feed gives up height, so the game above stays in
    // view; only when that would leave less than FEED_MIN_TYPING of messages does the sheet grow upwards (CSS still
    // stops it at the top bar). Never a full-window input.
    if (restTop !== null) {
      const fixedRows = dock.offsetHeight - feed.offsetHeight;
      dock.style.setProperty('--chat-dock-typing-max', `${Math.max(height + offset - restTop, fixedRows + FEED_MIN_TYPING)}px`);
    }
  };
  // roBrowserLegacy ChatBox.js:1446-1455 bottom rule: a reader at the bottom stays there when the feed shrinks
  // (keyboard) or grows; one who scrolled up keeps the place.
  feed.addEventListener('scroll', () => { pinned = feed.scrollTop + feed.clientHeight >= feed.scrollHeight - 5; }, { passive: true });
  if (win.ResizeObserver) new win.ResizeObserver(() => { if (pinned) feed.scrollTop = feed.scrollHeight; }).observe(feed);
  if (view) for (const type of ['resize', 'scroll']) view.addEventListener(type, followKeyboard);
  win.addEventListener('resize', followKeyboard);
  if (topBar && win.ResizeObserver) new win.ResizeObserver(followKeyboard).observe(topBar);
  followKeyboard();

  setOpen(readOpen(storage), { remember: false });
  return { setOpen, isOpen: () => open };
}

mountChatDock();
