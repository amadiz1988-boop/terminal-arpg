// G8L-108 transport/readback only. Thresholds and legal branches come from Native.
export const JOB_CHANGE_NPC = 'G8L_HubJobChange';
export const JOB_CHANGE_MAP = 'g8l_hub';
const int = (n, min = 0) => Number.isSafeInteger(n) && n >= min;
const uuid = s => typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(s);
export function parseJobChangeOptions(value) {
  if (!value || typeof value.available !== 'boolean' || typeof value.policyVersion !== 'string' ||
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
export function jobChangeSnapshot({charId, accountId, state, live, model, entry}) {
  const fail = reason => ({charId, accountId, available: false, consistent: false, reason});
  const character = model?.character, catalog = parseJobChangeOptions(entry?.jobChange);
  if (!state || state.charId !== charId || state.accountId !== accountId || !state.agentEnabled ||
      state.controlOwner !== 'SERVER_AGENT' || state.ownershipState !== 'SERVER_AGENT') return fail('JOB_CHANGE_OWNER_UNAVAILABLE');
  if (!live?.fresh || !live.resident || live.map !== JOB_CHANGE_MAP || live.accountId !== accountId ||
      !character || !catalog || entry.npcName !== JOB_CHANGE_NPC || entry.serviceKind !== 'JOB_CHANGE' ||
      entry.operation !== 'SERVICE_ENTER' || entry.status !== 'CONFIRMED' || entry.ready !== true ||
      entry.targetMap !== JOB_CHANGE_MAP || !int(character.revision) || character.revision !== live.revision ||
      live.revision !== state.revision || state.revision !== entry.resultingRevision ||
      character.classId !== catalog.currentJob || character.baseLevel !== catalog.baseLevel ||
      character.jobLevel !== catalog.jobLevel) return fail('JOB_CHANGE_OPTIONS_STALE');
  return {charId, accountId, revision: state.revision, map: live.map, consistent: true, available: catalog.available,
    npcName: JOB_CHANGE_NPC, targetMap: JOB_CHANGE_MAP, ...catalog};
}
export function jobChangeReadback(command, snapshot, intent) {
  const receipt = parseJobChangeReceipt(command?.receipt), character = snapshot?.character;
  return !!receipt && command.status === 'CONFIRMED' && command.action === 'service_job_change' &&
    command.commandId === intent.commandId && receipt.commandId === intent.commandId &&
    command.charId === intent.charId && receipt.charId === intent.charId && receipt.accountId === intent.accountId &&
    receipt.currentJob === intent.currentJob && receipt.requestedNextJob === intent.nextJob &&
    command.resultingRevision === receipt.resultingRevision && snapshot?.fresh === true &&
    snapshot?.consistent === true && character?.classId === receipt.resultingJobId &&
    int(character.revision, receipt.resultingRevision) && character.baseLevel === receipt.baseLevelAfter &&
    character.jobLevel === receipt.jobLevelAfter;
}
