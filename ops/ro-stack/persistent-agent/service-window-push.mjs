// G8L-211 W-C-16/17: the refine / card synthesis window Native pushes once a command's result is committed (Native
// persistent_agent_service.cpp: complete_service / fail_service, then push_service_snapshot; rAthena clif.cpp:22852-22880:
// clif_refine with the result, then clif_refineui_info, the window's list again) goes to the owner's page in its `service`
// frame, so the page never reads the window back. The window is built at once by the projection the GET uses (refineWindow,
// cardSynthesisSnapshot) from the pushed values alone: no read, no SQL, and published inside the svcsnap's own dispatch, so the
// page has it before the next Native line (the revision push that follows it). The state row's owner part is the one Native
// holds at that revision (its status; Native runs only an enabled agent, and complete_service / fail_service write only
// agent_enabled=1 rows). Anything not a consistent window goes as {lost: true}: the page reads once, as before.
import {snapshotLiveRow, snapshotReadModel, snapshotRefineRow} from './service-snapshots.mjs';
import {SVCSNAP_BYTES_MAX} from './svcsnap-rows.mjs';
import {PORTABLE_KINDS} from './portable-window.mjs';
import {refineWindow} from './refine-read-model.mjs';
import {loadCardSynthesisCatalog} from './card-synthesis-read-model.mjs';
import {cardSynthesisSnapshot} from '../dashboard/card-synthesis-contract.mjs';
import {WARDROBE_KIND, parseWardrobe} from '../dashboard/wardrobe-contract.mjs';

export const WINDOW_KINDS = Object.freeze(['REFINE', 'CARD_SYNTHESIS', WARDROBE_KIND]);
// The storage and the shop: a notice only (the storage alone can be 600 rows). The portable window reads its content once per notice (portable-window.mjs).

export function serviceWindow(body, maxAgeMs, catalog = loadCardSynthesisCatalog()) {
  // G8L-289 時裝圖鑑: the whole content is in the pushed body (3,243 costumes are 53 page words); checked here once, sent as Native wrote it.
  if (body?.serviceKind === WARDROBE_KIND) return parseWardrobe(body.wardrobe) && {consistent: true, charId: body.charId, accountId: body.accountId, revision: body.revision, wardrobe: body.wardrobe};
  if (!body?.character || !body.status) return null;
  const charId = body.charId, accountId = body.accountId, live = snapshotLiveRow(body, 0);
  const state = {charId, accountId, revision: body.revision, agentEnabled: true, controlOwner: live.controlOwner, ownershipState: live.ownershipState};
  if (body.serviceKind === 'REFINE')
    return refineWindow({charId, accountId, state, live, model: snapshotReadModel(body), row: snapshotRefineRow(body, 0), maxAgeMs});
  if (body.serviceKind === 'CARD_SYNTHESIS')
    return cardSynthesisSnapshot({charId, accountId, state, live, model: snapshotReadModel(body, true), catalog, maxAgeMs});
  return null;
}

// The `service` frame of one svcsnap event of a window kind; null for anything else. The caller sends it only to a watched character.
export function serviceWindowEvent(event, maxAgeMs) {
  if (event?.type !== 'svcsnap' || !WINDOW_KINDS.includes(event.serviceKind) && !PORTABLE_KINDS.includes(event.serviceKind)) return null;
  const head = {type: 'service', cid: event.cid, epoch: event.epoch, serviceKind: event.serviceKind, sid: event.sid};
  if (PORTABLE_KINDS.includes(event.serviceKind)) return event.lost === undefined && event.body ? head : {...head, lost: true, ...(event.lost > SVCSNAP_BYTES_MAX ? {tooLarge: true} : {})};
  let window = null;
  if (event.lost === undefined && event.body?.serviceKind === event.serviceKind && event.body.charId === event.cid)
    try { window = serviceWindow(event.body, maxAgeMs); } catch { window = null; }
  return window?.consistent === true ? {...head, window} : {...head, lost: true};
}

// The relay listener the server registers: inside the svcsnap's own dispatch, only for a character a page watches.
export function attachServiceWindowPush({relay, broker, maxAgeMs, log = console.warn}) {
  relay?.onEvent((event) => {
    if (event.type !== 'svcsnap' || !broker.byCharacter.get(event.cid)?.size) return;
    if (event.lost !== undefined) log(`SERVICE_SNAPSHOT_LOST cid=${event.cid} kind=${event.serviceKind} bytes=${event.lost}`);
    const frame = serviceWindowEvent(event, maxAgeMs);
    if (frame) broker.publish(frame);
  });
}
