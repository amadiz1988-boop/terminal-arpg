// G8L-211 P2-C lobby stage shell in a real browser: rotation/pin/remember, bad storage, leave/return, the eye, the shock-segment
// step-back, damaged manifest. Needs Playwright, sharp and Playwright's ffmpeg (synthetic film, see scripts/lib/lobby-film-fixture.mjs).
// Screenshots (phone idle/shock/eye closed, 412x915, desktop): LOBBY_SHOTS or .local/lobby-stage/shots.
import fs from 'node:fs/promises';
import path from 'node:path';
import {runLobbyStageChecks} from './lib/lobby-stage-check.mjs';
const out = process.env.LOBBY_OUT || path.resolve(import.meta.dirname, '../.local/lobby-stage');
const shotDir = process.env.LOBBY_SHOTS || path.join(out, 'shots');
await fs.mkdir(shotDir, {recursive: true});
setTimeout(() => { console.error('test-lobby-stage-browser: watchdog 600 s'); process.exit(2); }, 600000).unref();
await runLobbyStageChecks({shotDir, mediaDir: out});
console.log('lobby stage browser: PASS');
