// G8L-169: exact immutable release pin. A source authority without release_commit keeps
// the exact remote-tip rule. With release_commit the pinned commit object is the authority:
// it must be the accepted SHA itself, or a merge that has the accepted SHA as a parent and
// the identical tree; the named release ref must still advertise a tip that contains it.
import {spawnSync} from 'node:child_process';
const fail=(ok,code)=>{if(!ok)throw Error('KRM_RELEASE_PIN_'+code);};
const sha1=v=>typeof v==='string'&&/^[a-f0-9]{40}$/.test(v);
function run(root,args){
  const r=spawnSync('git',args,{cwd:root,encoding:'utf8',windowsHide:true,timeout:120000,maxBuffer:16*2**20});
  return {status:r.error?-1:r.status,out:(r.stdout||'').trim()};
}
function git(root,args,code){const r=run(root,args);fail(r.status===0,code+':'+args[0]);return r.out;}
export function verifyReleasePin(root,{release_ref:ref,release_commit:pin,accepted_source_sha:sha,exact=false}){
  fail(sha1(pin)&&sha1(sha)&&/^refs\/heads\/[A-Za-z0-9_./-]+$/.test(ref||'')&&(!exact||pin===sha),'INVALID');
  fail(git(root,['rev-parse','--verify',pin+'^{commit}'],'COMMIT_MISSING')===pin,'COMMIT_MISSING');
  const parents=git(root,['show','-s','--format=%P',pin],'COMMIT_MISSING').split(/\s+/);
  fail(pin===sha||parents.includes(sha)&&
    git(root,['rev-parse',pin+'^{tree}'],'TREE')===git(root,['rev-parse',sha+'^{tree}'],'TREE'),'CONTENT_CHANGED');
  const rows=git(root,['ls-remote','--exit-code','origin',ref],'REF_MISSING').split(/\r?\n/);
  fail(rows.length===1&&rows[0].split(/\s+/)[1]===ref&&sha1(rows[0].split(/\s+/)[0]),'REF_AMBIGUOUS');
  const tip=rows[0].split(/\s+/)[0];
  if(tip!==pin){
    // Objects only: no local ref or FETCH_HEAD is written.
    git(root,['fetch','--no-tags','--no-write-fetch-head','origin',ref],'FETCH');
    fail(run(root,['rev-parse','--verify',tip+'^{commit}']).out===tip,'TIP_UNAVAILABLE');
    fail(run(root,['merge-base','--is-ancestor',pin,tip]).status===0,'NOT_REACHABLE');
  }
  return {ref,tip,pin,source_sha:sha};
}
