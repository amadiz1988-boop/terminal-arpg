// HP60 executor continuation record publication. Prepare writes only local Git objects and
// output files; publish is one normal fast-forward push of the authority ref. No lease/state API.
import {HP60_SUCCESSOR as S,MAIN_TOOLING_REF,assertHp60Release} from './krm-hp60-successor.mjs';
import {same,bytesHash} from './krm-release-data.mjs';
import {AUTHORITY_REF,AUTHORITY_PATH,REPOSITORY,TOOL_ROOT,loadRelease,validateToolingAuthority} from './krm-v2-authority.mjs';
import {git,remote,outputDirectory,put,createAuthorityCommit,assertAuthorityCommit,authorityPushArgs} from './krm-hp60-authority-publication.mjs';
import {readKrmSealInput} from './krm-release-identity.mjs';
import {HP60_CONTINUATION as P,HP60_CONTINUATION_SCHEMA,HP60_CONTINUATION_ACTIONS,HP60_CONTINUATION_PATHS,
  hp60RecordHash,hp60SourceFacts,hp60IsAncestor,hp60ProposalFacts} from './krm-hp60-executor-continuation.mjs';
export const HP60_CONTINUATION_PLAN_SCHEMA='krm-hp60-continuation-publication-v1';
export const HP60_CONTINUATION_ACTIONS_CLI=Object.freeze(['hp60-continuation-prepare','hp60-continuation-publish']);
const need=(ok,code)=>{if(!ok)throw Error('KRM_HP60_CONTINUATION_PUBLICATION_'+code);};
const hex=(v,n)=>typeof v==='string'&&new RegExp('^[a-f0-9]{'+n+'}$','i').test(v);
const text=args=>git(TOOL_ROOT,args).toString('utf8').trim();

export function buildHp60ContinuationRecord({release,parentAuthority,authorityParent,facts,source,ancestor,reason}){
  assertHp60Release(release);
  need(ancestor===true,'NOT_ANCESTOR');
  need(facts.repository===REPOSITORY&&facts.clean===true&&hex(facts.head,40)&&facts.head===facts.remote_tooling_sha&&
    facts.head!==P.pinned_sha,'MAIN_EXACT');
  need(source.changed_paths.length>0&&source.changed_paths.every(p=>HP60_CONTINUATION_PATHS.includes(p)),'SOURCE_SCOPE');
  const entry=parentAuthority?.release_admissions?.[P.transaction_id];
  need(entry&&(entry.executor_continuation===undefined||entry.executor_continuation.schema_version===HP60_CONTINUATION_SCHEMA)&&
    entry.tooling_pin?.tooling_sha===P.pinned_sha&&
    entry.manifest_digest===release.digest,'PARENT_ADMISSION');
  need(typeof reason==='string'&&reason.trim().length>0&&reason.length<=1000,'REASON');
  const body={schema_version:HP60_CONTINUATION_SCHEMA,transaction_id:P.transaction_id,owner_task_id:P.owner_task_id,
    pinned_sha:P.pinned_sha,pinned_fingerprint:source.pinned_fingerprint,sealed_fingerprint:release.executor.sha256,
    new_sha:facts.head,new_fingerprint:source.new_fingerprint,diff_sha256:source.diff_sha256,changed_paths:source.changed_paths,
    allowed_actions:[...HP60_CONTINUATION_ACTIONS],reason,authority_parent:authorityParent};
  return {...body,record_sha256:hp60RecordHash(body)};
}
// The parent plus exactly one executor_continuation, accepted by the real consumer for every allowed action.
export function buildHp60ContinuationProposal({release,parentAuthority,record,facts,source,ancestor}){
  const proposal=structuredClone(parentAuthority);
  proposal.release_admissions[P.transaction_id].executor_continuation=record;
  const consumer=hp60ProposalFacts({facts,proposal,parentAuthority,authorityParent:record.authority_parent,source,ancestor});
  for(const action of HP60_CONTINUATION_ACTIONS)
    need(same(validateToolingAuthority(release,proposal,consumer,action).hp60_executor_continuation,record),'CONSUMER_REJECTED');
  return proposal;
}
function liveInputs(args){
  for(const key of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_OBJECT_DIRECTORY','GIT_ALTERNATE_OBJECT_DIRECTORIES'])
    need(!process.env[key],'GIT_ENV:'+key);
  const facts={repository:text(['remote','get-url','origin']),head:text(['rev-parse','HEAD']),
    remote_tooling_sha:remote(TOOL_ROOT,MAIN_TOOLING_REF),clean:text(['status','--porcelain=v1','--untracked-files=all'])===''};
  need(hex(args['new-sha'],40)&&facts.head===args['new-sha'],'NEW_SHA');
  need(hex(args['authority-parent'],40)&&remote(TOOL_ROOT,AUTHORITY_REF)===args['authority-parent'],'AUTHORITY_PARENT_CHANGED');
  const bytes=git(TOOL_ROOT,['show',args['authority-parent']+':'+AUTHORITY_PATH]);
  return {facts,parentAuthority:JSON.parse(bytes),authorityHash:bytesHash(bytes),release:loadRelease(args.release,args['release-sha256']),
    source:hp60SourceFacts(TOOL_ROOT,P.pinned_sha,facts.head),ancestor:hp60IsAncestor(TOOL_ROOT,P.pinned_sha,facts.remote_tooling_sha)};
}
export async function hp60ContinuationAction(args){
  need(HP60_CONTINUATION_ACTIONS_CLI.includes(args.action),'ACTION');
  need(args.owner===S.owner&&args.transaction===S.transaction&&args['test-mode']!=='true','EXACT_SCOPE');
  const publish=args.action==='hp60-continuation-publish';
  if(publish)need(args.execute==='true','EXPLICIT_PUBLICATION_REQUIRED');else need(args.execute!=='true','PREPARE_READ_ONLY');
  const live=liveInputs(args),releaseRef={path:args.release,sha256:args['release-sha256'].toUpperCase()};
  if(!publish){
    const dir=outputDirectory(args.output);
    const record=buildHp60ContinuationRecord({...live,authorityParent:args['authority-parent'],reason:args.reason});
    const proposal=buildHp60ContinuationProposal({...live,record}),proposed=put(dir,'continuation-authority-proposal.json',proposal);
    const child=createAuthorityCommit({root:TOOL_ROOT,parent:args['authority-parent'],proposal,output:dir,
      messageText:'G8L-169: 登記 HP60 executor continuation record'});
    const plan={schema_version:HP60_CONTINUATION_PLAN_SCHEMA,transaction:S.transaction,owner:S.owner,
      authority_parent:args['authority-parent'],authority_before_sha256:live.authorityHash,authority_child:child,
      new_sha:live.facts.head,release:releaseRef,record,proposal:proposed,publication_argv:authorityPushArgs(child)};
    return {result:'KRM_HP60_CONTINUATION_DRAFT_READY',plan:put(dir,'continuation-publication-plan.json',plan),
      record_sha256:record.record_sha256,authority_child:child,production_touched:false,admission_published:false,lease_acquired:false};
  }
  const plan=readKrmSealInput(args['publication-plan'],args['publication-plan-sha256']);
  need(plan.schema_version===HP60_CONTINUATION_PLAN_SCHEMA&&plan.transaction===S.transaction&&plan.owner===S.owner&&
    plan.authority_parent===args['authority-parent']&&plan.authority_before_sha256===live.authorityHash&&
    plan.new_sha===live.facts.head&&same(plan.release,releaseRef)&&same(plan.publication_argv,authorityPushArgs(plan.authority_child)),'PLAN_CHANGED');
  const record=buildHp60ContinuationRecord({...live,authorityParent:plan.authority_parent,reason:plan.record?.reason});
  need(same(record,plan.record),'RECORD_CHANGED');
  const proposal=buildHp60ContinuationProposal({...live,record});
  need(same(proposal,readKrmSealInput(plan.proposal.path,plan.proposal.sha256)),'PROPOSAL_CHANGED');
  assertAuthorityCommit({root:TOOL_ROOT,parent:plan.authority_parent,child:plan.authority_child,proposal});
  need(remote(TOOL_ROOT,MAIN_TOOLING_REF)===plan.new_sha&&remote(TOOL_ROOT,AUTHORITY_REF)===plan.authority_parent,'PUBLICATION_BASE_CHANGED');
  git(TOOL_ROOT,authorityPushArgs(plan.authority_child));
  need(remote(TOOL_ROOT,AUTHORITY_REF)===plan.authority_child,'PUBLICATION_READBACK');
  return {result:'KRM_HP60_CONTINUATION_PUBLISHED',authority_sha:plan.authority_child,record_sha256:record.record_sha256,
    new_sha:plan.new_sha,production_touched:false,lease_acquired:false};
}
