// G8L-211 K8 test oracle: roBrowserLegacy 00018f7's REAL Renderer/Camera.js, run whole as a module from the pinned verbatim fixture
// (scripts/fixtures/rbl-camera-00018f7, every blob checked; gl-matrix from scripts/fixtures/rbl-ground-00018f7, checked against its own pins).
// Stubs are leaves only: Configs.get answers its default, DB.isIndoor false, the mouse / keys / events / session are empty, and
// Preferences/Camera.js is one object the test sets (the real file's default is read from its pinned text: legacyPreferenceDefaults).
// The chain a frame takes in Legacy: MapEngine.js:697-698 setTarget + init after a map loads; every frame MapRenderer.js:326 Camera.update(tick).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

const CAMERA = new URL('../fixtures/rbl-camera-00018f7/', import.meta.url);
const GROUND = new URL('../fixtures/rbl-ground-00018f7/', import.meta.url);
const text = new Map();
function pin(root, wanted) {
  const meta = JSON.parse(readFileSync(new URL('SOURCE.json', root), 'utf8'));
  if (meta.sha !== '00018f7458da9a43a2cfddd47c85891bcf3537c3') throw Error(`Legacy fixture at another sha: ${root.href}`);
  for (const path of wanted ?? Object.keys(meta.blobs)) {
    const bytes = readFileSync(new URL(path, root)), blob = meta.blobs[path];
    if (!blob || createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex') !== blob) throw Error(`Legacy fixture drift: ${path}`);
    text.set(new URL(path, root).href, bytes.toString('utf8'));
  }
}
pin(CAMERA);
pin(GROUND, ['Utils/gl-matrix.js', 'Vendors/gl-matrix.js']);

// The one preferences object Camera.js reads (Preferences.smooth at update, :503); the test sets it.
const PREFS = Symbol.for('g211.rblCamera.preferences');
globalThis[PREFS] = { smooth: true, zoom: 125 };
const leaf = source => ({ url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true });
const LEAVES = {
  'Preferences/Camera.js': `export default globalThis[Symbol.for('g211.rblCamera.preferences')];`,
  'Core/Configs.js': 'export default { get: (key, fallback) => fallback };',
  'DB/DBManager.js': 'export default { isIndoor: () => false };',
  'Renderer/MapRenderer.js': "export default { currentMap: '' };", // Camera.init's deferred zoom lookup (:295-304)
};
const ours = url => url.startsWith(CAMERA.href) || url.startsWith(GROUND.href);
// Stays registered: Camera.init imports Renderer/MapRenderer.js on every call (:295). It only answers for the two fixture roots.
registerHooks({
  resolve(specifier, context, next) {
    if (!context.parentURL || !ours(context.parentURL)) return next(specifier, context);
    if (specifier === 'Utils/gl-matrix.js' || specifier === 'Vendors/gl-matrix.js') return { url: new URL(specifier, GROUND).href, shortCircuit: true };
    if (specifier in LEAVES) return leaf(LEAVES[specifier]);
    return leaf('export default {};');
  },
  load(url, context, next) {
    if (!text.has(url)) return next(url, context);
    return { format: 'module', source: text.get(url), shortCircuit: true };
  },
});
const { default: Camera } = await import(new URL('Renderer/Camera.js', CAMERA).href);

// Preferences/Camera.js:17-23 Preferences.get('Camera', { smooth: true, zoom: 125.0 }, 1.1): the defaults, read from the pinned text.
export function legacyPreferenceDefaults() {
  const source = text.get(new URL('Preferences/Camera.js', CAMERA).href);
  const match = /Preferences\.get\(\s*'Camera',\s*\{\s*smooth:\s*(true|false),/.exec(source);
  if (!match) throw Error('Preferences/Camera.js default not found');
  return { smooth: match[1] === 'true' };
}
// Legacy's camera driven like MapEngine.js:697-698 and MapRenderer.js:326. Camera.position holds -x, -y (Camera.js:280-282, :504-505).
// init(x, y, tick): setTarget + init, then lastTick = tick (init takes Date.now(), the clock Renderer.js:395 ticks with; here the test's clock).
export function legacyCamera() {
  const target = { position: [0, 0, 0] };
  return {
    init(x, y, tick, smooth = true) {
      globalThis[PREFS].smooth = smooth;
      target.position[0] = x; target.position[1] = y; target.position[2] = 0;
      Camera.quakes.length = 0;
      Camera.setTarget(target); Camera.init(); Camera.lastTick = tick;
    },
    update(x, y, tick) { target.position[0] = x; target.position[1] = y; Camera.update(tick); },
    // One whole Legacy frame: MapRenderer.js:326 Camera.update(tick) toward the target as it stands, then :394 EntityManager.render,
    // whose EntityRender.js:120 walkProcess moves the entity to this frame's (x, y). The camera of frame N follows frame N-1's position.
    frame(x, y, tick) { Camera.update(tick); target.position[0] = x; target.position[1] = y; },
    get x() { return -Camera.position[0]; },
    get y() { return -Camera.position[1]; },
  };
}
