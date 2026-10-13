import {KRM} from '../krm-release-identity.mjs';
import {HP60_PROFILE,HP60_PINS as P,HP60_PATHS,HP60_EVIDENCE} from '../krm-hp60-build.mjs';
import {G138_CONFIG} from '../krm-g138-build.mjs';
import {MAIN_TOOLING_REF,HP60_SUCCESSOR as S} from '../krm-hp60-successor.mjs';
export function hp60Contract(){
  const c=structuredClone(KRM);
  c.owner=P.owner;
  c.tooling_ref=MAIN_TOOLING_REF;
  c.web={...c.web,accepted_source_sha:S.web,release_commit:S.web};
  c.native={...c.native,repository:P.repository,accepted_source_sha:P.source,release_ref:P.ref,release_commit:P.release_commit};
  c.native_build={schema_version:1,profile:HP60_PROFILE,source_sha:P.source,source_tree:P.tree,
    baseline_sha:P.parent,parent_sha:P.parent,release_ref:P.ref,config_paths:[...G138_CONFIG],
    changed_runtime_paths:HP60_PATHS.slice(0,2),changed_test_paths:HP60_PATHS.slice(2),changed_config_paths:[],
    evidence:{...HP60_EVIDENCE}};
  c.rollover={...c.rollover,native_mode:'APPLY',predecessor:{...c.rollover?.predecessor,
    release:{...c.rollover?.predecessor?.release,native_sha:P.parent}}};
  return c;
}
