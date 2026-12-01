// G8L-211 S15 R4: the real sight lane (odin-sight-link.mjs) on the real eye, wired as app.js wires them: the eye's frame ticks the lane
// (sightFrame), the lane hands the view its tick applied to eye.presentSkills, the eye's own sight reads go to link.view. Frames are Native
// sight frames (rift-core). The lane is opened the way Native opens it (state eye:on, then a base); no request leaves (charId 0).
import { createOdinSightLink } from '../../ops/ro-stack/dashboard/odin-sight-link.mjs';

const SERVER = 1_700_000_000_000; // Native's clock: ts = SERVER + the fixture's now, so rift-core's offset is fixed
export const DELAY = 300; // rift-core createTimeline delayMs: an event plays this long after its at

export function laneOn(t, mountWired, scene, { eyeOf = eye => eye } = {}) {
  let h = null, wrapped = null, ss = 0, failing = false;
  const presented = [], eyeReads = [];
  // fail(true): the lane's own tick throws (here: the page's eye accessor) before it reaches any present.
  const eyeAccessor = () => { if (failing) throw new Error('lane down'); return wrapped; };
  const link = createOdinSightLink({ charId: () => 0, viewerToken: () => '', ready: () => false, closeView() {}, changed() {}, notify() {}, trace() {},
    commands: undefined, eye: eyeAccessor, mapCellsFetch: () => Promise.resolve(new Response(new Uint8Array(4), { status: 404 })) });
  t.after(() => link.destroy());
  h = mountWired(t, null, scene, {
    sightActive: () => link.isOpen(),
    sightFrame: tick => link.tick(tick),
    sight: tick => { eyeReads.push(tick); return link.view(tick); },
  });
  // The page's eye as the lane sees it; presentSkills is counted on its way through.
  const eye = h.eye;
  wrapped = eyeOf(Object.assign(Object.create(eye), {
    presentSkills(view, tick) { presented.push({ view, tick }); return eye.presentSkills(view, tick); },
  }));
  const at = () => SERVER + h.now();
  const frame = (k, rest) => link.frame({ v: 1, t: 'sight', cid: 99, aid: 8, epoch: 'skillfx', k, ts: at(), ...rest }, h.now(), '');
  const entity = (id, kd, x, y) => ({ e: 'in', at: at(), id, kd, cls: kd === 'mob' ? 1002 : 0, x, y, dir: 2, st: 0, spd: 100, opt: 0, lv: 7, nm: 'x', src: 'sight' });
  return {
    h, link, presented, eyeReads, at,
    fail(on) { failing = on; },
    open() {
      link.setWanted(true);
      link.state({ eye: { on: true } });
      ss = 0;
      frame('base', { ss: 0, map: 'prt_fild08', self: entity(10, 'pc', 100, 100), why: 'OPEN' });
      frame('ev', { ss: ++ss, ev: [entity(20, 'mob', 102, 101)] });
    },
    ev(...events) { return frame('ev', { ss: ++ss, ev: events.map(event => ({ at: at(), ...event })) }); },
    gap(...events) { ss += 1; return frame('ev', { ss: ++ss, ev: events.map(event => ({ at: at(), ...event })) }); },
    cast: (sk = 271) => ({ e: 'cast', s: 10, t: 20, x: 100, y: 100, sk, ms: 0, el: 0 }),
    unit: (id = 50) => ({ e: 'unit', id, x: 101, y: 100, kind: 127, src: 10, lv: 1 }),
    unitdel: (id = 50) => ({ e: 'unitdel', id }),
  };
}
