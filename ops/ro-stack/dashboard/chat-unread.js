// G8L-245 per-channel unread counters on the chat tabs. Kept outside app.js:
// it only observes the #chatFeed rows app.js renders and the active tab.
// A row is unread unless its channel is on screen when it arrives. A feed
// reset (first load, re-login, character switch) is history, never unread.
// Viewing a tab clears it; viewing 全部 clears every channel.
// G8L-211 P1-E: window.GhostIslandChatUnread exposes these same counters (count, onChange) so the chat dock can
// show a whisper dot without counting a second time.
(() => {
  const feed = document.getElementById('chatFeed');
  const tabs = document.getElementById('chatChannels');
  if (!feed || !tabs) return;
  const counts = new Map();
  const listeners = new Set();
  let feedOnScreen = !('IntersectionObserver' in window);

  const tabFor = (channel) => tabs.querySelector(`[data-chat-channel="${CSS.escape(channel)}"]`);
  const activeChannel = () => tabs.querySelector('[data-chat-channel].active')?.dataset.chatChannel ?? 'all';
  const viewing = () => feedOnScreen && document.visibilityState === 'visible';

  function setBadge(tab, count) {
    if (!tab) return;
    let badge = tab.querySelector('.chat-unread');
    if (!count) {
      badge?.remove();
      return;
    }
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'chat-unread';
      tab.append(badge);
    }
    badge.textContent = count > 99 ? '99+' : String(count);
    badge.setAttribute('aria-label', `${count} 則未讀`);
  }
  // A channel whose tab the player hid shows no badge and adds nothing to the total.
  function count(channel = 'all') {
    if (channel !== 'all') return tabFor(channel)?.hidden === false ? counts.get(channel) ?? 0 : 0;
    let total = 0;
    tabs.querySelectorAll('[data-chat-channel]').forEach((tab) => {
      if (tab.dataset.chatChannel !== 'all' && !tab.hidden) total += counts.get(tab.dataset.chatChannel) ?? 0;
    });
    return total;
  }
  function render() {
    tabs.querySelectorAll('[data-chat-channel]').forEach((tab) => {
      const channel = tab.dataset.chatChannel;
      if (channel !== 'all') setBadge(tab, counts.get(channel) ?? 0);
    });
    setBadge(tabFor('all'), count());
    listeners.forEach((listener) => listener());
  }
  window.GhostIslandChatUnread = Object.freeze({
    count,
    // Called after every counter change; returns the unsubscribe function.
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
  function clearViewed() {
    const channel = activeChannel();
    if (viewing() && channel === 'all') counts.clear();
    else if (viewing()) counts.delete(channel);
    render();
  }
  // renderSocialDelta resets with feed.replaceChildren(), which removes text
  // nodes or confirmed rows first; a delta first removes at most the empty
  // placeholder or one pending row.
  function isReset(record) {
    return !record.addedNodes.length && [...record.removedNodes].some((node) =>
      node.nodeType === Node.TEXT_NODE ||
      (node.classList?.contains('chat-line') && !node.classList.contains('pending')));
  }

  new MutationObserver((records) => {
    if (isReset(records[0])) {
      counts.clear();
      render();
      return;
    }
    const active = activeChannel(), onScreen = viewing();
    let changed = false;
    for (const record of records)
      for (const row of record.addedNodes) {
        if (row.nodeType !== Node.ELEMENT_NODE || !row.classList.contains('chat-line')) continue;
        // Pending, own and error rows are the viewer's own send feedback.
        if (['pending', 'own', 'error'].some((name) => row.classList.contains(name))) continue;
        const channel = row.dataset.chatChannel || 'public';
        if (tabFor(channel)?.hidden !== false) continue;
        if (onScreen && (active === 'all' || active === channel)) continue;
        counts.set(channel, (counts.get(channel) ?? 0) + 1);
        changed = true;
      }
    if (changed) render();
  }).observe(feed, { childList: true });

  // Tab selection and visibility settings are owned by app.js.
  new MutationObserver(clearViewed).observe(tabs, { subtree: true, attributeFilter: ['class', 'hidden'] });
  document.addEventListener('visibilitychange', clearViewed);
  if (!feedOnScreen)
    new IntersectionObserver((entries) => {
      feedOnScreen = entries.at(-1).isIntersecting;
      clearViewed();
    }).observe(feed);
})();
