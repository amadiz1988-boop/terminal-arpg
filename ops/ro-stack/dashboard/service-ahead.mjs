// G8L-211 (user 12/29): a service's page is made ready while the trip and its Heimdall film run, so the film's end opens it: its own program (binding.program,
// only the auction loads one late), the picture its first screen shows, and, once Native confirmed the arrival, its opening list. The film's 跳過 waits for
// this and not for the 3D World Tree, which the page covers. Nothing here mounts or plays: no second film, no music behind the first.
import {commandResults} from './command-wait.mjs';
import {readAhead, dropAhead} from './http-read.mjs';
import {serviceSnapshotPath} from './service-entry-session.mjs';
import {stateFetch} from './state-write.mjs';
import {thumbOf} from './service-thumbs.mjs';
const LISTED = new Set(['MERCHANT', 'REFINE', 'KAFRA', 'CARD_SYNTHESIS']); // a job menu is in the receipt; the auction page asks with its own filter
// The picture of whoever is on duty next. Pressing a service asks for it at once (service-entry.mjs); its page then finds it on the device.
export async function picture(kind) {
  const [{nextOf}, {kafraManifest}] = await Promise.all([import('./service-next.mjs'), import('./kafra-surface.mjs')]);
  const next = nextOf(kind.toLowerCase(), kind === 'KAFRA' ? {kafraManifest: await kafraManifest()} : {});
  if (next?.poster) await new Promise(done => { const image = new Image(); image.onload = image.onerror = done; image.src = next.poster; });
}
// The film's first picture is not here yet: the small one of its World Tree card, which the device has, stands there out of focus (it is a closer crop, so sharp it
// would jump to the film's framing) until the film covers it.
export function stillBehind(root, poster = root.querySelector('.svc-film video')?.poster) {
  const film = poster ? root.querySelector('.svc-film') : null, video = film?.querySelector('video');
  if (!film || film.querySelector('.svc-still') || video?.readyState >= 2) return;
  const still = document.createElement('div');
  still.className = 'svc-still'; still.style.backgroundImage = `url("${thumbOf(poster)}")`; film.prepend(still);
  video?.addEventListener('loadeddata', () => still.remove(), {once: true});
}
// opened: the page is already on screen and drew the one on duty itself; asking again would fetch the next one's.
export function serviceAhead(kind, charId, program = () => null, opened = false) {
  const rev = () => commandResults()?.live?.(charId)?.rev;
  let ready = false, asked = false, askedRev;
  dropAhead();
  const loaded = Promise.resolve().then(program).catch(() => {}); // the page asks again and reports it
  const shown = opened ? null : picture(kind).catch(() => {});
  return {
    files: Promise.all([loaded, shown]), // the 3D World Tree starts after them (app.js roWorldTreeAhead)
    pending: () => (ready ? 0 : 1),
    arrived() {
      if (asked) return;
      asked = true; askedRev = rev();
      const list = LISTED.has(kind) ? readAhead(stateFetch, serviceSnapshotPath(kind), {credentials: 'same-origin', cache: 'no-store', priority: 'high'}) : null;
      void Promise.all([loaded, list]).then(() => { ready = true; });
    },
    // The page opens now: a list from before the character's last pushed change is not shown, the page reads its own.
    opening() { if (rev() !== askedRev) dropAhead(); },
    drop: dropAhead, // the service failed or was left: nothing of this trip is kept for another way in
  };
}
globalThis.window?.addEventListener?.('native:service', dropAhead); // pushed contents: the list asked for before them is old
