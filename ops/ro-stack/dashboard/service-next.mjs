// Who is on duty next in each World Tree service: {id, thumb, poster?, src?, label?}. The World Tree home shows it (world-tree-home.mjs); anything that wants to
// fetch a service film ahead asks nextOf(service) for poster and src instead of guessing. Reading it never fetches a picture or a film.
//   job_change  random, no repeat (valkyrie-film.mjs)      kafra    random, no repeat (kafra-themes.mjs, needs its manifest)
//   gacha       random, no repeat; each god is one machine   auction  the sin of the Taipei weekday (as poc/auction-v1/app.js)
//   merchant, refine, card_synthesis                         one fixed character
import {gachaDuty, auctionDuty} from './service-rotation.mjs';
import {valkyrieDuty} from './valkyrie-film.mjs';
import {peekKafra} from './kafra-themes.mjs';
import {thumbOf} from './service-thumbs.mjs';
import {MERCHANT_FILM} from './krm-frozen-shared.mjs';
import {CARD_ALCHEMIST_FILM} from './card-alchemist-film.mjs';
import {refineAssets} from './refine-assets.mjs';

const still = film => ({id: film.id ?? 'only', poster: film.poster, src: film.src, thumb: thumbOf(film.poster)});
export function nextOf(service, {kafraManifest = null, now} = {}) {
  if (service === 'job_change') return still(valkyrieDuty.peek());
  if (service === 'kafra') { const pick = kafraManifest && peekKafra(kafraManifest); return pick ? still(pick) : null; }
  if (service === 'gacha') return gachaDuty.peek();
  if (service === 'auction') return auctionDuty(now);
  if (service === 'merchant') return still(MERCHANT_FILM);
  if (service === 'refine') return still({poster: refineAssets.forgePoster, src: refineAssets.forgeLoop});
  if (service === 'card_synthesis') return still(CARD_ALCHEMIST_FILM);
  return null;
}
