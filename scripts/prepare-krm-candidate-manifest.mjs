import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {manifestDigest,validateHeader,validateFiles,expectedPayload} from '../ops/ro-stack/web-complete-manifest.mjs';
import {KRM} from '../ops/ro-stack/krm-release-identity.mjs';
import {readKrmPayloadAssetManifest} from '../ops/ro-stack/krm-private-asset-gate.mjs';

export function withNativeCommit(original,nativeSha) {
  if(original.manifest_digest!==manifestDigest(original))throw Error('INPUT_MANIFEST_DIGEST_MISMATCH');
  if(nativeSha!==KRM.native.accepted_source_sha)throw Error('EXACT_NATIVE_AUTHORITY_REQUIRED');
  const candidate=structuredClone(original);
  candidate.candidate_native_commit=nativeSha;
  candidate.manifest_digest=manifestDigest(candidate);
  validateHeader(candidate);
  return candidate;
}

export function prepareCandidate({input,output}) {
  const before=fs.readFileSync(input),original=JSON.parse(before);
  const candidate=withNativeCommit(original,KRM.native.accepted_source_sha);
  const destination=path.resolve(output);
  for(const root of [candidate.production_root,candidate.candidate_root]) {
    const relative=path.relative(path.resolve(root),destination);
    if(!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative))throw Error('EXTERNAL_ARTIFACT_REQUIRED');
  }
  fs.writeFileSync(destination,JSON.stringify(candidate,null,2)+'\n',{flag:'wx'});
  const saved=JSON.parse(fs.readFileSync(destination,'utf8'));
  validateHeader(saved);
  const assets=readKrmPayloadAssetManifest(saved.private_asset_checkout_root);
  const expected=expectedPayload(saved.candidate_root,saved.web_git_sha,assets);
  const verified=validateFiles(saved,{candidateRoot:saved.candidate_root,productionRoot:saved.production_root,expected});
  if(!before.equals(fs.readFileSync(input)))throw Error('INPUT_MANIFEST_CHANGED');
  return {preparation_only:true,formal_admission:false,production_touched:false,
    manifest:destination,manifest_digest:saved.manifest_digest,...verified};
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const args=process.argv.slice(2);
  if(args.length!==4||args[0]!=='--input'||args[2]!=='--output')throw Error('EXACT_INPUT_OUTPUT_REQUIRED');
  console.log(JSON.stringify(prepareCandidate({input:args[1],output:args[3]})));
}
