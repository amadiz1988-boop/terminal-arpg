// Native receipts and accepted live fields only; thresholds and legal branches stay in Native.
import {parseServiceEntryReceipt, serviceEntryLiveVerdict} from './service-entry-contract.mjs';
export const JOB_CHANGE_NPC = 'G8L_HubJobChange';
export const JOB_CHANGE_MAP = 'g8l_hub';
const int = (n, min = 0) => Number.isSafeInteger(n) && n >= min;
const uuid = s => typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(s);
export function parseJobChangeOptions(value) {
  if (!value || typeof value.available !== 'boolean' || typeof value.policyVersion !== 'string' || !value.policyVersion ||
      typeof value.reason !== 'string' || !value.reason ||
      !int(value.currentJob) || !int(value.baseLevel, 1) || !int(value.jobLevel, 1) ||
      ('skillPoint' in value && !int(value.skillPoint)) ||
      !Array.isArray(value.options) || !Array.isArray(value.missing) ||
      value.missing.some(s => typeof s !== 'string') ||
      ['requiredBaseLv', 'requiredJobLv'].some(k => k in value && !int(value[k], 1)) ||
      value.options.some(row => !int(row?.nextJob) || row.nextJob === value.currentJob ||
        typeof row.displayNameZh !== 'string' || !row.displayNameZh) ||
      new Set(value.options.map(row => row.nextJob)).size !== value.options.length) return null;
  return value;
}
export function jobChangePayload(body) {
  if (!body || Object.keys(body).some(k => !['action','commandId','expectedRevision','currentJob','nextJob'].includes(k)) ||
      body.action !== 'service_job_change' || !uuid(body.commandId) || !int(body.expectedRevision) ||
      !int(body.currentJob) || !int(body.nextJob) || body.currentJob === body.nextJob)
    throw Error('JOB_CHANGE_INTENT_INVALID');
  return {currentJob: body.currentJob, nextJob: body.nextJob};
}
export function parseJobChangeReceipt(r) {
  if (!r || r.operation !== 'JOB_CHANGE' || r.status !== 'CONFIRMED' || !uuid(r.commandId) ||
      !int(r.charId, 1) || !int(r.accountId, 1) || r.npcName !== JOB_CHANGE_NPC || r.targetMap !== JOB_CHANGE_MAP ||
      typeof r.policyVersion !== 'string' || !r.policyVersion || !int(r.currentJob) || !int(r.requestedNextJob) ||
      r.resultingJobId !== r.requestedNextJob || r.currentJob === r.resultingJobId || r.readback !== true ||
      r.reason !== 'OK' || !int(r.resultingRevision, 1) || !int(r.baseLevelBefore, 1) ||
      !int(r.jobLevelBefore, 1) || !int(r.baseLevelAfter, 1) || !int(r.jobLevelAfter, 1)) return null;
  return r;
}
// live is the existing bus's character-keyed projection, not a DB model (and has no account field).
export function jobChangeCatalogCurrent(snapshot, live) {
  if (!snapshot) return false;
  if (!live) return true; // The entry receipt supplies the catalog; compare only fields already pushed.
  return live.gone !== true && live.resident !== false &&
    [live.owner, live.own].every(owner => owner === undefined || owner === 'SERVER_AGENT') &&
    (live.map === undefined || live.map === JOB_CHANGE_MAP) &&
    (live.job === undefined || live.job === snapshot.currentJob) &&
    (live.lv === undefined || Array.isArray(live.lv) && live.lv.length === 2 &&
      live.lv[0] === snapshot.baseLevel && live.lv[1] === snapshot.jobLevel) &&
    (live.skp === undefined || snapshot.skillPoint === undefined || live.skp === snapshot.skillPoint);
}
export function jobChangeSnapshot({command, intent, live}) {
  const {charId, accountId} = intent ?? {};
  const fail = reason => ({charId, accountId, available: false, consistent: false, reason});
  // accountId is captured from the original ownership response and retained with this entry intent.
  // Native's SERVICE_ENTER receipt deliberately has no charId/accountId.
  if (!int(charId, 1) || !int(accountId, 1)) return fail('JOB_CHANGE_OWNER_UNAVAILABLE');
  const entry = parseServiceEntryReceipt(command?.receipt), catalog = parseJobChangeOptions(entry?.jobChange);
  if (!entry || !catalog || intent.action !== 'service_enter' || !int(intent.expectedRevision) ||
      intent.serviceKind !== 'JOB_CHANGE' || entry.serviceKind !== 'JOB_CHANGE' ||
      entry.npcName !== JOB_CHANGE_NPC || entry.targetMap !== JOB_CHANGE_MAP ||
      (command.accountId !== undefined && command.accountId !== accountId) ||
      (entry.accountId !== undefined && entry.accountId !== accountId) ||
      (entry.charId !== undefined && entry.charId !== charId)) return fail('JOB_CHANGE_OPTIONS_STALE');
  const verdict = serviceEntryLiveVerdict(command, intent, live);
  if (verdict !== 'READY') return fail(verdict);
  if (live.map !== JOB_CHANGE_MAP || !jobChangeCatalogCurrent(catalog, live)) {
    // Older fields cannot invalidate this receipt's menu; keep the original join until they arrive.
    if (!int(live.rev) || live.rev < entry.resultingRevision) return fail('WAIT');
    return fail('JOB_CHANGE_OPTIONS_STALE');
  }
  return {...catalog, charId, accountId, revision: entry.resultingRevision, entryCommandId: entry.commandId,
    map: live.map, consistent: true, npcName: JOB_CHANGE_NPC, targetMap: JOB_CHANGE_MAP,
    services: [{npcName: JOB_CHANGE_NPC, targetMap: JOB_CHANGE_MAP}]};
}
// Name retained for callers; the second argument is raw accepted live {job, lv, skp, gone, ...}.
export function jobChangeReadback(command, live, intent) {
  const receipt = parseJobChangeReceipt(command?.receipt);
  return !!receipt && !!intent && int(intent.charId, 1) && int(intent.accountId, 1) &&
    command.status === 'CONFIRMED' && command.action === 'service_job_change' &&
    command.commandId === intent.commandId && receipt.commandId === intent.commandId &&
    command.charId === intent.charId && receipt.charId === intent.charId && receipt.accountId === intent.accountId &&
    (command.accountId === undefined || command.accountId === intent.accountId) &&
    receipt.currentJob === intent.currentJob && receipt.requestedNextJob === intent.nextJob &&
    command.resultingRevision === receipt.resultingRevision && !!live && live.gone !== true && live.resident !== false &&
    [live.owner, live.own].every(owner => owner === undefined || owner === 'SERVER_AGENT') &&
    (live.map === undefined || live.map === JOB_CHANGE_MAP) && live.job === receipt.resultingJobId &&
    Array.isArray(live.lv) && live.lv.length === 2 && live.lv[0] === receipt.baseLevelAfter &&
    live.lv[1] === receipt.jobLevelAfter && int(live.skp);
}
