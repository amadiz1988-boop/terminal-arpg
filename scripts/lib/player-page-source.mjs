// G8L-211 T0: the player page's own classic source, as one text, for tests that read app.js as text.
// The list is in index.html load order (pinned by scripts/test-g211-player-page-source.mjs). It holds only
// app.js today; when declarations move out of app.js into their own classic file (M1-M14), that file is
// added here, before app.js, and carries PLAYER_PAGE_MARKER in its first lines. Same idea as the roBrowser
// builder joining its sources in one fixed order (applications/tools/builder-web.mjs, codeSplitting: false).
import { readFileSync } from 'node:fs';

export const PLAYER_PAGE_DIR = new URL('../../ops/ro-stack/dashboard/', import.meta.url);
export const PLAYER_PAGE_FILES = Object.freeze(['chat-channels.js', 'player-tables.js', 'player-telemetry.js', 'player-items.js', 'gear-bag.js', 'player-showcase.js', 'player-ranking.js', 'player-audio.js', 'player-combat-log.js', 'player-minimap.js', 'player-rainbow-bridge.js', 'player-character.js', 'player-skills.js', 'player-map-info.js', 'player-account.js', 'app.js']);
export const PLAYER_PAGE_MARKER = 'player-page-source.mjs';

// files in order, each read as utf8, joined with one newline; a single file comes back byte for byte.
export function readPlayerPage(files = PLAYER_PAGE_FILES, dir = PLAYER_PAGE_DIR, override = {}) {
  return files.map(name => readFileSync(override[name] ?? new URL(name, dir), 'utf8')).join('\n');
}

// override: { 'app.js': path or URL } reads that file in place of the listed one (mutation harnesses).
export function playerPageSource(override = {}) {
  return readPlayerPage(PLAYER_PAGE_FILES, PLAYER_PAGE_DIR, override);
}

// Serve a (mutated) playerPageSource() to a real page: the whole text goes out as app.js and the other files
// go out empty, else the page loads each declaration twice and app.js dies on the redeclaration.
export async function routePlayerPage(target, source) {
  for (const name of PLAYER_PAGE_FILES) await target.route(url => url.pathname === `/${name}`, route => route.fulfill({ status: 200, contentType: 'text/javascript', body: name === 'app.js' ? source : '' }));
}
