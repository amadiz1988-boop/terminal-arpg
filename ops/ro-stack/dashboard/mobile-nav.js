(() => {
  const game = document.querySelector('#game');
  const tabs = game?.querySelector('.tabs');
  if (!tabs || game.querySelector('.nav-more-button')) return;
  // G8L-108: a selected function page rests directly above the nav bar, so the player can tap it
  // at once while the chat above stays visible. A page taller than the room keeps its title in view.
  // Late-mounting service windows are re-aligned until the player scrolls on their own.
  const GAP = 8;
  let follow = null;
  const stopFollow = () => { follow?.observer.disconnect(); clearTimeout(follow?.timer); follow = null; };
  const align = (panel, smooth) => {
    if (!panel.classList.contains('active')) return;
    const navTop = mobile.matches ? tabs.getBoundingClientRect().top : innerHeight;
    const r = panel.getBoundingClientRect();
    const delta = r.height <= navTop - GAP * 2 ? r.bottom - (navTop - GAP) : r.top - GAP;
    if (Math.abs(delta) < 2) return;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    scrollBy({ top: delta, behavior: smooth && !reduce ? 'smooth' : 'auto' });
  };
  const focusPanel = id => {
    stopFollow();
    const panel = document.getElementById(id);
    if (!panel || id === 'hunt' || id === 'lobby' || !panel.classList.contains('active')) return;
    align(panel, true);
    let initial = true; // observe() reports the current size once; only real size changes re-align
    const observer = new ResizeObserver(() => { if (initial) { initial = false; return; } align(panel, false); });
    observer.observe(panel);
    follow = { observer, timer: setTimeout(stopFollow, 4000) };
  };
  for (const type of ['touchstart', 'wheel', 'keydown']) addEventListener(type, stopFollow, { passive: true });
  // World Tree services open their own panel; keep the World Tree slot selected.
  document.addEventListener('click', e => {
    const target = e.target.closest?.('[data-tab]');
    if (!target) return;
    const parent = tabs.querySelector('[data-tab="quests"]');
    if (target.closest('.world-tree-portal')) parent?.setAttribute('aria-selected', 'true');
    else if (target.closest('.tabs')) parent?.removeAttribute('aria-selected');
    requestAnimationFrame(() => focusPanel(target.dataset.tab));
  });
  // Bar order (G8L-211 P1-C, phone and desktop): 掛機, 世界樹, 大廳, 裝備, 道具. The other pages stay reachable through
  // the 更多 button until P1-B/D/F give them their own entries.
  const primary = ['hunt', 'quests', 'lobby', 'equipment', 'inventory'];
  const mobile = matchMedia('(max-width: 720px)');
  document.body.classList.add('nav-sheet-mode');
  const paintGlass = () => {
    tabs.classList.toggle('glass-pane', mobile.matches);
    document.body.classList.toggle('nav-float', mobile.matches); // phone: bar glued to the bottom edge
  };
  paintGlass();
  mobile.addEventListener('change', paintGlass);
  // G8L-243: while the chat input has focus on a phone, hide the floating bar and keep the compose
  // row inside visualViewport, above the on-screen keyboard (iOS overlays it, Android resizes).
  const chatInput = document.querySelector('#chatInput');
  const compose = chatInput?.closest('form');
  let chatFrame = 0, chatSettleUntil = 0;
  const keepChatVisible = () => {
    chatFrame = 0;
    const view = window.visualViewport;
    const typing = mobile.matches && document.activeElement === chatInput;
    document.body.classList.toggle('chat-typing', typing);
    if (!typing || !view) return;
    const r = compose.getBoundingClientRect();
    const top = view.offsetTop + GAP, bottom = view.offsetTop + view.height - GAP;
    const delta = r.bottom > bottom ? r.bottom - bottom : r.top < top ? r.top - top : 0;
    if (Math.abs(delta) >= 1) scrollBy(0, delta);
  };
  // Viewport scrolls only count while the keyboard settles, so a player may scroll away mid-typing.
  const scheduleChat = (e) => {
    if (e.type === 'scroll' && performance.now() > chatSettleUntil) return;
    if (e.type !== 'scroll') chatSettleUntil = performance.now() + 1000;
    chatFrame ||= requestAnimationFrame(keepChatVisible);
  };
  if (compose) {
    for (const type of ['focus', 'blur']) chatInput.addEventListener(type, scheduleChat);
    for (const type of ['resize', 'scroll']) window.visualViewport?.addEventListener(type, scheduleChat);
  }
  const svg = (d) => '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + d + '</svg>';
  const icons = {
    hunt: svg('<path d="M14.5 17.5L3 6V3h3l11.5 11.5M13 19l6-6M16 16l4 4M19 21l2-2"/><path d="M14.5 6.5L18 3h3v3l-3.5 3.5M5 14l4 4M7 17l-3 3M3 19l2 2"/>'),
    quests: svg('<path d="M12 21v-8"/><path d="M12 13c-4 0-7-2.5-7-6 2 .3 3.5-.5 4.5-2C10.5 6 11 6 12 3c1 3 1.5 3 2.5 2 1 1.5 2.5 2.3 4.5 2 0 3.5-3 6-7 6z"/><path d="M8 21h8"/>'),
    lobby: svg('<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>'),
    character: svg('<circle cx="12" cy="8" r="3.5"/><path d="M5 20c1.2-3.8 4-5.5 7-5.5s5.8 1.7 7 5.5"/>'),
    skills: svg('<path d="M12 3l2.2 5.3L20 9l-4.4 3.8L17 19l-5-3-5 3 1.4-6.2L4 9l5.8-.7z"/>'),
    equipment: svg('<path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/>'),
    inventory: svg('<path d="M5 8h14l-1 12H6z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>'),
    refine: svg('<path d="M14 4l6 6-3 3-6-6z"/><path d="M11 7l-7 7 3 3 7-7"/><path d="M4 21h8"/>'),
    merchant: svg('<path d="M3 4h2l2.2 10.5h10.3L20 7H6.2"/><circle cx="9" cy="19" r="1.4"/><circle cx="17" cy="19" r="1.4"/>'),
    kafra: svg('<path d="M4 8l8-4 8 4v9l-8 4-8-4z"/><path d="M4 8l8 4 8-4M12 12v9"/>'),
    mapInfo: svg('<path d="M9 4L3 6v14l6-2 6 2 6-2V4l-6 2z"/><path d="M9 4v14M15 6v14"/>'),
    rankings: svg('<path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8.5 20h7"/>'),
    mail: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 6l9 7 9-7"/>'),
    system: svg('<circle cx="12" cy="12" r="3"/><path d="M12 2.5v2.2M12 19.3v2.2M4.6 4.6l1.6 1.6M17.8 17.8l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.6 19.4l1.6-1.6M17.8 6.2l1.6-1.6"/>'),
    more: svg('<circle cx="5.5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="18.5" cy="12" r="1.4"/>'),
  };
  let mailSummary = {count:Number(game.dataset.auctionMailCount) || 0, unread:Number(game.dataset.auctionMailUnread) || 0};
  const paintMailBadge = button => {
    if (button.dataset.tab !== 'mail' && !button.classList.contains('nav-more-button')) return;
    let badge = button.querySelector('.nav-mail-badge');
    if (!badge) { badge = document.createElement('span'); badge.className = 'nav-mail-badge'; button.append(badge); }
    badge.textContent = mailSummary.count >= 100 ? '!' : mailSummary.unread > 0 ? '●' : '';
    badge.hidden = !badge.textContent;
    badge.setAttribute('aria-label', mailSummary.count >= 100 ? '信箱已達上限' : '有未讀郵件');
    if (button.dataset.tab === 'mail') badge.id = 'mainMailBadge';
  };
  window.addEventListener('auction:mail-summary', event => {
    if (![event.detail?.count,event.detail?.unread].every(n => Number.isSafeInteger(n) && n >= 0)) return;
    mailSummary = event.detail;
    for (const button of game.querySelectorAll('.tabs button, .nav-more-button')) paintMailBadge(button);
  });
  const decorate = (button, key, label) => {
    button.innerHTML = '<span class="nav-ico">' + (icons[key] || icons.more) + '</span><span class="nav-lbl">' + label + '</span>';
    paintMailBadge(button);
  };
  const buttons = [...tabs.querySelectorAll('button[data-tab]')];
  const labels = new Map(buttons.map(b => [b, b.textContent.trim()]));
  tabs.id = 'gameNavigation';
  tabs.setAttribute('aria-label', '遊戲分頁');
  for (const b of buttons) {
    decorate(b, b.dataset.tab, labels.get(b));
    if (primary.includes(b.dataset.tab)) b.classList.add('nav-primary');
  }
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'nav-more-button glass-pane';
  more.setAttribute('aria-controls', tabs.id);
  more.setAttribute('aria-expanded', 'false');
  more.setAttribute('aria-label', '更多遊戲分頁');
  game.append(more); // beside the bar, not one of its five keys
  const backdrop = document.createElement('div');
  backdrop.className = 'nav-backdrop';
  backdrop.setAttribute('aria-hidden', 'true');
  game.append(backdrop);
  const sync = () => {
    // A World Tree service keeps its parent slot selected while its own panel is open.
    // The lobby rail (P1-D) also carries data-tab, so the current page is the one whose data-tab button is active anywhere.
    const page = document.querySelector('[data-tab].active')?.dataset.tab;
    const active = buttons.find(b => b.dataset.tab === page) || buttons.find(b => b.getAttribute('aria-selected') === 'true');
    const secondary = active && !primary.includes(active.dataset.tab);
    decorate(more, secondary ? active.dataset.tab : 'more', secondary ? labels.get(active) : '更多');
    more.classList.toggle('active', Boolean(secondary));
    for (const b of buttons) {
      if (b === active) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    }
  };
  const close = (restoreFocus = false) => {
    document.body.classList.remove('nav-sheet-open');
    more.setAttribute('aria-expanded', 'false');
    if (restoreFocus && mobile.matches) more.focus({ preventScroll: true });
    sync();
  };
  more.addEventListener('click', () => {
    document.body.classList.add('nav-sheet-open');
    more.setAttribute('aria-expanded', 'true');
    (buttons.find(b => b.classList.contains('active')) || buttons[0]).focus();
  });
  backdrop.addEventListener('click', () => close(true));
  tabs.addEventListener('click', e => {
    const b = e.target.closest('button[data-tab]');
    if (b) { close(); if (mobile.matches && !primary.includes(b.dataset.tab)) more.focus({ preventScroll: true }); }
  });
  document.addEventListener('keydown', e => {
    if (!document.body.classList.contains('nav-sheet-open')) return;
    if (e.key === 'Escape') { e.preventDefault(); close(true); }
    if (e.key === 'Tab') {
      const first = buttons[0], last = buttons.at(-1);
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });
  const observer = new MutationObserver(sync);
  for (const b of buttons) observer.observe(b, { attributes: true, attributeFilter: ['class', 'aria-selected'] });
  new MutationObserver(() => { if (game.classList.contains('hidden')) close(); })
    .observe(game, { attributes: true, attributeFilter: ['class'] });
  mobile.addEventListener('change', () => close());
  sync();
})();
