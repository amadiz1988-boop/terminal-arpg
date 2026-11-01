// G8L-211 P1-C: five-key bottom bar, lobby panel, login always lands in the lobby, phone bar glued to the bottom edge.
import test from 'node:test';
import {runLobbyBarChecks} from './lib/lobby-bar-check.mjs';

test('bottom bar, lobby shell and login landing on phone and desktop', {timeout: 240000}, async () => {
  await runLobbyBarChecks({shotDir: process.env.LOBBY_SHOT_DIR || null});
});
