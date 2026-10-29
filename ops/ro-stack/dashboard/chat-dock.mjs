// G8L-211 P1-E chat dock: the chat window is site chrome on every page. Collapsed it is a small icon at the
// left edge (a red dot when a whisper is unread, never message text); open it is the bottom sheet / panel.
// The state is remembered. Unread counting stays in chat-unread.js (window.GhostIslandChatUnread).
const KEY = 'ghost-island.chat-dock.v1';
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
  if (!dock || !toggle || !minimize || !dot || !tabs || !feed) return null;
  const unread = () => win.GhostIslandChatUnread;
  let open = false;

  const render = () => {
    dock.dataset.dock = open ? 'open' : 'closed';
    toggle.hidden = open;
    toggle.setAttribute('aria-expanded', String(open));
    dot.hidden = open || !(unread()?.count(WHISPER) > 0);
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
  const followKeyboard = () => {
    const lost = Math.max(0, win.innerHeight - view.height - view.offsetTop);
    dock.style.setProperty('--chat-dock-kb', `${lost}px`);
  };
  if (view) for (const type of ['resize', 'scroll']) view.addEventListener(type, followKeyboard);

  setOpen(readOpen(storage), { remember: false });
  return { setOpen, isOpen: () => open };
}

mountChatDock();
