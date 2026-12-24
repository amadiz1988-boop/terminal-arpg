// G8L-211 P1-A: top bar (the RO BasicInfo "mini" row: name, HP/SP, Lv+EXP, Zeny, gacha tokens). It only shows what the Native push
// already put into setCharacterHeader / writeAfkStatus: no fetch, no timer, no state of its own beyond the last zeny and tokens.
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
// The bar under the level: how full the EXP is, 0 to 100 (MAX is a full bar, an unknown requirement an empty one).
export function expRatio(current, max, maxed = false) {
  if (maxed) return 100;
  return finite(current) && finite(max) && max > 0 ? Math.floor(Math.min(100, Math.max(0, (current / max) * 100)) * 10) / 10 : 0;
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
  // The wallet strip above the bottom keys (user 12/25): four amounts, short on the strip, name and full number in the sheet a tap opens. Always on screen, a dash until the server has said a number.
  const wallet = [['topBarZeny', 'walletZeny', 'Zeny'], ['topBarTokenCount', 'walletTokens', '轉蛋代幣'], ['topBarTwCount', 'walletTw', 'TW代幣'], ['topBarEnchantCount', 'walletEnchant', '附魔石']].map(([short, full, name]) => ({short, full, name, value: null}));
  const [zeny, ...tokens] = wallet;
  let owner = null;
  const paintWallet = () => {
    const words = value => value === null ? '—' : value.toLocaleString('en-US');
    for (const {short, full, value} of wallet) { set(short, formatZeny(value)); set(full, words(value)); }
    $('walletBar').setAttribute('aria-label', `錢包 ${wallet.map(({name, value}) => `${name} ${words(value)}`).join('、')}`);
  };
  // One overlay at a time (RO BasicInfo opens one window): 更多 and 角色 are both a panel under the bar with a trigger button, and a tap on the other's trigger is a tap outside. A tap outside (or Esc,
  // focus back on the trigger) closes it. composedPath() is read at dispatch, so a tap on a list that re-renders under the finger is still inside.
  const sheets = [];
  const sheet = (panel, trigger, {onChange, focusOnOpen} = {}) => {
    const self = {
      set(open, restoreFocus = false) {
        panel.hidden = !open; trigger.setAttribute('aria-expanded', String(open));
        if (open) focusOnOpen?.()?.focus({preventScroll: true});
        else if (restoreFocus) trigger.focus({preventScroll: true});
        onChange?.(open);
      },
      panel, trigger,
    };
    trigger.addEventListener('click', () => self.set(panel.hidden));
    doc.addEventListener('click', event => { const path = event.composedPath(); if (!panel.hidden && !path.includes(panel) && !path.includes(trigger)) self.set(false); });
    sheets.push(self);
    return self;
  };
  const focusable = panel => [...panel.querySelectorAll('button, [href], input, select, textarea')].filter(el => !el.disabled && el.getClientRects().length);
  doc.addEventListener('keydown', event => {
    const open = sheets.filter(item => !item.panel.hidden);
    if (event.key === 'Escape') { for (const item of open) item.set(false, true); return; }
    if (event.key !== 'Tab') return;
    for (const {panel} of open) { // Tab wraps inside an open sheet
      const items = focusable(panel), first = items[0], last = items.at(-1);
      if (!first) continue; // the wallet sheet is text only
      if (!panel.contains(doc.activeElement)) { event.preventDefault(); first.focus(); }
      else if (event.shiftKey && doc.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && doc.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  });
  // 更多 = the RO Escape window: the existing 系統 page, 登出 and the server lamp live in #topBarMenu (index.html), nothing is copied.
  // Opening focuses the active tab, never 登出: a second Enter must not log the player out.
  const menu = $('topBarMenu');
  sheet(menu, $('topBarMore'), {focusOnOpen: () => menu.querySelector('[role=tab].active') ?? focusable(menu)[0]});
  // 角色 = BasicInfo's info button (WinStats / SkillList): 基本訊息, 能力, 技能 sub pages (panel-subtabs.js switches them). The page learns of it from
  // one window event, the way the mail dot does (app.js: presence report, full read, skill data on the first open of 技能).
  const characterPanel = $('topBarCharacter'), subtabs = characterPanel.querySelector('[data-subtabs]');
  const announce = subtab => doc.defaultView.dispatchEvent(new CustomEvent('top-bar:character', {detail: {open: !characterPanel.hidden, subtab}}));
  sheet(characterPanel, $('topBarAvatar'), {onChange: () => announce(subtabs.dataset.activeSubtab), focusOnOpen: () => subtabs.querySelector('[role=tab].active')});
  subtabs.addEventListener('click', event => { const tab = event.target.closest('[data-subtab]'); if (tab) announce(tab.dataset.subtab); });
  sheet($('walletSheet'), $('walletBar'));
  doc.defaultView.addEventListener('auction:mail-summary', ({detail}) => {
    const text = mailDot(detail);
    if (text === null) return;
    $('topBarMailDot').textContent = text;
    $('topBarMailDot').hidden = text === '';
  });
  return {
    closeSheets() { for (const open of sheets.filter(item => !item.panel.hidden)) open.set(false); }, // app.js show(#game, false): logout / back to character select
    render(m) {
      set('topBarName', m.name ?? '');
      $('topBarName').title = m.name ?? ''; // the ellipsis hides the tail; long press / hover shows it
      const initial = String(m.name ?? '').codePointAt(0); // first character, not first UTF-16 unit
      set('topBarAvatar', initial === undefined ? '' : String.fromCodePoint(initial));
      set('topBarBaseLabel', `Lv ${m.baseLevel ?? '—'}`); // the level replaces the EXP label word (user 10/29)
      set('topBarHp', wholePercent(m.hp, m.maxHp));
      set('topBarSp', wholePercent(m.sp, m.maxSp));
      set('topBarBaseExp', expPercent(m.baseExp, m.baseExpMax, m.baseMaxed));
      $('topBarBaseBar').style.width = expRatio(m.baseExp, m.baseExpMax, m.baseMaxed) + '%';
      $('topBarExp').setAttribute('aria-label', `等級與經驗 ${$('topBarBaseLabel').textContent} ${$('topBarBaseExp').textContent}`);
      for (const [id, now, max] of [['topBarHpBar', m.hp, m.maxHp], ['topBarSpBar', m.sp, m.maxSp]]) $(id).style.width = expRatio(now, max) + '%';
      $('topBarVitals').setAttribute('aria-label', `角色數值 HP ${$('topBarHp').textContent} SP ${$('topBarSp').textContent}`); // a narrow phone shows the two numbers by colour only
      zeny.value = finite(m.zeny) ? m.zeny : null;
      // The entry read carries no tokens (only the push does): the same character keeps the last number, another one starts from the dash.
      // The three amounts come from the same bag count, so once the gacha number is here a push without the other two means 0.
      if (owner !== m.name) { owner = m.name; for (const token of tokens) token.value = null; }
      if (finite(m.gachaTokens)) { tokens[0].value = m.gachaTokens; tokens[1].value = finite(m.twTokens) ? m.twTokens : 0; tokens[2].value = finite(m.enchantStones) ? m.enchantStones : 0; }
      paintWallet();
    },
    setStatus(label) {
      const el = $('topBarStatus'), known = STATUS_LABELS.includes(label);
      el.hidden = !known;
      el.textContent = known ? label : '';
    },
  };
}

if (typeof document !== 'undefined') globalThis.TopBar = createTopBar(document);
