// Read-only exact-source diagnosis. Extracted Native probes remain offline evidence.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
export function diagnose({native, state, webCooldown, entryEvidence}) {
  const entry = native.slice(native.indexOf('void tick_service_entry('), native.indexOf('static TIMER_FUNC(persistent_agent_service_tick)'));
  if (!entry.includes('service_entry_npc_valid(') || !entry.includes('persistent_agent_state_complete_service('))
    throw Error('ENTRY_SOURCE_SEAM_UNAVAILABLE');
  const direct = entry.includes('if (!hub_direct && !service_approach_ready(runtime, nd)) return;') &&
    entry.includes('runtime.service_entry_origin_map == pa_service_hub::map_name') &&
    entry.includes('mapindex_id2name(sd->mapindex) == pa_service_hub::map_name && nd->m == sd->m');
  const intervals = [...state.matchAll(/INTERVAL (\d+) MICROSECOND/g)].map(m => Number(m[1]) / 1000);
  const cooldown = Number(webCooldown.match(/ENTRY_COOLDOWN_MS = (\d+)/)?.[1]);
  if (intervals.length < 2 || !Number.isSafeInteger(cooldown)) throw Error('COOLDOWN_SOURCE_SEAM_UNAVAILABLE');
  const nativeHash = createHash('sha256').update(native).digest('hex');
  if (entryEvidence && (entryEvidence.result !== 'PASS' || entryEvidence.source_sha256 !== nativeHash ||
      entryEvidence.layer !== 'EXTRACTED_NATIVE_OFFLINE_WORLD_SQL_DOUBLES' || !entryEvidence.probe?.cases?.length))
    throw Error('NATIVE_PROBE_PROVENANCE_MISMATCH');
  return {result:'PASS', layer:'SOURCE_DIAGNOSIS_AND_OPTIONAL_EXTRACTED_NATIVE_PROBE',
    firstBrokenTransition:direct ? 'NONE_IN_HUB_ENTRY_APPROACH' : 'PA_SERVICE_ENTRY_TO_NPC_APPROACH',
    rootCause:direct ? [] : ['PA_MOVE_TO_NPC','NPC_RANGE_GATE'], hubDirect:direct,
    cooldownMs:cooldown, nativeCooldownMs:intervals.slice(0,2),
    cooldownParity:intervals.slice(0,2).every(n => n === cooldown),
    nativeSourceSha256:nativeHash, probe:entryEvidence?.probe ?? null,
    productionTouched:false, liveLatency:'NOT_MEASURED'};
}
const root=path.resolve(fileURLToPath(new URL('..',import.meta.url)));
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const allowed=new Set(['--native-root','--native-source-file','--native-state-file','--web-cooldown-file','--entry-evidence']);
    const args={};
    for(let i=2;i<process.argv.length;i+=2){
      if(!allowed.has(process.argv[i]) || !process.argv[i+1] || args[process.argv[i]])throw Error('USAGE_INVALID');
      args[process.argv[i]]=process.argv[i+1];
    }
    const nativeRoot=args['--native-root'] ?? 'C:/Users/Administrator/source/ghost-island-rathena';
    const read=p=>{const text=readFileSync(p,'utf8');if(Buffer.byteLength(text)>4*2**20)throw Error('SOURCE_TOO_LARGE');return text.replace(/^\uFEFF/,'');};
    console.log(JSON.stringify(diagnose({
      native:read(args['--native-source-file'] ?? path.join(nativeRoot,'src/map/persistent_agent.cpp')),
      state:read(args['--native-state-file'] ?? path.join(nativeRoot,'src/map/persistent_agent_state.cpp')),
      webCooldown:read(args['--web-cooldown-file'] ?? path.join(root,'ops/ro-stack/service-entry-admission.mjs')),
      entryEvidence:args['--entry-evidence'] ? JSON.parse(read(args['--entry-evidence'])) : undefined,
    }),null,2));
  }catch(error){console.log(JSON.stringify({result:'BLOCKED',layer:'SOURCE_DIAGNOSIS',reason:error.message}));process.exitCode=2;}
}
