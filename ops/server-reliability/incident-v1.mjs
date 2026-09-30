import { hash,validateSchema } from '../../scripts/lib/unified-test/contracts.mjs';
import { iso,normalizeEvents,firstBroken } from './incident-model.mjs';
export const BUNDLE_SCHEMA='incident-bundle-v1';
export const WINDOW={PRE_WINDOW_MS:300000,POST_WINDOW_MS:120000};
export const REQUIRED_ITEMS=['incident.json','timeline.json','health.json','processes.json','ports.json','host.json','native-log-window.json','dashboard-log-window.json','pa-state.json','pa-events.json','commands.json','receipts.json','event-ledger.json','db-health.json','deployment-state.json','krm-receipts.json','crash-dump-references.json','browser-evidence.json'];
export function utcTimeline(events) {
  return normalizeEvents(events).map(e=>({...e,event_time:e.eventAt?new Date(e.eventAt).toISOString():null,source_time:e.eventAt??null,observed_time:new Date(e.observedAt).toISOString(),sequence:e.sequence,clock_domain:e.clockDomain}))
    .sort((a,b)=>Date.parse(a.event_time??a.observed_time)-Date.parse(b.event_time??b.observed_time)||a.id.localeCompare(b.id));
}
export function validateV1(contract,schema,manifest) {
  if(validateSchema(contract,schema).length)throw new Error('INCIDENT_BUNDLE_SCHEMA_INVALID');
  if(!iso(contract.T0)||contract.ITEMS.length!==REQUIRED_ITEMS.length)throw new Error('INCIDENT_BUNDLE_WINDOW_INVALID');
  const names=new Set();
  for(const i of contract.ITEMS) {
    if(names.has(i.NAME)||!REQUIRED_ITEMS.includes(i.NAME)||!iso(i.TIMESTAMP))throw new Error('INCIDENT_BUNDLE_ITEM_INVALID');
    names.add(i.NAME);
    const f=manifest.files.find(f=>f.name===i.NAME);
    if(!f||f.sha256!==i.HASH)throw new Error('INCIDENT_BUNDLE_ITEM_HASH');
  }
  return true;
}
export function normalizedDiagnosis(input) {
  return {timeline:utcTimeline(input.events??[]),diagnosis:firstBroken(normalizeEvents(input.events??[]),input.transitions??[]),inputSha256:hash(input)};
}
