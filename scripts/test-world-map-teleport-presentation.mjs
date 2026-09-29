import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createWorldMapTeleportPresentation } from '../ops/ro-stack/dashboard/world-map-teleport-presentation.mjs';
import { NATIVE_COMBAT_EVENT_TYPES, nativeLifeEventLine } from '../ops/ro-stack/web-observation.mjs';
const turn = () => new Promise(resolve => setImmediate(resolve));
function fixture(rejectMedia = false) {
  const calls = []; let end;
  const presentation = createWorldMapTeleportPresentation({
    onStage: s => calls.push(['stage',s]), onComplete: d => calls.push(['complete',d]),
    onFailure: e => calls.push(['failure',e.message]),
    pauseBgm: () => {}, resumeBgm: () => {},
    stopPresentation: () => { calls.push(['stop']); end?.(); },
    showFallback: () => calls.push(['fallback']),
    playPresentation: d => { calls.push(['play',d]); return rejectMedia ? Promise.reject(Error('media')) : new Promise(r => {end=r;}); },
  });
  return {presentation,calls,end:async()=>{end?.();await turn();},count:k=>calls.filter(c=>c[0]===k).length};
}
function accept(f) { f.presentation.open(); f.presentation.beginSubmission(); f.presentation.preflightAccepted({mapId:'geffen',name:'魔法之都 吉芬'}); }
test('open/selection/rejection never plays media; duplicate submissions rejected',()=>{
  const f=fixture();assert.equal(f.presentation.open(),true);assert.equal(f.presentation.open(),false);
  assert.equal(f.presentation.preflightAccepted({mapId:'geffen'}),false);
  f.presentation.beginSubmission();assert.equal(f.presentation.beginSubmission(),false);
  f.presentation.preflightRejected();assert.equal(f.count('play'),0);assert.equal(f.presentation.cancel(),true);
});
test('only ACCEPT starts one presentation',()=>{
  const f=fixture();accept(f);assert.equal(f.count('play'),1);
  assert.equal(f.presentation.preflightAccepted({mapId:'geffen'}),false);f.presentation.dispose();
});
test('arrival first waits for current film, preserving accepted A2 policy',async()=>{
  const f=fixture();accept(f);assert.equal(f.presentation.authoritativeArrival('geffen'),true);
  assert.equal(f.count('complete'),0);await f.end();assert.equal(f.count('complete'),1);
  assert.deepEqual(f.calls.at(-1)[1],{mapId:'geffen',name:'geffen'});
});
test('film end waits for authoritative matching map without replay',async()=>{
  const f=fixture();accept(f);await f.end();assert.equal(f.presentation.state,'WAIT_FOR_ARRIVAL');
  assert.equal(f.count('complete'),0);assert.equal(f.count('play'),1);
  assert.equal(f.presentation.authoritativeArrival('prontera'),false);
  assert.equal(f.presentation.authoritativeArrival('geffen'),true);assert.equal(f.count('complete'),1);
});
test('media rejection is black fallback, never gameplay failure',async()=>{
  const f=fixture(true);accept(f);await turn();assert.equal(f.count('failure'),0);
  assert.equal(f.presentation.state,'WAIT_FOR_ARRIVAL');assert.equal(f.count('fallback'),1);
  f.presentation.authoritativeArrival('geffen');assert.equal(f.count('complete'),1);
});
test('authority failure cancels media and never reports arrival',async()=>{
  const f=fixture();accept(f);f.presentation.failed(Error('authority timeout'));await turn();
  assert.equal(f.count('complete'),0);assert.equal(f.count('failure'),1);assert.equal(f.presentation.state,'IDLE');
});
test('dispose invalidates in-flight presentation and duplicate arrival',async()=>{
  const f=fixture();accept(f);f.presentation.dispose();await f.end();
  assert.equal(f.presentation.authoritativeArrival('geffen'),false);assert.equal(f.count('complete'),0);
});
test('native Fly ledger projects success only, not rejection', () => {
  assert.equal(NATIVE_COMBAT_EVENT_TYPES.includes('FLY_WING_RELOCATED'), true);
  assert.equal(NATIVE_COMBAT_EVENT_TYPES.includes('FLY_WING_REJECTED'), false);
  assert.equal(nativeLifeEventLine({ eventType: 'FLY_WING_RELOCATED' }),
    'Fly Wing relocated');
  assert.equal(nativeLifeEventLine({ eventType: 'FLY_WING_REJECTED' }), null);
});

test('browser wiring retains authoritative and nonconsumable gates', async () => {
  const source = await readFile('ops/ro-stack/dashboard/app.js', 'utf8');
  assert.match(source, /worldMapTravelPresentation\.preflightAccepted/);
  assert.match(source, /worldMapTravelPresentation\.authoritativeArrival\(arrival\.player\.currentMap/);
  assert.match(source, /Number\(after\.amount\) === Number\(before\?\.amount\)/);
  assert.ok(/if \(confirmed\) \{[\s\S]*?action === 'use' && Number\(before\?\.itemId\) === 601/.test(source),
    'Fly sound follows confirmed item use');
  assert.match(source, /Number\(before\?\.itemId\) === 601/);
  assert.match(source, /!reset \|\| !\/\^Fly Wing relocated\$\//);
  assert.match(source, /worldMapTravelPresentation\?\.dispose\(\)/);
  assert.match(source, /session\.source\.onended = \(\) => settle\('ended'\)/);
  assert.match(source, /session\.audio\.onended = \(\) => settle\('ended'\)/);
  assert.match(source, /session\.source\.loop = loop/);
  assert.match(source, /session\.audio\.loop = loop/);
  assert.match(source, /session\.updateVolume\(\)/);
  assert.match(source, /worldMapTravelPresentation\?\.isTransitionActive\(\)/);
  assert.match(source, /if \(result\.reason === 'ALREADY_ON_TARGET_MAP'\) \{[\s\S]*?preflightRejected\(\)/);
  assert.match(source, /if \(error\?\.code === 'NON_JSON_RESPONSE'\) \{[\s\S]*?preflightRejected\(\)/);
  assert.match(source, /for \(const session of travelCueSessions\.values\(\)\) session\.updateVolume\?\.\(\)/);
  assert.match(source, /session\.gain\.gain\.value = audible\(\) \? volume\(\) : 0/);
  assert.match(source, /session\.audio\.muted = !audible\(\)/);
  assert.match(source, /if \(!worldMapTravelPresentation\?\.isTransitionActive\(\) &&[\s\S]*?audioPrefs\.musicEnabled/);
  assert.match(source, /if \(worldMapTravelPresentation\?\.isTransitionActive\(\)\) return;\s*const bgm/);
  assert.doesNotMatch(source, /playCombatSound\('warp'/);
});
