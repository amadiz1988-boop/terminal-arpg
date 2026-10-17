import { join } from 'node:path';
import {openDb,select,loadCandidateAccounts,inspectAccount,readRosterText,ROSTER_PATH} from './lib-common.mjs';
import {readFile,writeFile} from 'node:fs/promises';
const db=await openDb();try{
const roster=JSON.parse(await readRosterText());
for(const q of ["SELECT COUNT(*) n FROM persistent_agent_state WHERE agent_enabled=1 AND control_owner='SERVER_AGENT'","SHOW COLUMNS FROM persistent_agent_combat_event","SHOW COLUMNS FROM persistent_agent_rollout_event","SELECT c.char_id,l.group_id,s.agent_mode,v.hp,v.sp,v.runtime_phase FROM `char` c JOIN web_account_flags f ON f.account_id=c.account_id JOIN login l ON l.account_id=c.account_id LEFT JOIN persistent_agent_state s ON s.char_id=c.char_id LEFT JOIN persistent_agent_live_status v ON v.char_id=c.char_id WHERE f.is_test=1 AND c.char_id IN (150146,150147,150148)","SELECT event_type,facts,occurred_at FROM persistent_agent_combat_event WHERE char_id=150146 ORDER BY `cursor` DESC LIMIT 3"]){console.log(JSON.stringify(await select(db,q)));}
const accounts=await loadCandidateAccounts();const unique=new Set();for(const v of roster.characters){const a=accounts.find(a=>a.label===v.label);const x=await inspectAccount(db,a.username);if(x?.isTest!==1||!x.chars.some(c=>c.char_id===v.charId)||v.charId===150075||unique.has(v.charId))throw Error('ROSTER_INVALID');unique.add(v.charId);}
const doc=JSON.parse(await readFile(join(process.env.RO_SECRETS_DIR??'C:/Users/Administrator/.ro-secrets','test-accounts-20261015.json'),'utf8'));
const created=doc.accounts.filter(a=>a.g211&&a.characterId).map(a=>a.characterId);for(const v of roster.characters)v.newAccount=created.includes(v.charId);
roster.activeCountAtProvisioning=79;roster.activeCountVerifiedAt=new Date().toISOString();roster.activeCountAtPreflight=Number((await select(db,"SELECT COUNT(*) n FROM persistent_agent_state WHERE agent_enabled=1 AND control_owner='SERVER_AGENT'"))[0].n);
await writeFile(ROSTER_PATH,JSON.stringify(roster,null,2));console.log(JSON.stringify({verifiedRoster:unique.size,newCharacterIds:created,active:roster.activeCountAtPreflight}));
}finally{await db.end();}
