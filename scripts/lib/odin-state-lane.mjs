// G8L-211 S16-B test lane: the sight lane as odin-sight-link builds it (createTimeline({ states }), tick = due, view, present) and a fake eye
// that records what the states hand it. Shared by test-g211-odin-state-draw.mjs and test-g211-odin-state-draw-life.mjs.
import '../../ops/ro-stack/dashboard/odin-ground.js';
import { createTimeline } from '../../ops/ro-stack/dashboard/rift-viewer/rift-core.js';
import { createSightStates } from '../../ops/ro-stack/dashboard/odin-sight-states.mjs';

export function lane({ selfLv = () => 50, eye = fakeEye() } = {}) {
  let level = selfLv;
  const states = createSightStates({ selfLv: () => level() });
  const tl = createTimeline({ delayMs: 0, states });
  let ss = 0, at = 1000;
  const unit = (id, kd, extra = {}) => ({ e: 'in', at, id, kd, cls: kd === 'mob' ? 1002 : 0, x: 100 + (id % 7), y: 100, dir: 2, st: 0, spd: 150, opt: 0, lv: 7, src: 'sight', ...extra });
  const frame = (k, rest) => tl.ingest({ v: 1, t: 'sight', cid: 9, aid: 3, epoch: 'e', k, ts: at, ...rest }, at);
  const h = {
    tl, states, eye, unit,
    base(extra = {}) { ss = 0; frame('base', { ss: 0, map: 'prt_fild08', self: unit(10, 'pc', extra) }); },
    ev(...ev) { frame('ev', { ss: ++ss, ev: ev.map(event => ({ at, ...event })) }); },
    end() { frame('end', { ss: ++ss, why: 'CLOSE' }); },
    // link.tick: the lane's due and view, then the states of this tick go to the eye
    tick(t = at) { tl.due(t); const view = tl.view(t); states.present(eye, t, view); return view; },
    cue: (id, t = at) => tl.view(t).entities.find(entity => entity.id === id)?.cue,
    setLevel(fn) { level = fn; },
    get at() { return at; }, set at(value) { at = value; },
  };
  return h;
}
export function fakeEye() {
  let era = 0, token = 0;
  const calls = [];
  return { calls, bump() { era++; },
    fxEra: () => era,
    effect(id, entity, tick, related, last) {
      calls.push(['effect', id, entity, tick, last === undefined ? null : last]);
      return last === undefined ? 1 : { count: 1, token: ++token };
    },
    stop(t) { calls.push(['stop', t]); return 1; },
    sound(file, entity, tick) { calls.push(['sound', file, entity, tick]); },
    of: kind => calls.filter(call => call[0] === kind),
  };
}
export const effects = (eye, id) => eye.of('effect').filter(call => call[1] === id);
