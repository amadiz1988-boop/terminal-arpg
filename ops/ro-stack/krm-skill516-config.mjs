import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const need=(ok,code)=>{if(!ok)throw Error('KRM_SKILL516_'+code);};
const hash=b=>createHash('sha256').update(b).digest('hex').toUpperCase();
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toUpperCase()===b.toUpperCase();
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export const SKILL516=Object.freeze({
  schema_version:'krm-source-skill516-amendment-v1',
  authorization:'PC10_CR1_HUMAN_516_SOURCE_RECONCILIATION_20261012',
  owner_task_id:'HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1',key:'PersistentAgentSkillAllowlist',
  source:{repository:'https://github.com/amadiz1988-boop/terminal-arpg.git',ref:'refs/heads/codex/skill-allowlist-516',
    git_sha:'fe8a0504ed65ef41474e1a030fdab405b63d389e',parent_sha:'94604916a769909d0bd36ee9962748f3a8e3e206',
    path:'ops/ro-stack/stack.config.psd1',parent_blob_sha256:'02d69e88c99c179d61f66550ce8e8bfac360ac8bf9043b51d8fa67386af20bf4',
    blob_sha256:'d65355cfc74196c802c79ff8a81b6ddde0c8d7b5bafa086500ed107159ca9665'},
  before_sha256:'f52720387a9ffd51f10c5ae4b1adb92a5814b254c5d0eba35f3f04fb15939a80',
  sha256:'1d884a259d97a39929f653d2dd75c9c91b43f9a9cda6cbf159dabd337aed7abd'});
export function skill516Patch(bytes){
  const text=bytes.toString('utf8'),key=/^[ \t]*PersistentAgentSkillAllowlist[ \t]*=/gm;
  need(Buffer.from(text).equals(bytes)&&[...text.matchAll(key)].length===1,'ONE_KEY');
  const line=/^([ \t]*PersistentAgentSkillAllowlist[ \t]*=[ \t]*)@\(5\)/m;
  need(line.test(text),'BEFORE_VALUE');return Buffer.from(text.replace(line,'$1@(5, 516)'));
}
export function verifySkill516Source(root=fileURLToPath(new URL('../../',import.meta.url))){
  const s=SKILL516.source,git=(...args)=>execFileSync('git',['-C',root,...args],{windowsHide:true});
  need(git('rev-parse',s.git_sha+'^').toString().trim()===s.parent_sha&&
    git('diff','--name-only',s.parent_sha,s.git_sha).toString().trim()===s.path,'SOURCE_DELTA');
  const before=git('show',s.parent_sha+':'+s.path),after=git('show',s.git_sha+':'+s.path);
  need(same(hash(before),s.parent_blob_sha256)&&same(hash(after),s.blob_sha256)&&
    skill516Patch(before).equals(after),'SOURCE_BYTES');return true;
}
export function skill516Rows(contract,old,before,after){
  const s=contract.rollover?.source_config_amendment,c=contract.rollover?.config,p=contract.rollover?.predecessor;
  need(s&&equal(Object.keys(s).sort(),Object.keys(SKILL516).sort())&&
    s.schema_version===SKILL516.schema_version&&s.authorization===SKILL516.authorization&&
    s.owner_task_id===contract.owner&&s.key===SKILL516.key&&equal(s.source,SKILL516.source)&&
    c?.mode==='ADOPT'&&c.path===SKILL516.source.path&&contract.rollover.native_mode==='APPLY'&&
    p?.terminal==='FINALIZED'&&!p.web_overlays?.length,'CONTRACT');
  if(old.test_mode!==true)need(contract.owner===SKILL516.owner_task_id&&
    equal(s,SKILL516)&&p.transaction_id==='PC10_WEBB634_PRIVATE9DB_NATIVEB5FB_20261012'&&
    same(p.bundle_sha256,'cf970889e1d198e8112c917fea661917c32db599036ed95f741206716773c121')&&
    contract.native?.accepted_source_sha==='e783ec59ec552f70e7fe1f99b7734810302aec56','EXACT_BATCH');
  const rows=old.config;
  need(rows?.[0]?.path===c.path&&rows[0].source==='config/stack.config.psd1'&&
    same(old.config_identity_sha256,hash(JSON.stringify(rows)))&&same(rows[0].sha256,s.before_sha256)&&
    same(c.preimage_sha256,s.sha256)&&same(c.sha256,s.sha256)&&same(hash(before),s.before_sha256)&&
    same(hash(after),s.sha256)&&skill516Patch(before).equals(after),'BYTES_CHANGED');
  verifySkill516Source();
  const config=rows.map((r,i)=>i?{...r}:{...r,sha256:s.sha256,preimage_sha256:s.sha256});
  const reference={...s,before:{path:'.local/ro-stack/krm-transactions/'+p.transaction_id+'/bundle/'+rows[0].source,
    sha256:s.before_sha256}};
  return {config,identity:hash(JSON.stringify(config)),reference};
}
export function liveSkill516(root,old,contract){
  if(!contract.rollover?.source_config_amendment)return null;
  const p=contract.rollover.predecessor,before=path.join(root,'.local/ro-stack/krm-transactions',p.transaction_id,'bundle',old.config[0].source);
  return skill516Rows(contract,old,fs.readFileSync(before),fs.readFileSync(path.join(root,SKILL516.source.path)));
}
export function sealedSkill516(bundle,dir,old,contract){
  const s=contract.rollover?.source_config_amendment,record=bundle.predecessor.source_config_amendment;
  if(!s){need(!record,'UNEXPECTED');return null;}
  need(bundle.config?.[0]?.source==='config/stack.config.psd1','PAYLOAD_PATH');
  const after=fs.readFileSync(path.join(typeof dir==='string'?dir:dir.root,bundle.config[0].source));
  const before=Buffer.from(after.toString('utf8').replace(/^([ \t]*PersistentAgentSkillAllowlist[ \t]*=[ \t]*)@\(5, 516\)/m,'$1@(5)'));
  const effective=skill516Rows(contract,old,before,after);
  need(equal(record,effective.reference),'SEALED_RECORD_CHANGED');return effective;
}
