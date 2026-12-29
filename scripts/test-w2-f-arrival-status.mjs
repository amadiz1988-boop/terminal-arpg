import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createWorldMapTeleportPresentation} from '../ops/ro-stack/dashboard/world-map-teleport-presentation.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const app = playerPageSource();
const turn = () => new Promise(resolve => setImmediate(resolve));
async function fixture(t) {
  const nodes = new Map(), completed = [];
  const node = id => {
    if (!nodes.has(id)) {
      const classes = new Set(['hidden']);
      nodes.set(id, {textContent: '', dataset: {}, disabled: false, inert: false,
        classList: {add: x => classes.add(x), remove: x => classes.delete(x), contains: x => classes.has(x)},
        setAttribute() {}, addEventListener() {}, querySelector: () => node('layout'), pause() {}});
    }
    return nodes.get(id);
  };
  let endFilm;
  // The real film shows #worldMapTravelCinematic while it plays; an arrival never cuts a film on screen (使用者 12/15).
  const film = node('#worldMapTravelCinematic').classList;
  const media = {play: () => new Promise(resolve => {film.remove('hidden'); endFilm = () => {film.add('hidden'); resolve();};}), stop: () => endFilm?.(), showFallback() {}};
  const c = vm.createContext({setTimeout, clearTimeout, $: node,
    document: {body: node('body')}, worldMapTravelPresentation: null,
    worldMapTravelModulePromise: Promise.resolve({createWorldMapTeleportPresentation}),
    worldMapTravelWaiting: false, worldMapTravelBlockTimer: null, worldMapTravelFilmTarget: '',
    ensureHeimdallMedia: async () => media, showWorldMapTravelFilm: visible => {if (!visible) media.stop();},
    setMusicContext() {}, musicMapContext: () => '', farmMapAvailabilityData: null, lastState: null, primeWorldMapTravelFilm() {},
    closeWorldMap: () => completed.push('closed'), showWorldMapArrival: name => completed.push(name), refresh: async () => {},
    teleportBlockedMessage: message => message, odinEyeSeen: false, heimdallMedia: null, travelFilmHeld: false, travelInterestEarly: false, travelHold: () => null, switchInterestBehindFilm() {},
  });
  const start = app.indexOf('async function ensureWorldMapTravelPresentation()'), end = app.indexOf('// The retained media controller', start);
  assert.ok(start >= 0 && end > start); vm.runInContext(app.slice(start, end), c);
  const a = app.indexOf('function clearWorldMapTravelBlockTimer()'), b = app.indexOf('async function openWorldMap()', a);
  assert.ok(a >= 0 && b > a); vm.runInContext(app.slice(a, b), c);
  const presentation = await c.ensureWorldMapTravelPresentation();
  t.after(() => {presentation.dispose(); c.clearWorldMapTravelBlockTimer();});
  presentation.open(); presentation.beginSubmission(); presentation.preflightAccepted({mapId: 'prt_fild08', name: '普隆德拉原野'});
  return {c, node, presentation, completed, endFilm: () => endFilm()};
}

for (const arrivalFirst of [false, true]) test(`rainbow ARRIVED clears waiting status (arrivalFirst=${arrivalFirst})`, async t => {
  const f = await fixture(t);
  if (arrivalFirst) {
    assert.equal(f.presentation.authoritativeArrival('prt_fild08'), true);
    assert.equal(f.completed.length, 0, 'arrival alone does not skip current film');
    f.endFilm(); await turn();
  } else {
    f.endFilm(); await turn();
    assert.equal(f.node('#worldMapStatus').textContent, '等待伺服器確認抵達');
    assert.equal(f.presentation.authoritativeArrival('wrong-map'), false);
    assert.equal(f.node('#worldMapStatus').textContent, '等待伺服器確認抵達');
    assert.equal(f.presentation.authoritativeArrival('prt_fild08'), true);
  }
  assert.equal(f.presentation.state, 'ARRIVED');
  assert.equal(f.node('#worldMapStatus').textContent, '', 'terminal arrival must clear aria-live waiting text');
  assert.deepEqual(f.completed, ['closed', 'prt_fild08']);
  assert.equal(f.node('#worldMapOverlay').dataset.travelWaiting, undefined);
  assert.equal(f.node('#closeWorldMap').disabled, false);
});

test('rainbow failed authority keeps its refusal, not a falsely cleared success', async t => {
  const f = await fixture(t); f.endFilm(); await turn();
  f.presentation.failed(Error('伺服器拒絕傳送')); await turn();
  assert.equal(f.node('#worldMapStatus').textContent, '伺服器拒絕傳送');
  assert.equal(f.completed.length, 0);
});
