// G8L-211 plan B: a wav Legacy cannot get or decode costs nothing but its sound. Legacy's own handling (Audio/SoundManager.js:70-83): a failed load
// or decode is console.warn'd, the sound resolves to null and nothing plays. Two things in the page make that handling fall short here:
//  1. SoundManager gives decodeAudioData both callbacks and wraps it in its own promise (:73), but the browser also rejects the promise decodeAudioData
//     returns, which nobody holds: an unhandled rejection, a page error ("EncodingError: Unable to decode audio data"), once per attempt.
//  2. SoundManager drops a failed sound from its cache "so the next play retries" (:84-89): an ambient sound the tree does not hold asks again every
//     cycle (se_prtbird_05, about every 4 s). A missing sound is the tree's scope, not a hiccup: one request is made per name, then it is known.
// The vendored SoundManager stays as it is: the guard sits on the two browser calls it makes. Browser only.
export function installSoundGuard({ prefix, win = globalThis, warn = console.warn } = {}) {
  if (win.__odinRblSoundGuard) return win.__odinRblSoundGuard;
  const failed = new Set();
  const guard = win.__odinRblSoundGuard = { failed };
  const proto = win.BaseAudioContext?.prototype;
  if (proto?.decodeAudioData) {
    const decode = Reflect.get(proto, 'decodeAudioData');
    proto.decodeAudioData = function guardedDecode(...args) {
      const promise = Reflect.apply(decode, this, args);
      promise?.catch?.(() => {}); // the caller's error callback (or its own promise) has the failure
      return promise;
    };
  }
  const get = Reflect.get(win, 'fetch');
  win.fetch = function guardedGet(input, init) {
    const url = typeof input === 'string' ? input : input?.url;
    if (typeof url !== 'string' || !url.startsWith(prefix)) return Reflect.apply(get, win, [input, init]);
    if (failed.has(url)) return Promise.reject(new Error(`sound missing: ${url}`));
    return Reflect.apply(get, win, [input, init]).then(response => {
      if (response.ok) return response;
      failed.add(url);
      warn(`sound not in the tree, not asked again: ${url} (HTTP ${response.status})`);
      throw new Error(`HTTP ${response.status}: ${url}`);
    }); // a network failure (offline a moment, the phone changing networks) is not a missing file: the next play asks again
  };
  return guard;
}
// G8L-211 L4: the sounds go through the page's unlocked AudioContext. Legacy's SoundManager makes its own context on its first play (Audio/SoundManager.js:42-62
// getContext, cached for good) and drops a sound while that context is not running (:140-143); on iOS a context made outside a gesture stays suspended until the
// next tap, so the first sounds after the eye opens were lost. The original client has one context for the whole client (roBrowser has one page, one SoundManager);
// here the page already holds the one its gesture unlocked (app.js unlockAudio, :3598-3602), so SoundManager is given that one: only for the call in which it makes
// its context, `new window.AudioContext()` answers the page's (a constructor that returns an object gives that object); vendor/rbl is not touched. BGM.js plays an
// <audio> element (:24, :132-143), not a context: it is already covered by the element the page unlocked (music.audio).
let sharedContext = null, sharedGiven = false;
export function shareAudioContext(SoundManager, provide) {
  sharedContext = provide;
  if (sharedGiven) return;
  sharedGiven = true;
  const play = Reflect.get(SoundManager, 'play');
  SoundManager.play = function (...args) {
    const context = sharedContext?.(); // SoundManager caches the context it first makes (:40-62), so the swap only matters for that one call
    if (!context) return Reflect.apply(play, this, args); // no page context (no Web Audio): Legacy's own handling
    const was = globalThis.AudioContext; // SoundManager.js:44 reads `window.AudioContext || window.webkitAudioContext`: the first name is enough
    globalThis.AudioContext = function () { return context; };
    try { return Reflect.apply(play, this, args); } finally { globalThis.AudioContext = was; }
  };
}
