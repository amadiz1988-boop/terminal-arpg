// G8L-183: report files added next to the files a release manages. Health,
// acceptance and finalize check every managed file by hash (modify, replace and
// delete fail there); a file nobody manages was not looked at. This lists, for
// each directory holding a managed Web or asset file, the regular files and
// links that no bundle row names. Report only: it never changes a verdict,
// because the production content outside the manifest has not been inventoried.
import fs from 'node:fs';
import path from 'node:path';

export const UNMANAGED_SAMPLE=20;
export function unmanagedFiles(root,bundle){
  const rows=[...(bundle.files||[]),...(bundle.native||[]),...(bundle.config||[])].filter(r=>typeof r?.path==='string');
  const managed=new Set(rows.map(r=>r.path.toLowerCase())),dirs=new Set((bundle.files||[]).map(r=>path.posix.dirname(r.path)));
  const found=[];
  for(const dir of [...dirs].sort()){
    let entries;try{entries=fs.readdirSync(path.join(root,dir),{withFileTypes:true});}catch{continue;}
    for(const e of entries){
      const rel=dir==='.'?e.name:dir+'/'+e.name;
      if((e.isFile()||e.isSymbolicLink()) && !managed.has(rel.toLowerCase()))found.push(rel);
    }
  }
  found.sort();
  return {count:found.length,directories:dirs.size,sample:found.slice(0,UNMANAGED_SAMPLE)};
}
