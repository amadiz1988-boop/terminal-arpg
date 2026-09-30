import { createSqlReader } from '../../scripts/lib/player-scenario/farm/authority.mjs';

// Exact existing transport; fixed SELECTs only. Payload/facts/chat/config are
// omitted. No new credentials, writes, DB server or arbitrary query interface.
export function collectDb(charId,reader=null) {
  if(!Number.isSafeInteger(charId)||charId<=0)throw new Error('CHAR_ID_REQUIRED');
  reader??=createSqlReader({runtimeRoot:'C:/Users/Administrator/ghost-island-production/ro-stack/.local/ro-stack',client:'C:/Program Files/MariaDB 12.3/bin/mariadb.exe',port:3307,database:'ragnarok'});
  const queries={
    db:{columns:['serverUtc','sessionTimeZone'],sql:'SELECT UTC_TIMESTAMP(3),@@session.time_zone'},
    pa:{columns:['charId','revision','mode','phase','map','updatedAtRaw','ageMs'],sql:`SELECT char_id,revision,agent_mode,runtime_phase,map,updated_at,ROUND(TIMESTAMPDIFF(MICROSECOND,updated_at,CURRENT_TIMESTAMP(3))/1000) FROM persistent_agent_live_status WHERE char_id=${charId} LIMIT 1`},
    commands:{columns:['commandId','charId','action','status','reason','resultingRevision','requestedAtRaw','confirmedAtRaw'],sql:`SELECT command_id,char_id,action,command_status,reason_code,resulting_revision,requested_at,confirmed_at FROM persistent_agent_command WHERE char_id=${charId} ORDER BY requested_at DESC LIMIT 50`},
    ledger:{columns:['eventId','sessionId','sequence','charId','eventAtRaw','kind','map','source'],sql:`SELECT event_id,session_id,sequence,char_id,occurred_at,event_type,map,source FROM persistent_life_event WHERE char_id=${charId} ORDER BY event_id DESC LIMIT 100`}
  };
  const output={evidenceClass:'CANONICAL_READ_ONLY',charId,observedAt:new Date().toISOString(),clockOffsetMs:null,timeInterpretation:'RAW_DATABASE_DATETIME; NO_AUTOMATIC_UTC_EVENT_ASSIGNMENT',sources:{}};
  for(const [kind,q] of Object.entries(queries)) {
    try { const rows=reader.select(q.sql);output.sources[kind]={status:'AVAILABLE',columns:q.columns,rows,completeWindow:false}; }
    catch {output.sources[kind]={status:'UNAVAILABLE',reason:'READ_ONLY_QUERY_FAILED'};if(kind==='db')break;}
  }
  return output;
}
