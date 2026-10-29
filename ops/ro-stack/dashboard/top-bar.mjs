// G8L-211 P1-A: top bar (the RO BasicInfo "mini" row: name, HP/SP, Lv+EXP / JLv+JEXP, Zeny). It only shows what the Native push
// already put into setCharacterHeader / writeAfkStatus: no fetch, no timer, no state of its own beyond the last zeny.
const STATUS_LABELS = Object.freeze(['掛機中', '補給中', '待機中']); // the only words a player sees (LESSONS E)
const finite = value => typeof value === 'number' && Number.isFinite(value);

// 1234 -> 1.2K, 1234567 -> 1.2M; truncated (never rounded up into the next unit), ".0" dropped.
export function formatZeny(value) {
  if (!finite(value)) return '—';
  const n = Math.max(0, Math.trunc(value));
  for (const [unit, size] of [['B', 1e9], ['M', 1e6], ['K', 1e3]])
    if (n >= size) return `${String(Math.floor((n / size) * 10) / 10)}${unit}`;
  return String(n);
}
// Integer percent for HP/SP (a 99.9% bar never reads 100%).
export function wholePercent(current, max) {
  return finite(current) && finite(max) && max > 0 ? `${Math.min(100, Math.max(0, Math.floor((current / max) * 100)))}%` : '—';
}
// One decimal for EXP; MAX when the level is capped, a dash while the requirement is unknown.
export function expPercent(current, max, maxed = false) {
  if (maxed) return 'MAX';
  return finite(current) && finite(max) && max > 0 ? `${(Math.floor(Math.min(100, Math.max(0, (current / max) * 100)) * 10) / 10).toFixed(1)}%` : '—';
}
// Same rule as the 郵件 tab badge in app.js (renderAuctionMailBadge).
export function mailDot({count, unread} = {}) {
  if (![count, unread].every(n => Number.isSafeInteger(n) && n >= 0)) return null;
  return count >= 100 ? '!' : unread > 0 ? '●' : '';
}

export function createTopBar(doc) {
  const $ = id => doc.getElementById(id);
  const bar = $('topBar');
  if (!bar) return null;
  const set = (id, value) => { const el = $(id); if (el && el.textContent !== value) el.textContent = value; };
  let zeny = null, zenyFull = false;
  const paintZeny = () => set('topBarZeny', zeny === null ? '—' : zenyFull ? zeny.toLocaleString('en-US') : formatZeny(zeny));
  $('topBarZeny').addEventListener('click', () => { zenyFull = !zenyFull; $('topBarZeny').setAttribute('aria-expanded', String(zenyFull)); paintZeny(); });
  const menu = $('topBarMenu'), more = $('topBarMore');
  // 更多 = the RO Escape window: the existing 系統 page, 登出 and the server lamp live in #topBarMenu (index.html), nothing is copied.
  const focusable = () => [...menu.querySelectorAll('button, [href], input, select, textarea')].filter(el => !el.disabled && el.getClientRects().length);
  const toggleMenu = (open, restoreFocus = false) => {
    menu.hidden = !open; more.setAttribute('aria-expanded', String(open));
    if (open) (menu.querySelector('[role=tab].active') ?? focusable()[0])?.focus({preventScroll: true}); // never 登出: a second Enter must not log the player out
    else if (restoreFocus) more.focus({preventScroll: true});
  };
  more.addEventListener('click', () => toggleMenu(menu.hidden));
  doc.addEventListener('click', event => { if (!menu.hidden && !bar.contains(event.target)) toggleMenu(false); });
  doc.addEventListener('keydown', event => {
    if (menu.hidden) return;
    if (event.key === 'Escape') { event.preventDefault(); toggleMenu(false, true); return; }
    if (event.key !== 'Tab') return;
    const items = focusable(), first = items[0], last = items.at(-1); // Tab wraps inside the open menu
    if (!first || !menu.contains(doc.activeElement)) { event.preventDefault(); first?.focus(); }
    else if (event.shiftKey && doc.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && doc.activeElement === last) { event.preventDefault(); first.focus(); }
  });
  doc.defaultView.addEventListener('auction:mail-summary', ({detail}) => {
    const text = mailDot(detail);
    if (text === null) return;
    $('topBarMailDot').textContent = text;
    $('topBarMailDot').hidden = text === '';
  });
  return {
    render(m) {
      set('topBarName', m.name ?? '');
      const initial = String(m.name ?? '').codePointAt(0); // first character, not first UTF-16 unit
      set('topBarAvatar', initial === undefined ? '' : String.fromCodePoint(initial));
      set('topBarBaseLabel', `Lv ${m.baseLevel ?? '—'}`); // the level replaces the EXP / JOB label words (user 10/29)
      set('topBarJobLabel', `JLv ${m.jobLevel ?? '—'}`);
      set('topBarHp', wholePercent(m.hp, m.maxHp));
      set('topBarSp', wholePercent(m.sp, m.maxSp));
      set('topBarBaseExp', expPercent(m.baseExp, m.baseExpMax, m.baseMaxed));
      set('topBarJobExp', expPercent(m.jobExp, m.jobExpMax, m.jobMaxed));
      zeny = finite(m.zeny) ? m.zeny : null;
      paintZeny();
    },
    setStatus(label) {
      const el = $('topBarStatus'), known = STATUS_LABELS.includes(label);
      el.hidden = !known;
      el.textContent = known ? label : '';
    },
  };
}

if (typeof document !== 'undefined') globalThis.TopBar = createTopBar(document);
