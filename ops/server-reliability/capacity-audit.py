"""Metadata-only capacity attribution. Explicit --scan; never deletes/moves."""
import os, sys, json, time, stat, argparse, shutil
from pathlib import Path
from datetime import datetime, timezone
ROOT = Path(__file__).resolve().parents[2]
def utc(ts=None):
    return datetime.fromtimestamp(time.time() if ts is None else ts, timezone.utc).isoformat()
def category(path):
    p=path.replace("\\","/").lower()
    if "/.git/objects/" in p: return "GIT_OBJECTS"
    if any(s in p for s in ("/krm-transactions/","/deployment-receipts/","/deploy-receipts/")): return "KRM_DEPLOYMENT_EVIDENCE"
    if p.endswith(".dmp") or "/crash-capture/" in p: return "CRASH_EVIDENCE"
    if "/mariadb" in p and any(s in p for s in ("/data/","/mysql/")): return "MARIADB"
    if any(s in p for s in ("/private-assets/","/ro/client/","/ro-assets/","/client-assets/")): return "PRIVATE_ASSETS"
    if "/ghost-island-production/" in p: return "PRODUCTION_OTHER"
    if any(s in p for s in ("/cache/","/code cache/","/gpucache/")) and any(s in p for s in ("/google/","/brave","/microsoft/edge","/codex/","/openai/")): return "BROWSER_APP_CACHE"
    if "/logs/" in p or p.endswith(".log"): return "LOGS"
    if "/.codex/worktrees/" in p or "/.tmp-" in p: return "CODEX_OR_LEGACY_WORKTREES"
    if any(s in p for s in ("/.codex/attachments/","/.codex/visualizations/","/artifacts/","/test-results/")): return "ARTIFACTS"
    if any(s in p for s in ("/build/","/builds/","/bin/debug/","/bin/release/","/x64/","/node_modules/")): return "BUILD_DEPENDENCIES"
    if any(s in p for s in ("/temp/","/tmp/","/.cache/")): return "TEMP_OR_PACKAGE_CACHE"
    if "/source/" in p or "/.chatgpt-projects/" in p: return "SOURCE_REPOS_OTHER"
    if any(s in p for s in ("/windows/","/recovery/","/system volume information/")) or p.endswith(("pagefile.sys","swapfile.sys","hiberfil.sys")): return "WINDOWS_SYSTEM"
    return "OTHER"
def policy(kind):
    keep=kind in {"GIT_OBJECTS","KRM_DEPLOYMENT_EVIDENCE","CRASH_EVIDENCE","MARIADB","PRIVATE_ASSETS","PRODUCTION_OTHER","CODEX_OR_LEGACY_WORKTREES","SOURCE_REPOS_OTHER","WINDOWS_SYSTEM"}
    return {"CAN_DELETE":"NO_AUTHORIZATION","CAN_MOVE":"NO_AUTHORIZATION","MUST_KEEP":keep,
            "UNKNOWN":"owner/activity/recoverability unverified" if not keep else "retirement not authorized"}
def row(path):
    return {"PATH":path,"SIZE":0,"FILE_COUNT":0,"MIN_MTIME":None,"MAX_MTIME":None}
def add(r,size,count,lo,hi):
    r["SIZE"]+=size;r["FILE_COUNT"]+=count
    if lo is not None:r["MIN_MTIME"]=lo if r["MIN_MTIME"] is None else min(lo,r["MIN_MTIME"])
    if hi is not None:r["MAX_MTIME"]=hi if r["MAX_MTIME"] is None else max(hi,r["MAX_MTIME"])
def scan(root,seconds=900,max_entries=10000000):
    root=os.path.abspath(root);start=time.monotonic();before=shutil.disk_usage(root)
    stack=[root];dirs={root:row(root)};classes={};errors=[];skipped=[];entries=0;files=0;largest=[]
    hardlinks=set();duplicate_link_bytes=0;identity_unavailable=0;complete=True
    while stack:
        directory=stack.pop()
        if time.monotonic()-start>seconds or entries>=max_entries:complete=False;break
        try:
            with os.scandir(directory) as children:
                for entry in children:
                    entries+=1
                    if entries>=max_entries or time.monotonic()-start>seconds:
                        complete=False;break
                    try:
                        s=entry.stat(follow_symlinks=False)
                        if entry.is_symlink() or getattr(s,"st_file_attributes",0)&0x400:
                            if len(skipped)<1000:skipped.append(entry.path)
                            continue
                        if stat.S_ISDIR(s.st_mode):
                            dirs[entry.path]=row(entry.path);stack.append(entry.path);continue
                        if not stat.S_ISREG(s.st_mode):continue
                        files+=1;kind=category(entry.path);r=classes.setdefault(kind,row(kind))
                        add(r,s.st_size,1,s.st_mtime,s.st_mtime)
                        add(dirs[directory],s.st_size,1,s.st_mtime,s.st_mtime)
                        if not s.st_ino or not s.st_nlink:identity_unavailable+=1
                        if s.st_nlink>1 and s.st_ino:
                            key=(s.st_dev,s.st_ino)
                            if key in hardlinks:duplicate_link_bytes+=s.st_size
                            else:hardlinks.add(key)
                        if s.st_size>=512*1024**2:
                            largest.append({"PATH":entry.path,"SIZE":s.st_size,"MTIME":utc(s.st_mtime),"OWNER_CATEGORY":kind,**policy(kind)})
                            largest=sorted(largest,key=lambda x:x["SIZE"],reverse=True)[:80]
                    except OSError as e:
                        if len(errors)<1000:errors.append({"path":entry.path,"error":type(e).__name__})
        except OSError as e:
            if len(errors)<1000:errors.append({"path":directory,"error":type(e).__name__})
    for p in sorted(dirs,key=len,reverse=True):
        if p!=root:
            parent=os.path.dirname(p)
            if parent in dirs:
                r=dirs[p];add(dirs[parent],r["SIZE"],r["FILE_COUNT"],r["MIN_MTIME"],r["MAX_MTIME"])
    def finish(r):
        r=dict(r);lo=r.pop("MIN_MTIME");hi=r.pop("MAX_MTIME")
        r["LAST_MODIFIED_RANGE"]=[utc(lo) if lo is not None else None,utc(hi) if hi is not None else None]
        r["OWNER_CATEGORY"]=category(r["PATH"]+"/_");r.update(policy(r["OWNER_CATEGORY"]));return r
    after=shutil.disk_usage(root)
    roots=[finish(r) for p,r in dirs.items() if p!=root and os.path.dirname(p)==root]
    top=[finish(r) for p,r in sorted(dirs.items(),key=lambda x:x[1]["SIZE"],reverse=True)[:350]]
    interesting=[finish(r) for p,r in dirs.items() if
        os.path.basename(p).lower() in {"worktrees",".git","objects","crash-capture","krm-transactions","backups","deploy-receipts","mariadb","data","attachments","visualizations","private-assets"}
        or p.lower().endswith(("\\ghost-island-production\\ro-stack","\\source\\ghost-island-rathena"))]
    return {"schema":"capacity-audit-v1","observed_time":utc(),"root":root,"elapsed_seconds":round(time.monotonic()-start,2),
        "traversal":"COMPLETE_ACCESSIBLE_NAMESPACE" if complete else "BOUNDED_PARTIAL",
        "size_semantics":"LOGICAL_FILE_LENGTHS; directory drilldowns overlap; category totals exclusive. Physical allocation, compression/sparse and inaccessible data remain UNKNOWN.",
        "volume_before":dict(zip(("total","used","free"),before)),"volume_after":dict(zip(("total","used","free"),after)),
        "entries":entries,"file_count":files,"directory_count":len(dirs),"logical_bytes":dirs[root]["SIZE"],
        "known_duplicate_hardlink_bytes":duplicate_link_bytes,"logical_after_known_duplicate_links":dirs[root]["SIZE"]-duplicate_link_bytes,
        "hardlink_identity_unavailable_count":identity_unavailable,"physical_allocation":"NOT_MEASURED",
        "categories":[{**finish(v),"OWNER_CATEGORY":k,**policy(k)} for k,v in sorted(classes.items(),key=lambda x:x[1]["SIZE"],reverse=True)],
        "root_directories":sorted(roots,key=lambda x:x["SIZE"],reverse=True),"top_directories":top,"target_directories":interesting[:2000],
        "largest_files":largest,"errors":errors,"skipped_reparse_paths":skipped,"mutation":False}
def main():
    p=argparse.ArgumentParser();p.add_argument("--scan",action="store_true");p.add_argument("--root",default="C:\\");p.add_argument("--name");p.add_argument("--seconds",type=int,default=900)
    p.add_argument("--allocated",action="store_true",help="Windows metadata allocation scan; bounded exact root")
    a=p.parse_args()
    if not a.scan:print(json.dumps({"result":"NOT_RUN","mode":"DRY_RUN"}));return
    import re
    if not re.fullmatch(r"g8l31-[a-zA-Z0-9_-]{1,100}",a.name or ""):raise ValueError("NAME_REQUIRED")
    base=ROOT/".local"/"observability";base.mkdir(parents=True,exist_ok=True)
    if base.resolve()!=base.absolute():raise ValueError("REPARSE_OUTPUT_REJECTED")
    if a.allocated:
        import importlib.util
        spec=importlib.util.spec_from_file_location("ntfs",Path(__file__).with_name("ntfs-allocation.py"))
        module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
        result=module.scan_allocated(a.root,seconds=a.seconds)
    else:result=scan(a.root,a.seconds)
    out=base/(a.name+".json")
    with out.open("x",encoding="utf-8") as f:json.dump(result,f,ensure_ascii=False,indent=2)
    print(json.dumps({"result":"PASS","meaning":"AUDIT_CAPTURE_NOT_CAPACITY_GATE","output":str(out),"logical_bytes":result["logical_bytes"],"allocated_bytes":result.get("allocated_unique_bytes"),"files":result["file_count"],"errors":len(result["errors"]),"traversal":result["traversal"],"free":result["volume_after"]["free"]}))
if __name__=="__main__":main()
