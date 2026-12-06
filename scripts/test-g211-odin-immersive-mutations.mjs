// G8L-211 沉浸模式 第一期: every decision of ops/ro-stack/dashboard/odin-immersive.mjs, mutated in memory (no file is written: the mutant is
// imported from a data: URL; the module has no imports), must be killed by the rules table (scripts/lib/odin-immersive-rules.mjs,
// the public entry createImmersive). One mutant per judgement, comparison or guard: a changed condition or a deleted statement (LESSONS M36).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { RULES } from './lib/odin-immersive-rules.mjs';

const SOURCE = readFileSync(join(import.meta.dirname, '../ops/ro-stack/dashboard/odin-immersive.mjs'), 'utf8').replaceAll('\r\n', '\n');
const load = source => import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
// The first rule that fails on this module (an assertion, or the director throwing where the real one does not); null: none, the mutant survived.
function verdict(mod) {
  for (const [name, rule] of RULES) {
    try { rule(mod); } catch (error) { return `${name}${error instanceof assert.AssertionError ? '' : ` (threw ${error?.name})`}`; }
  }
  return null;
}

// [id, the source text (exactly once in the file), its mutant]
const MUTANTS = [
  // damp
  ['damp: no speed ceiling', 'state[key] = from + clamp((change + temp) * decay - change, -max * dt, max * dt);', 'state[key] = from + (change + temp) * decay - change;'],
  // limits / held
  ['limits: landscape never', 'aspect() > 1 ? LIMITS.landscape : LIMITS.portrait', 'aspect() > 9 ? LIMITS.landscape : LIMITS.portrait'],
  ['limits: landscape always', 'aspect() > 1 ? LIMITS.landscape : LIMITS.portrait', 'aspect() > 0 ? LIMITS.landscape : LIMITS.portrait'],
  ['held: a row\'s own min ignored', 'tick < shotAt + (shot.min ?? LIMITS.minShotMs)', 'tick < shotAt + LIMITS.minShotMs'],
  ['held: never', 'const held = tick => tick < shotAt + (shot.min ?? LIMITS.minShotMs);', 'const held = () => false;'],
  // drawStyle
  ['style: the bag may hold the style on the screen', '.filter(name => name !== style)', '.filter(() => true)'],
  ['style: the bag is refilled at every draw', 'if (!bag.length) bag =', 'bag ='],
  ['style: the draw is not random', 'Math.floor(random() * bag.length)', '0'],
  ['style: the draw is not timed', '    styleAt = tick;\n', ''],
  // pick
  ['pick: variants not taken in turn', '?? -1) + 1) % list.length', '?? -1) + 2) % list.length'],
  // yawOf
  ['yaw: home is 0 indoors too', "if (row.yaw === 'home') return indoor() ? INDOOR.yawHome : 0;", "if (row.yaw === 'home') return 0;"],
  ['yaw: home is -40 outdoors too', "if (row.yaw === 'home') return indoor() ? INDOOR.yawHome : 0;", "if (row.yaw === 'home') return INDOOR.yawHome;"],
  ['yaw: keep turns to the foe', "if (row.yaw === 'keep' || !h || !f || dist(h, f) < 0.01) return pose.yaw;", 'if (!h || !f || dist(h, f) < 0.01) return pose.yaw;'],
  ['yaw: a foe on the hero\'s cell turns the view', "if (row.yaw === 'keep' || !h || !f || dist(h, f) < 0.01) return pose.yaw;", "if (row.yaw === 'keep' || !h || !f) return pose.yaw;"],
  ['yaw: behind is side', "if (row.yaw === 'behind' || tall(h, f)) return facing + off;", 'if (tall(h, f)) return facing + off;'],
  ['yaw: tall panel never lays the line up', "if (row.yaw === 'behind' || tall(h, f)) return facing + off;", "if (row.yaw === 'behind') return facing + off;"],
  ['yaw: the far side is taken', 'facing - 90)) ? 1 : -1;', 'facing - 90)) ? -1 : 1;'],
  ['tall: any distance', 'aspect() < 1 && dist(h, f) > TALL_FAR;', 'aspect() < 1;'],
  ['tall: landscape too', 'aspect() < 1 && dist(h, f) > TALL_FAR;', 'dist(h, f) > TALL_FAR;'],
  // cutNow
  ['cut: no ration per 10 s', 'return cuts.length < LIMITS.cutsPer10s;', 'return true;'],
  ['start: reduced motion is not still', 'const still = reduced(); // 減少動態', 'const still = false; // 減少動態'],
  ['cut: the ration never comes back', '    while (cuts.length && cuts[0] < tick - 10000) cuts.shift();\n', ''],
  // fit
  ['fit: a row without lean is widened', 'if (!row.lean || !h || !f || dist(h, f) > FOE_FAR || tall(h, f)) return row.z;', 'if (!h || !f || dist(h, f) > FOE_FAR || tall(h, f)) return row.z;'],
  ['fit: a foe let go still widens', 'if (!row.lean || !h || !f || dist(h, f) > FOE_FAR || tall(h, f)) return row.z;', 'if (!row.lean || !h || !f || tall(h, f)) return row.z;'],
  ['fit: laid up the screen still widens', 'if (!row.lean || !h || !f || dist(h, f) > FOE_FAR || tall(h, f)) return row.z;', 'if (!row.lean || !h || !f || dist(h, f) > FOE_FAR) return row.z;'],
  ['fit: never widens', 'return Math.max(row.z, (dist(h, f) + 3) / (0.1317 * Math.min(aspect(), 1.6)));', 'return row.z;'],
  ['fit: the wide panel is not capped', '(0.1317 * Math.min(aspect(), 1.6))', '(0.1317 * aspect())'],
  // start
  ['start: an insert under reduced motion', 'if (row.insert && (reduced() || !cutNow(tick))) return false;', 'if (row.insert && !cutNow(tick)) return false;'],
  ['start: an insert with no cut left', 'if (row.insert && (reduced() || !cutNow(tick))) return false;', 'if (row.insert && reduced()) return false;'],
  ['start: a world cut is a move', 'let cut = world || (row.via', 'let cut = (row.via'],
  ['start: every row cuts', "(row.via === 'cut' && !still && cutNow(tick)", '(!still && cutNow(tick)'],
  ['start: reduced motion cuts', "(row.via === 'cut' && !still && cutNow(tick)", "(row.via === 'cut' && cutNow(tick)"],
  ['start: a cut without ration', "(row.via === 'cut' && !still && cutNow(tick)", "(row.via === 'cut' && !still"],
  ['start: 30 degree rule, turn ignored', '(Math.abs(turn) >= LIMITS.cutYaw || Math.abs(goal.zoom', '(Math.abs(goal.zoom'],
  ['start: 30 degree rule, zoom ignored', 'Math.abs(turn) >= LIMITS.cutYaw || Math.abs(goal.zoom - pose.zoom) / pose.zoom >= LIMITS.cutZoom)', 'Math.abs(turn) >= LIMITS.cutYaw)'],
  ['start: 30 degree rule off', '&& (Math.abs(turn) >= LIMITS.cutYaw || Math.abs(goal.zoom - pose.zoom) / pose.zoom >= LIMITS.cutZoom));', ');'],
  ['start: whip pan allowed', 'if (!cut && Math.abs(turn) > limits().panMax) {', 'if (false) {'],
  ['start: a far turn never becomes a cut', '      if (!still && cutNow(tick)) cut = true;\n      else {', '      {'],
  ['start: a far turn cuts under reduced motion', 'if (!still && cutNow(tick)) cut = true;', 'if (cutNow(tick)) cut = true;'],
  ['start: a far turn cuts without ration', 'if (!still && cutNow(tick)) cut = true;', 'if (!still) cut = true;'],
  ['start: the demoted turn is kept', 'else { yaw = pose.yaw; counts.demoted++; }', 'else { counts.demoted++; }'],
  ['start: a world cut spends the ration', 'if (world) counts.forced++; else cuts.push(tick);', 'cuts.push(tick);'],
  ['start: a rationed cut is not counted', 'if (world) counts.forced++; else cuts.push(tick);', 'if (world) counts.forced++;'],
  ['start: a cut does not land the height', 'pose.yaw = goal.yaw; pose.pitch = goal.pitch; pose.zoom = goal.zoom; pose.cut = true;', 'pose.yaw = goal.yaw; pose.zoom = goal.zoom; pose.cut = true;'],
  ['start: a cut keeps its speed', "      Object.assign(pose.v, { yaw: 0, pitch: 0, zoom: 0, ox: 0, oy: 0 });\n    }\n    return true;", '    }\n    return true;'],
  // want
  ['want: a beat with no row takes the pending slot', '    if (!rows(name)) return;\n', ''],
  ['want: a world cut keeps what waited', 'if (Object.hasOwn(AT_ONCE, name)) { pending = null; start(', 'if (Object.hasOwn(AT_ONCE, name)) { start('],
  ['want: death is a cut', 'start(name, tick, AT_ONCE[name]); return; }', 'start(name, tick, true); return; }'],
  ['want: a teleport is a move', 'start(name, tick, AT_ONCE[name]); return; }', 'start(name, tick, false); return; }'],
  ['want: no hold', '    if (busy(name, tick)) {\n      if (pending) counts.merged++;', '    if (false) {\n      if (pending) counts.merged++;'],
  ['want: 開戰 waits for a calm hold (R7)', '    if (busy(name, tick)) {\n      if (pending) counts.merged++;', '    if (held(tick)) {\n      if (pending) counts.merged++;'],
  ['busy: any beat takes a calm shot\'s screen', 'held(tick) && !(OPENS.has(name) && CALM.has(beat))', 'held(tick) && !CALM.has(beat)'],
  ['busy: 開戰 takes any shot\'s screen', 'held(tick) && !(OPENS.has(name) && CALM.has(beat))', 'held(tick) && !OPENS.has(name)'],
  ['opens: a cast waits for a calm hold', "OPENS = new Set(['engage', 'castPush'])", "OPENS = new Set(['engage'])"],
  ['opens: 開戰 waits for a calm hold', "OPENS = new Set(['engage', 'castPush'])", "OPENS = new Set(['castPush'])"],
  ['calm: patrol is not calm', "new Set(['patrol', 'rest', 'travel'])", "new Set(['rest', 'travel'])"],
  ['calm: rest is not calm', "new Set(['patrol', 'rest', 'travel'])", "new Set(['patrol', 'travel'])"],
  ['calm: travel is not calm', "new Set(['patrol', 'rest', 'travel'])", "new Set(['patrol', 'rest'])"],
  ['want: the latest beat wins the slot', 'if (!pending || RANK[name] >= RANK[pending.name]) pending', 'if (true) pending'],
  ['want: an equal rank does not replace', 'RANK[name] >= RANK[pending.name]', 'RANK[name] > RANK[pending.name]'],
  ['want: merged not counted', '      if (pending) counts.merged++;\n', ''],
  // signature
  ['signature: inside a hold', "if (busy('engage', tick) || tick < lastSignature + LIMITS.signatureGapMs || !start(name, tick)) return false;", 'if (tick < lastSignature + LIMITS.signatureGapMs || !start(name, tick)) return false;'],
  ['signature: no gap', "if (busy('engage', tick) || tick < lastSignature + LIMITS.signatureGapMs || !start(name, tick)) return false;", "if (busy('engage', tick) || !start(name, tick)) return false;"],
  ['signature: gap not timed', '    lastSignature = tick;\n', ''],
  ['signature: a gun draws as a bow', "gun: 'gunFront'", "gun: 'bowFront'"],
  // set
  ['set: on while on starts again', '      if (Boolean(value) === on) return;\n', ''],
  ['set: off with no hero', 'if (!on) { if (hero()) camera.setTarget(hero()); return; }', 'if (!on) { camera.setTarget(hero()); return; }'],
  ['set: off keeps the look point', 'if (!on) { if (hero()) camera.setTarget(hero()); return; }', 'if (!on) return;'],
  ['set: on starts from a default turn', 'Object.assign(pose, { yaw: camera.angleFinal[1], pitch', 'Object.assign(pose, { yaw: 0, pitch'],
  ['set: on starts from a default zoom', 'zoom: camera.zoomFinal, ox: 0, oy: 0, cut: false });', 'zoom: 125, ox: 0, oy: 0, cut: false });'],
  ['set: on keeps the last session\'s death', 'attackers = new Map(); dead = resting = false; pending = null; lastHit = -1e9; travelUntil = 0;\n      drawStyle', 'attackers = new Map(); pending = null; lastHit = -1e9; travelUntil = 0;\n      drawStyle'],
  ['set: on keeps a finger\'s hold', 'lastTick = tick; holdUntil = 0; foe = null;', 'lastTick = tick; foe = null;'],
  ['set: the first beat waits for a hold', '      shotAt = tick - LIMITS.minShotMs; // switching on', '      // switching on'],
  // map
  ['map: read while off', '      if (!on) return;\n      foe = null; attackers', '      foe = null; attackers'],
  ['map: the fight goes along through a teleport', '      foe = null; attackers = new Map(); dead = resting = false; lastHit = -1e9; travelUntil = 0;\n      if (!teleport', '      if (!teleport'],
  ['map: another map keeps the style inside 45 s', 'if (!teleport || tick - styleAt >= LIMITS.styleMinMs) drawStyle(tick);', 'if (tick - styleAt >= LIMITS.styleMinMs) drawStyle(tick);'],
  ['map: a teleport never changes the style', 'if (!teleport || tick - styleAt >= LIMITS.styleMinMs) drawStyle(tick);', 'if (!teleport) drawStyle(tick);'],
  ['map: every teleport changes the style', 'if (!teleport || tick - styleAt >= LIMITS.styleMinMs) drawStyle(tick);', 'drawStyle(tick);'],
  ['map: a teleport is an arrival', "want(teleport ? 'teleport' : 'arrive', tick);", "want('arrive', tick);"],
  ['map: an arrival is a teleport', "want(teleport ? 'teleport' : 'arrive', tick);", "want('teleport', tick);"],
  // event
  ['event: read while off', '      if (!on) return;\n      const self = selfId();', '      const self = selfId();'],
  ['event: a dead attacker still counts', "      if (event.e === 'out') attackers.delete(event.id);\n", ''],
  ['event: a pickup is a blow', "if (event.e === 'act' && event.ty >= PICKUP && event.ty <= STAND) {", "if (event.e === 'act' && event.ty > PICKUP && event.ty <= STAND) {"],
  ['event: standing up is a blow', "if (event.e === 'act' && event.ty >= PICKUP && event.ty <= STAND) {", "if (event.e === 'act' && event.ty >= PICKUP && event.ty < STAND) {"],
  ['event: a skill of type 1-3 is no blow', "if (event.e === 'act' && event.ty >= PICKUP && event.ty <= STAND) {", 'if (event.ty >= PICKUP && event.ty <= STAND) {'],
  ['event: another one sitting is the rest', 'if (mine) resting = event.ty === SIT;', 'resting = event.ty === SIT;'],
  ['event: standing up is the rest', 'resting = event.ty === SIT;', 'resting = true;'],
  ['event: others\' fights and self skills', '        if (mine === atMe) return;', '        if (!mine && !atMe) return;'],
  ['event: a fight after a quiet spell is not new', 'fresh = tick - lastHit > COMBAT_QUIET_MS;', 'fresh = false;'],
  ['event: a blow does not end the rest', 'lastHit = tick; resting = false;', 'lastHit = tick;'],
  ['event: a blow is not a fight', 'lastHit = tick; resting = false;', 'resting = false;'],
  ['event: a waiting cast push outlives its release', "        if (mine && pending?.name === 'castPush') pending = null;", ''],
  ['event: a monster\'s blow drops the waiting cast push', "if (mine && pending?.name === 'castPush') pending = null;", "if (pending?.name === 'castPush') pending = null;"],
  ['event: a monster\'s skill releases the cast', "if (mine && event.e === 'skl' && shot.id === 'cast-push') {", "if (event.e === 'skl' && shot.id === 'cast-push') {"],
  ['event: a plain blow releases the cast', "if (mine && event.e === 'skl' && shot.id === 'cast-push') {", "if (mine && shot.id === 'cast-push') {"],
  ['event: a skill is a release with no cast on the screen', "if (mine && event.e === 'skl' && shot.id === 'cast-push') {", "if (mine && event.e === 'skl') {"],
  ['event: the hero\'s blow makes an attacker', 'if (atMe) attackers.set(other, tick);', 'attackers.set(other, tick);'],
  ['event: no attackers', '        if (atMe) attackers.set(other, tick);\n', ''],
  ['event: a swarm retargets', "const swarmed = mood === 'swarm';", 'const swarmed = false;'],
  ['event: new foe, quiet spell ignored', 'if (fresh || !at(foe) || (mine && other !== foe)) {', 'if (!at(foe) || (mine && other !== foe)) {'],
  ['event: new foe, a vanished foe ignored', 'if (fresh || !at(foe) || (mine && other !== foe)) {', 'if (fresh || (mine && other !== foe)) {'],
  ['event: new foe, the hero\'s new target ignored', 'if (fresh || !at(foe) || (mine && other !== foe)) {', 'if (fresh || !at(foe)) {'],
  ['event: another monster\'s blow retargets', '(mine && other !== foe)) {', '(other !== foe)) {'],
  ['event: being hit draws the bow', 'if (!swarmed && !(mine && signature(tick))) want(', 'if (!swarmed && !signature(tick)) want('],
  ['event: no signature', 'if (!swarmed && !(mine && signature(tick))) want(', 'if (!swarmed) want('],
  ['event: the hero\'s blow is an exchange', "} else if (!swarmed && atMe && other === foe) want('exchange', tick);", "} else if (!swarmed && other === foe) want('exchange', tick);"],
  ['event: a monster\'s critical is the hero\'s', "if (!swarmed && mine && event.ty === CRIT) want('crit', tick);", "if (!swarmed && event.ty === CRIT) want('crit', tick);"],
  ['event: every blow is a critical', "if (!swarmed && mine && event.ty === CRIT) want('crit', tick);", "if (!swarmed && mine) want('crit', tick);"],
  ['event: any leaving of the hero is death', "event.id === self && event.why === DEAD) { dead = true;", "event.id === self) { dead = true;"],
  ['event: a monster\'s death is the hero\'s', "} else if (event.e === 'out' && event.id === self && event.why === DEAD) {", "} else if (event.e === 'out' && event.why === DEAD) {"],
  ['event: death not kept', "{ dead = true; want('death', tick); }", "{ want('death', tick); }"],
  ['event: a foe walking away is a kill', "        if (event.why === DEAD) want('kill', tick);", "        want('kill', tick);"],
  ['event: any monster\'s death is the kill', "else if (event.e === 'out' && event.id === foe) {", "else if (event.e === 'out') {"],
  ['event: the foe is kept after it left', "        foe = null;\n        if (event.why === DEAD)", '        if (event.why === DEAD)'],
  ['event: a monster\'s cast', "event.e === 'cast' && event.s === self && event.ms >= CAST_MIN_MS", "event.e === 'cast' && event.ms >= CAST_MIN_MS"],
  ['event: a short cast', "event.e === 'cast' && event.s === self && event.ms >= CAST_MIN_MS", "event.e === 'cast' && event.s === self"],
  ['event: a 1 s cast is too short', 'event.ms >= CAST_MIN_MS', 'event.ms > CAST_MIN_MS'],
  ['event: a cast on oneself makes oneself the foe', 'if (event.t && event.t !== self) foe = event.t;', 'if (event.t) foe = event.t;'],
  ['event: a ground cast (no target) drops the foe', 'if (event.t && event.t !== self) foe = event.t;', 'if (event.t !== self) foe = event.t;'],
  ['event: a cast is not the fight', "        lastHit = tick + event.ms;\n", ''],
  ['event: another one\'s ground spell is the release', "event.e === 'gnd' && event.s === self && shot.id === 'cast-push'", "event.e === 'gnd' && shot.id === 'cast-push'"],
  ['event: a ground spell with no cast on the screen', "event.e === 'gnd' && event.s === self && shot.id === 'cast-push'", "event.e === 'gnd' && event.s === self"],
  ['event: another one\'s walk is the travel or a lock', "event.e === 'mv' && event.id === self) {", "event.e === 'mv') {"],
  ['lock: none (R7)', '        if (lock && (tick - lastHit > COMBAT_QUIET_MS || lock !== foe)) {', '        if (false) {'],
  ['lock: the dead lock on', 'lock = h && !dead ? mobNear(', 'lock = h ? mobNear('],
  ['lock: the walk is read as client cells', 'mobNear(h[0] + event.tx - event.fx, h[1] + event.ty - event.fy, LOCK_CELLS)', 'mobNear(event.tx, event.ty, LOCK_CELLS)'],
  ['lock: any distance', 'event.ty - event.fy, LOCK_CELLS)', 'event.ty - event.fy, 99)'],
  ['lock: the same foe in a fight locks again', '(tick - lastHit > COMBAT_QUIET_MS || lock !== foe)', '(true)'],
  ['lock: the same foe after a quiet spell is no lock', '(tick - lastHit > COMBAT_QUIET_MS || lock !== foe)', '(lock !== foe)'],
  ['lock: the foe is not set', '          foe = lock; lastHit = tick;\n', '          lastHit = tick;\n'],
  ['lock: not a fight', '          foe = lock; lastHit = tick;\n', '          foe = lock;\n'],
  ['lock: a swarm retargets', "if (mood !== 'swarm' && !signature(tick)) want('engage', tick);", "if (!signature(tick)) want('engage', tick);"],
  ['lock: no signature', "if (mood !== 'swarm' && !signature(tick)) want('engage', tick);", "if (mood !== 'swarm') want('engage', tick);"],
  ['lock: no shot', "if (mood !== 'swarm' && !signature(tick)) want('engage', tick);", '{}'],
  ['event: a short walk is the travel', '>= TRAVEL_CELLS) travelUntil', '>= 0) travelUntil'],
  ['event: 12 cells is not yet the travel', '>= TRAVEL_CELLS) travelUntil', '> TRAVEL_CELLS) travelUntil'],
  // frame
  ['frame: a long gap is one long step', 'const dt = clamp((tick - lastTick) / 1000, 0, 0.1);', 'const dt = (tick - lastTick) / 1000;'],
  ['frame: runs while off', 'if (!on || !h) return;', 'if (!h) return;'],
  ['frame: no hero', 'if (!on || !h) return;', 'if (!on) return;'],
  ['frame: the finger is not waited for', 'if (tick < holdUntil) {', 'if (false) {'],
  ['frame: an insert outlives the finger', "        if (shot.insert) { shot = rows('patrol')[0]; beat = 'patrol'; }\n", ''],
  ['frame: the player\'s turn is forgotten', 'pose.yaw = goal.yaw = camera.angleFinal[1]; pose.zoom', 'pose.zoom'],
  ['frame: the player\'s zoom is forgotten', 'pose.zoom = goal.zoom = camera.zoomFinal; pose.pitch', 'pose.pitch'],
  ['frame: the fight is over at once', 'const fighting = tick - lastHit <= COMBAT_QUIET_MS;', 'const fighting = false;'],
  ['frame: attackers never forgotten', '      for (const [id, seen] of attackers) if (tick - seen > SWARM_WINDOW_MS) attackers.delete(id);\n', ''],
  ['frame: two attackers are a swarm', 'attackers.size >= SWARM', 'attackers.size >= SWARM - 1'],
  ['frame: three attackers are not yet a swarm', 'attackers.size >= SWARM', 'attackers.size > SWARM'],
  ['frame: death is not a mood', "mood = dead ? 'death' : attackers", 'mood = attackers'],
  ['frame: rest is not a mood', "fighting ? 'fight' : resting ? 'rest' : tick", "fighting ? 'fight' : tick"],
  ['frame: travel is not a mood', "tick < travelUntil ? 'travel' : 'patrol'", "'patrol'"],
  ['frame: the style changes in a fight after 3 minutes', "if (mood === 'patrol' && tick - styleAt >= LIMITS.styleMaxMs && !held(tick)) {", 'if (tick - styleAt >= LIMITS.styleMaxMs && !held(tick)) {'],
  ['frame: the style never changes by time', "if (mood === 'patrol' && tick - styleAt >= LIMITS.styleMaxMs && !held(tick)) {", 'if (false) {'],
  ['frame: the style changes at any calm moment', "if (mood === 'patrol' && tick - styleAt >= LIMITS.styleMaxMs && !held(tick)) {", "if (mood === 'patrol' && !held(tick)) {"],
  ['frame: the style changes inside a hold', "if (mood === 'patrol' && tick - styleAt >= LIMITS.styleMaxMs && !held(tick)) {", "if (mood === 'patrol' && tick - styleAt >= LIMITS.styleMaxMs) {"],
  ['frame: an insert never ends', 'if (tick >= shotAt + shot.max) {', 'if (false) {'],
  ['frame: an insert ends at once', 'if (tick >= shotAt + shot.max) {', 'if (shot.insert) {'],
  ['frame: what waited in an insert is lost', 'if (!(waiting && RANK[waiting.name] >= RANK.kill && start(waiting.name, tick, true))) start(shot.then, tick, true);', 'start(shot.then, tick, true);'],
  ['frame: any beat that waited in an insert goes first', 'if (!(waiting && RANK[waiting.name] >= RANK.kill && start(', 'if (!(waiting && start('],
  ['frame: a stale beat is shown', "if (tick - asked <= LIMITS.pendingTtlMs || name === 'engage') start(name, tick); else counts.dropped++;", 'start(name, tick);'],
  ['frame: a fight still on is stale', "if (tick - asked <= LIMITS.pendingTtlMs || name === 'engage') start(", 'if (tick - asked <= LIMITS.pendingTtlMs) start('],
  ['frame: only an engage is ever shown late', "if (tick - asked <= LIMITS.pendingTtlMs || name === 'engage') start(", "if (name === 'engage') start("],
  ['frame: the mood never takes the screen', '        } else if (beat !== mood) start(mood, tick);', '        }'],
  ['frame: the mood starts again every frame', '        } else if (beat !== mood) start(mood, tick);', '        } else start(mood, tick);'],
  ['frame: no drift', '      if (shot.drift) goal.yaw += shot.drift * dt;\n', ''],
  ['frame: a push in has no end', 'shot.push ? Math.max(shot.pz, goal.zoom - shot.push * dt) : fit(shot)', 'shot.push ? goal.zoom - shot.push * dt : fit(shot)'],
  ['frame: no push', 'goal.zoom = shot.push ? Math.max(shot.pz, goal.zoom - shot.push * dt) : fit(shot);', 'goal.zoom = fit(shot);'],
  ['frame: a foe let go still pulls the look point', 'near = f && dist(p, f) <= FOE_FAR;', 'near = f;'],
  ['frame: a cut does not land the look point', '      if (pose.cut) { pose.ox = gx; pose.oy = gy; } // a cut lands whole\n      else {', '      {'],
  ['frame: reduced motion turns', "damp(pose, 'yaw', goal.yaw, still ? 0 : limit.yaw, dt);", "damp(pose, 'yaw', goal.yaw, limit.yaw, dt);"],
  ['frame: reduced motion changes height', "damp(pose, 'pitch', goal.pitch, still ? 0 : limit.pitch, dt);", "damp(pose, 'pitch', goal.pitch, limit.pitch, dt);"],
  ['frame: indoor bounds outdoors', '      if (indoor()) {', '      if (true) {'],
  ['frame: no indoor bounds', '      if (indoor()) {', '      if (false) {'],
  ['frame: no indoor height bound', '        pose.pitch = clamp(pose.pitch, INDOOR.pitchMin, INDOOR.pitchMax);\n', ''],
  ['frame: no indoor zoom bound', '        pose.zoom = Math.min(pose.zoom, INDOOR.zoomMax);\n', ''],
  ['frame: no indoor turn bound', '        pose.yaw = clamp(pose.yaw, INDOOR.yawMin, INDOOR.yawMax);\n', ''],
  ['frame: no wrap past +180', 'const wrap = pose.yaw > 180 ? -360 : pose.yaw < -180 ? 360 : 0;', 'const wrap = pose.yaw < -180 ? 360 : 0;'],
  ['frame: no wrap past -180', 'const wrap = pose.yaw > 180 ? -360 : pose.yaw < -180 ? 360 : 0;', 'const wrap = pose.yaw > 180 ? -360 : 0;'],
  ['frame: Legacy\'s angle does not wrap along', 'if (wrap) { pose.yaw += wrap; goal.yaw += wrap; camera.angle[1] += wrap; }', 'if (wrap) { pose.yaw += wrap; goal.yaw += wrap; }'],
  ['frame: the goal does not wrap along', 'if (wrap) { pose.yaw += wrap; goal.yaw += wrap; camera.angle[1] += wrap; }', 'if (wrap) { pose.yaw += wrap; camera.angle[1] += wrap; }'],
  ['frame: the look point is never the target', '      if (camera.target !== look) camera.setTarget(look);\n', ''],
  ['frame: a cut eases', '      if (pose.cut) { // a cut: Legacy', '      if (false) { // a cut: Legacy'],
  ['frame: a cut eases its turn', 'camera.angle[0] = pose.pitch; camera.angle[1] = pose.yaw; camera.zoom = pose.zoom;', 'camera.angle[0] = pose.pitch; camera.zoom = pose.zoom;'],
  ['frame: a cut eases its place', '        camera.position[0] = -look.position[0]; camera.position[1] = -look.position[1]; camera.position[2] = look.position[2];\n', ''],
  ['frame: every later frame is a cut', '        pose.cut = false;\n', ''],
];

void test('baseline: the rules table is green on the real source, read as the mutants are', async () => {
  assert.equal(verdict(await load(SOURCE)), null);
});

void test(`all ${MUTANTS.length} mutants of odin-immersive.mjs are killed by the rules`, { timeout: 600000 }, async t => {
  const bad = [];
  for (const [id, from, to] of MUTANTS) {
    assert.equal(SOURCE.split(from).length, 2, `mutant anchor must be in the source exactly once: ${id}`);
    const killer = verdict(await load(SOURCE.replace(from, () => to)));
    t.diagnostic(`${killer === null ? 'SURVIVED' : 'KILLED'} ${id}${killer ? ` <- ${killer.slice(0, 160)}` : ''}`);
    if (killer === null) bad.push(id);
  }
  assert.deepEqual(bad, []);
});
