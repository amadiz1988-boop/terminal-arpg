// G8L-245 per-channel unread counters on the chat tabs. Kept outside app.js:
// it only observes the #chatFeed rows app.js renders and the active tab.
// A row is unread unless its channel is on screen when it arrives. A feed
// reset (first load, re-login, character switch) is history, never unread.
// Viewing a tab clears it; viewing 全部 clears every channel.
(() => {
  const feed = document.getElementById('chatFeed');
  const tabs = document.getElementById('chatChannels');
  if (!feed || !tabs) return;
  const counts = new Map();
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
  function render() {
    let total = 0;
    tabs.querySelectorAll('[data-chat-channel]').forEach((tab) => {
      const channel = tab.dataset.chatChannel;
      if (channel === 'all') return;
      const count = counts.get(channel) ?? 0;
      if (!tab.hidden) total += count;
      setBadge(tab, count);
    });
    setBadge(tabFor('all'), total);
  }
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
