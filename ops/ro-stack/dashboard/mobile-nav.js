(() => {
  const game = document.querySelector('#game');
  const tabs = game?.querySelector('.tabs');
  if (!tabs || tabs.id === 'gameNavigation') return;
  // G8L-108: a selected function page rests directly above the nav bar, so the player can tap it
  // at once while the chat above stays visible. A page taller than the room keeps its title in view, below the fixed top group.
  // Late-mounting service windows are re-aligned until the player scrolls on their own.
  const GAP = 8;
  let follow = null;
  const stopFollow = () => { follow?.observer.disconnect(); clearTimeout(follow?.timer); follow = null; };
  const align = (panel, smooth) => {
    if (!panel.classList.contains('active')) return;
    const navTop = mobile.matches ? tabs.getBoundingClientRect().top : innerHeight;
    const r = panel.getBoundingClientRect();
    const barBottom = document.getElementById('topBar')?.getBoundingClientRect().bottom ?? 0; // the fixed top group covers this much of the viewport
    const delta = r.height <= navTop - barBottom - GAP * 2 ? r.bottom - (navTop - GAP) : r.top - (barBottom + GAP);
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
  // Bar order (G8L-211 P1-C, phone and desktop): 掛機, 世界樹, 大廳, 裝備, 道具. The pages left out of the bar have their own entrances
  // (角色 sheet, side rail, hunt toolbar); the old 更多 drawer is retired: 更多 is the top bar's system menu (top-bar.mjs).
  const primary = ['hunt', 'quests', 'lobby', 'equipment', 'inventory'];
  const mobile = matchMedia('(max-width: 720px)');
  document.body.classList.add('nav-sheet-mode');
  const paintBar = () => document.body.classList.toggle('nav-float', mobile.matches); // phone: keys float over the page, no bar panel
  paintBar();
  mobile.addEventListener('change', paintBar);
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
  // Icons are the paired outline/solid set in ui-icons.js (shared with the lobby keys); a key shows its solid drawing while current or pressed (mobile-nav.css .ui-swap).
  let mailSummary = {count:Number(game.dataset.auctionMailCount) || 0, unread:Number(game.dataset.auctionMailUnread) || 0};
  const paintMailBadge = button => {
    if (button.dataset.tab !== 'mail') return;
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
    for (const button of game.querySelectorAll('.tabs button')) paintMailBadge(button);
  });
  const decorate = (button, key, label) => {
    button.classList.add('ui-swap');
    button.innerHTML = '<span class="nav-ico">' + (globalThis.UiIcons?.svg(key) ?? '') + '</span><span class="nav-lbl">' + label + '</span>';
    paintMailBadge(button);
  };
  const buttons = [...tabs.querySelectorAll('button[data-tab]')];
  tabs.id = 'gameNavigation';
  tabs.setAttribute('aria-label', '遊戲分頁');
  for (const b of buttons) {
    decorate(b, b.dataset.tab, b.textContent.trim());
    if (primary.includes(b.dataset.tab)) b.classList.add('nav-primary');
  }
  const sync = () => {
    // A World Tree service keeps its parent slot selected while its own panel is open.
    // The lobby rail (P1-D) also carries data-tab, so the current page is the one whose data-tab button is active anywhere.
    const page = document.querySelector('[data-tab].active')?.dataset.tab;
    const active = buttons.find(b => b.dataset.tab === page) || buttons.find(b => b.getAttribute('aria-selected') === 'true');
    for (const b of buttons) {
      if (b === active) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    }
  };
  const observer = new MutationObserver(sync);
  for (const b of buttons) observer.observe(b, { attributes: true, attributeFilter: ['class', 'aria-selected'] });
  sync();
})();
