// G8L-211 web-perf-bisect r8 (中控 12/10; R39 warm: a 336 ms task 0.7 s after the reveal): Legacy's map textures - Models.js:127, Water.js:103,
// through WebGL.texture (Utils/WebGL.js:187) - load after the map's own load, each image decoded, its magenta taken out (Utils/Texture.js:56-75) and
// uploaded as it comes; upstream's onMapComplete does not wait for them (Renderer/MapRenderer.js:630-650; runs/r8: two batches 1.3 s apart, the
// last one 1.6 s after the load). A reveal waits for them as for the rest of its first frames' set-up (odin-rbl-stage settled, Background hold).
import Texture from './vendor/rbl/Utils/Texture.js';

const pending = new Set(); // the image loads under way since the last map load
const load = Texture.load;
Texture.load = function trackedLoad(data, done, ...rest) {
  if (typeof data !== 'string') return load.call(this, data, done, ...rest); // nothing, or a TGA buffer: answered at once
  const one = {};
  pending.add(one);
  return load.call(this, data, function loaded(...args) { pending.delete(one); return done.apply(this, args); }, ...rest);
};
export const texturesLoading = () => pending.size > 0;
// A map load starts (MapRenderer.setMap): an image that never came (Texture.load has no onerror) holds no later map's reveal; its hold's max bounds this one.
export function texturesReset() { pending.clear(); }
