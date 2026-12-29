// G8L-211 把看風景、搭船的居民接上真的船班（odin-ship-*.mjs）：app.js 在奧丁之眼有氣象畫面時載入。船的畫面跟著氣象與航班總開關，居民跟同一個條件，才不會有人對著空氣等船。
import { mountSights } from './odin-deck-life.mjs';
import { GAME_EPOCH } from './odin-gfx-sky.mjs';
import { GATES } from './odin-ship-lines.mjs';
import { BERTH, NEAR, flight, flightAt, flightLeg, shipPose } from './odin-ship-motion.mjs';
import { DECK, deckSpots, voyage } from './odin-ship-now.mjs';
import { FLIGHTS_ON } from './odin-ship-on.mjs';
import { bump } from './odin-ship-sway.mjs';
import { cuesOf, stormOn } from './odin-ship-voyage.mjs';

export const ships = Object.freeze({ flight, flightAt, bump: f => bump(f, { storm: stormOn(f) }), NEAR, BERTH, GATES, voyage, epoch: GAME_EPOCH });
export const decks = Object.freeze({ [DECK.air.scene]: 'air' }); // 海船的甲板和停靠畫面還沒進遊戲：做好了這裡加一行
const kinds = Object.values(decks);
export const spots = (walkable, kind) => { const { cells, rails } = deckSpots(walkable, DECK[kind]); return { cells, from: DECK[kind].from, rails: rails.map(r => ({ x: r.x, y: r.y, d: (12 - r.dir) % 8, open: r.open })) }; }; // 船班的方向 0 北、逆時針；居民的 0 南、順時針
export const face = (map, ms) => { for (const kind of kinds) if (BERTH[kind][map]) { const l = flightLeg(flightAt(kind, ms, GAME_EPOCH), ms); if (l.map === map) { const p = shipPose(l.leg, l.t, map, kind); return [p.x, p.y]; } } return null; };
export const quiet = f => cuesOf(f, { legs: 1 }).map(c => [f.departAt + c.at * 1000, f.departAt + (c.at + 9) * 1000]); // 機長、空服員說話的時候居民不自言自語
// on()：氣象畫面開著嗎；其餘同 mountSights
export const mountShipSights = ({ on, mount = mountSights, open = FLIGHTS_ON, ...page }) => (open ? mount({ ...page, ships, decks, spots, face, quiet, runs: () => (on() ? kinds : []) }) : Promise.resolve(null));
