import {jobChangeSnapshot} from './job-change-contract.mjs';
export async function readJobChangeModel(account, {sql, readState, readLive, readModel, decodeHex}) {
  const charId = Number(account?.characterId), accountId = Number(account?.accountId);
  if (!Number.isSafeInteger(charId) || charId <= 0 || !Number.isSafeInteger(accountId) || accountId <= 0)
    return {available: false, consistent: false, reason: 'JOB_CHANGE_CHARACTER_UNAVAILABLE'};
  const [state, live, model, hex] = await Promise.all([
    readState(charId), readLive(charId), readModel(charId),
    sql(`SELECT HEX(c.result_json) FROM persistent_agent_command c JOIN persistent_agent_state s ON s.char_id=c.char_id WHERE c.char_id=${charId} AND s.account_id=${accountId} AND c.action='service_enter' AND c.command_status='CONFIRMED' ORDER BY c.confirmed_at DESC,c.command_id DESC LIMIT 1;`),
  ]);
  let entry;
  try { entry = JSON.parse(decodeHex(hex)); } catch { entry = null; }
  const snapshot = jobChangeSnapshot({charId, accountId, state, live, model, entry});
  if (snapshot.consistent) snapshot.services = [{npcName: snapshot.npcName, targetMap: snapshot.targetMap}];
  return snapshot;
}
export async function readJobChangeReadback(account, {readState, readLive, readModel}) {
  const charId = Number(account?.characterId), accountId = Number(account?.accountId);
  if (!Number.isSafeInteger(charId) || charId <= 0 || !Number.isSafeInteger(accountId) || accountId <= 0)
    return {fresh: false, consistent: false};
  const [state, live, model] = await Promise.all([readState(charId), readLive(charId), readModel(charId)]);
  const consistent = !!state && state.charId === charId && state.accountId === accountId &&
    state.controlOwner === 'SERVER_AGENT' && state.ownershipState === 'SERVER_AGENT' && state.agentEnabled === true &&
    live?.accountId === accountId && live.resident === true && live.fresh === true &&
    model?.character?.revision === state.revision && state.revision === live.revision;
  return {charId, accountId, fresh: live?.fresh === true, consistent, character: consistent ? model.character : null};
}
