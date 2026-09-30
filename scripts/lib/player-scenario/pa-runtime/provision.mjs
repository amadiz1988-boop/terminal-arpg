// Normal Player registration only. This grants no Native fixture authority.
import { mkdir,readFile,writeFile,rename } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { FarmApi } from '../farm/api.mjs';
import { DEDICATED_CHARACTER } from '../farm/fixture.mjs';
import { Blocked } from '../../unified-test/contracts.mjs';

export async function provisionDedicated({root,origin,signal,fetchImpl=fetch,rejectedRegistrationVerified=false}) {
  if(!['http://127.0.0.1:8788','http://localhost:8788'].includes(origin))throw new Blocked('PROVISION_REQUIRES_CANONICAL_LOOPBACK');
  const dir=join(root,'.local/ro-stack');await mkdir(dir,{recursive:true});
  const credentialsPath=join(dir,'ci824-autofarm-credentials.json');
  const journalPath=join(dir,'ci824-autofarm-provision.json');
  let prior;
  try{prior=JSON.parse(await readFile(journalPath,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
  if(prior&&!rejectedRegistrationVerified)throw new Blocked('PROVISION_ATTEMPT_EXISTS_QUERY_IDENTITY_NO_RESEND');
  if(prior&&rejectedRegistrationVerified){
    if(prior.errorCode!=='PROVISION_HTTP_400')throw new Blocked('PROVISION_CURRENT_ATTEMPT_NOT_VALIDATION_REJECTED');
    // Only caller-verified HTTP rejection plus a fresh account-absence readback.
    const stamp=Date.now();await rename(journalPath,journalPath+'.rejected-'+stamp);
    await rename(credentialsPath,credentialsPath+'.rejected-'+stamp);
  }
  let credentials;
  try{credentials=JSON.parse(await readFile(credentialsPath,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
  if(credentials&&credentials.username!==DEDICATED_CHARACTER.username)throw new Blocked('PROVISION_CREDENTIAL_IDENTITY_MISMATCH');
  if(!credentials){credentials={username:DEDICATED_CHARACTER.username,password:'Af!'+randomBytes(12).toString('hex'),sex:'M'};
    await writeFile(credentialsPath,JSON.stringify(credentials),{flag:'wx',mode:0o600});}
  // Reserve the one attempt and persist credentials BEFORE any network write.
  await writeFile(journalPath,JSON.stringify({stage:'REGISTER_PENDING',at:new Date().toISOString()}),{flag:'wx',mode:0o600});
  const journal=async(stage,extra={})=>writeFile(journalPath,JSON.stringify({stage,at:new Date().toISOString(),...extra}),{mode:0o600});
  const api=new FarmApi({origin,credentialsPath,fetchImpl:(url,init)=>fetchImpl(url,{...init,redirect:'error',signal})});
  const check=r=>{if(!r.ok)throw new Blocked('PROVISION_HTTP_'+r.status);return r;};
  try {
    signal?.throwIfAborted();
    check(await api.request('/api/account',{method:'POST',body:JSON.stringify(credentials)}));
    let session=check(await api.request('/api/session?view=entry'));
    if(!session.body?.account?.characterId){
      await journal('CHARACTER_PENDING');signal?.throwIfAborted();
      check(await api.request('/api/characters',{method:'POST',body:JSON.stringify({name:DEDICATED_CHARACTER.characterName,hair:7,hairColor:2,sex:'M',targetJob:DEDICATED_CHARACTER.targetJob})}));
      session=check(await api.request('/api/session?view=entry'));
    }
    const a=session.body?.account;
    if(a?.username!==DEDICATED_CHARACTER.username||a?.characterName!==DEDICATED_CHARACTER.characterName||!Number.isSafeInteger(Number(a?.characterId)))throw new Blocked('PROVISION_SESSION_IDENTITY_MISMATCH');
    await journal('COMPLETE_REQUIRES_DB_READBACK');
    return {accountId:Number(a.accountId),charId:Number(a.characterId),characterName:a.characterName,requests:api.requests,fixtureAuthorityGranted:false,retainedDedicatedAccount:true};
  }catch(error){await journal('UNCERTAIN_QUERY_IDENTITY_NO_RESEND',{errorCode:/^PROVISION_HTTP_\d+$/.test(error.message)?error.message:'TRANSPORT_OR_READBACK_UNCERTAIN'});throw error;}
}
