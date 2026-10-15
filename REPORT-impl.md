# G8L-267 implementation report
Commit: 026f59bc7d8ed20026a2cd66f58adaa0e29adff2 (branch fix/G8L-267-hide-autonomy-afkstats, local only)

## Files changed
- ops/ro-stack/dashboard/app.js: flag `SHOW_CHARACTER_AUTONOMY_BUTTON = false` (next to the `#stop` onclick binding); sets `#stop.hidden = !flag`. Autonomy code untouched.
- ops/ro-stack/dashboard/styles.css: `.hunt-action[hidden]` and `#controllerBadge, #canaryNotice` get `display:none !important` (applies to desktop and mobile; no media-query overrides). The DOM nodes stay, so applyControllerUi still updates them null-safely. The title bar (target map, status) is untouched. The claim button stays in the panel.
- ops/ro-stack/dashboard/index.html: cache-bust query on styles.css and app.js only (suffix -g267).
HTML for the button is unchanged, so existing test assertions on it still hold; no test edits.

## Tests
- scripts/test-auto-farm-monitor-settings-ia.mjs: pass 6, fail 0
- scripts/test-item-action-optimistic.mjs: exit 0
- scripts/test-system-message-contract.mjs: exit 0
- node --check app.js: ok
- scripts/test-world-tree-entry-points.mjs: not runnable (needs --native-root / GHOST_ISLAND_NATIVE_ROOT); its #stop assertion matches the unchanged HTML.
- scripts/test-damage-floats-ui.mjs: fails, missing .local credentials file (environment).
- scripts/test-emotion-contract.mjs: fails identically on the base commit (preexisting).
Not verified visually in a browser (no servers started).
