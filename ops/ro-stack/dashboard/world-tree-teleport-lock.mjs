// G8L-197 teleport lock (user decision 2026-10-14 13:21): while any teleport animation plays,
// every World Tree function entry is disabled and its clicks are dropped, so a paid trip can
// never be interrupted from the Web. Holders: 「回世界樹」 overlay (world-tree-return.mjs; its card is a [data-world-tree-service] entry too),
// service-entry transition/film (service-entry.mjs) and World Map travel (#worldMapOverlay
// aria-busy, set by app.js onStage). Native still re-checks every command on its own.
// World Tree entries claim() an exclusive owner token synchronously, before their first await, and
// check owns(token) before every submit; a claim fails while any teleport holds the lock.
export const TELEPORT_LOCK_ENTRIES = Object.freeze(['[data-world-tree-service]']);
export function createTeleportLock({root, entries = TELEPORT_LOCK_ENTRIES} = {}) {
  const lifetimes = new WeakMap(), holders = new Set(), selectors = new Set(entries), disabledByLock = new Set();
  const selector = () => [...selectors].join(',');
  const nodes = () => [...root.querySelectorAll(selector())];
  function apply() {
    if (holders.size) {
      for (const node of nodes()) {
        if (!node.disabled) { node.disabled = true; disabledByLock.add(node); }
        node.setAttribute('aria-disabled', 'true');
      }
      return;
    }
    // Re-enable only what the lock disabled; owners keep their own disabled reasons.
    for (const node of disabledByLock) node.disabled = false;
    disabledByLock.clear();
    for (const node of nodes()) node.removeAttribute('aria-disabled');
  }
  const guard = (event) => {
    if (!holders.size || !event.target?.closest?.(selector())) return;
    event.preventDefault(); event.stopImmediatePropagation();
  };
  root.addEventListener('click', guard, true);
  return {
    get held() { return holders.size > 0; },
    get reasons() { return [...holders].map(holder => typeof holder === 'string' ? holder : holder.reason); },
    addEntries(...more) { for (const entry of more) selectors.add(entry); apply(); },
    claim(reason) {
      if (holders.size) return null;
      const lifetime = new AbortController(), token = Object.freeze({reason, signal: lifetime.signal});
      lifetimes.set(token, lifetime);
      holders.add(token); apply();
      return token;
    },
    owns(token) { return token != null && holders.has(token); },
    // Followers of another module's busy flag (World Map travel) join without exclusivity.
    acquire(reason) { holders.add(reason); apply(); },
    release(holder) { holders.delete(holder); if (holder && typeof holder === 'object') lifetimes.get(holder)?.abort(); apply(); },
    // Follows an aria-busy flag owned by another module (World Map travel).
    follow(node, reason, Observer = globalThis.MutationObserver) {
      if (!node || !Observer) return;
      const sync = () => (node.getAttribute('aria-busy') === 'true' ? this.acquire(reason) : this.release(reason));
      new Observer(sync).observe(node, {attributes: true, attributeFilter: ['aria-busy']});
      sync();
    },
  };
}
export const teleportLock = typeof document === 'undefined' ? null : createTeleportLock({root: document});
if (teleportLock) {
  const followWorldMap = () => teleportLock.follow(document.querySelector('#worldMapOverlay'), 'world-map');
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', followWorldMap, {once: true});
  else followWorldMap();
}
