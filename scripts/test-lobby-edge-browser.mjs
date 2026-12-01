// G8L-211 P1-G: function pages hug the screen edges on a phone (page edge 2px, card gap 4px, card radius 8px, bottom reserve = bottom bar),
// the html background (what Safari colours the status bar with) is dark instead of the old green, and the desktop layout is unchanged.
import test from 'node:test';
import {runEdgeChecks} from './lib/lobby-edge-check.mjs';

test('function pages hug the edges on phones and keep the desktop layout', {timeout: 480000}, async () => {
  await runEdgeChecks({shotDir: process.env.LOBBY_SHOT_DIR || null});
});
