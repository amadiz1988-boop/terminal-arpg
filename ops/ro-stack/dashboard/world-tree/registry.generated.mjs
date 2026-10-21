// @generated world-tree-service-gen@1 template=priced-command-service@1 inputs=04f1b58029740a73 body=bb06bf94dd8fdfd0 DO NOT EDIT: change configs and rerun
// Source: ops/ro-stack/world-tree-services/services/*.json. Edit configs, then run
// node scripts/world-tree-service-gen.mjs (dry-run) and --execute.
const deepFreeze = v => { if (v && typeof v === 'object') { Object.values(v).forEach(deepFreeze); Object.freeze(v); } return v; };
export const WORLD_TREE_REGISTRY = Object.freeze({generator: 'world-tree-service-gen@1', template: 'priced-command-service@1', inputs: '04f1b58029740a73', profile: 'production'});
export const WORLD_TREE_LEGACY_KINDS = Object.freeze(["AUCTION","CARD_SYNTHESIS","JOB_CHANGE","KAFRA","MERCHANT","REFINE"]);
export const WORLD_TREE_SERVICES = deepFreeze([]);
export const WORLD_TREE_HANDLERS = Object.freeze({});
export const WORLD_TREE_ENTRY_KINDS = Object.freeze(WORLD_TREE_SERVICES.filter(s => s.availability === 'OPEN' &&
  WORLD_TREE_HANDLERS[s.handlerId]?.HANDLER.status === 'READY').map(s => s.kind));
