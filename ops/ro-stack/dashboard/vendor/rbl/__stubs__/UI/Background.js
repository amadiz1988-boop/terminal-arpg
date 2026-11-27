// G8L-211 B1 hand shell for UI/Background.js: the eye has its own transition, so Legacy's loading-screen callbacks
// (MapRenderer.setMap, onMapComplete) run immediately. Every other method is a no-op.
import { stub } from '../_stub.js';
const rest = stub('UI/Background.js');
const own = { setLoading(cb) { cb?.(); }, remove(cb) { cb?.(); } };
const Background = new Proxy(own, { get: (o, k) => (k in o ? o[k] : rest[k]) });
export default Background;
