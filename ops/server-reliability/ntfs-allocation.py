"""Read-only Windows allocation metadata. No content reads or cleanup API."""
import ctypes as c
from ctypes import wintypes as w
import os, stat, time, shutil
from datetime import datetime, timezone
from collections import Counter

def utc(): return datetime.now(timezone.utc).isoformat()

class Standard(c.Structure):
    _fields_=[("AllocationSize",c.c_longlong),("EndOfFile",c.c_longlong),
              ("NumberOfLinks",w.DWORD),("DeletePending",c.c_ubyte),("Directory",c.c_ubyte)]

class FileInfo(c.Structure):
    _fields_=[("attributes",w.DWORD),("creation",w.FILETIME),("access",w.FILETIME),
              ("write",w.FILETIME),("volume",w.DWORD),("sizeHigh",w.DWORD),
              ("sizeLow",w.DWORD),("links",w.DWORD),("indexHigh",w.DWORD),("indexLow",w.DWORD)]

def file_metadata(path):
    if os.name!="nt":raise OSError("WINDOWS_REQUIRED")
    k=c.WinDLL("kernel32",use_last_error=True)
    k.CreateFileW.argtypes=[w.LPCWSTR,w.DWORD,w.DWORD,c.c_void_p,w.DWORD,w.DWORD,w.HANDLE]
    k.CreateFileW.restype=w.HANDLE
    k.GetFileInformationByHandleEx.argtypes=[w.HANDLE,c.c_int,c.c_void_p,w.DWORD]
    k.GetFileInformationByHandleEx.restype=w.BOOL
    k.GetFileInformationByHandle.argtypes=[w.HANDLE,c.POINTER(FileInfo)]
    k.GetFileInformationByHandle.restype=w.BOOL
    k.CloseHandle.argtypes=[w.HANDLE];k.CloseHandle.restype=w.BOOL
    k.GetCompressedFileSizeW.argtypes=[w.LPCWSTR,c.POINTER(w.DWORD)]
    k.GetCompressedFileSizeW.restype=w.DWORD
    # FILE_READ_ATTRIBUTES, SHARE_READ|WRITE|DELETE, OPEN_EXISTING, OPEN_REPARSE_POINT.
    handle=k.CreateFileW(path,0x80,7,None,3,0x00200000,None)
    if handle==c.c_void_p(-1).value:raise c.WinError(c.get_last_error())
    try:
        s=Standard();info=FileInfo()
        if not k.GetFileInformationByHandleEx(handle,1,c.byref(s),c.sizeof(s)):raise c.WinError(c.get_last_error())
        if not k.GetFileInformationByHandle(handle,c.byref(info)):raise c.WinError(c.get_last_error())
        if info.attributes&0x400:raise OSError("REPARSE_FILE_REJECTED")
        hi=w.DWORD();c.set_last_error(0);lo=k.GetCompressedFileSizeW(path,c.byref(hi));err=c.get_last_error()
        if lo==0xffffffff and err:raise c.WinError(err)
        return {"path":path,"logical_bytes":s.EndOfFile,"allocated_bytes":s.AllocationSize,
            "compressed_size_api_bytes":(hi.value<<32)|lo,"links":s.NumberOfLinks,
            "file_id":f"{info.volume:x}:{info.indexHigh:x}:{info.indexLow:x}",
            "compressed":bool(info.attributes&0x800),"sparse":bool(info.attributes&0x200),
            "reparse":False,"delete_pending":bool(s.DeletePending),
            "last_write_filetime":(info.write.dwHighDateTime<<32)|info.write.dwLowDateTime}
    finally:k.CloseHandle(handle)

def summarize(rows):
    groups={}
    for r in rows:groups.setdefault(r["file_id"],[]).append(r)
    unique=[];external=[];unstable=[]
    for identity,group in groups.items():
        r=group[0];unique.append(r)
        if r["links"]>len(group):external.append(identity)
        if any((x["logical_bytes"],x["allocated_bytes"],x["links"],x["last_write_filetime"]) !=
               (r["logical_bytes"],r["allocated_bytes"],r["links"],r["last_write_filetime"]) for x in group):
            unstable.append(identity)
    # This is an eligibility ceiling, never an executed uninstall/free-space receipt.
    eligible=[r for r in unique if r["file_id"] not in external+unstable and not r["delete_pending"]]
    return {"logical_bytes":sum(r["logical_bytes"] for r in rows),
        "allocated_path_sum_bytes":sum(r["allocated_bytes"] for r in rows),
        "allocated_unique_bytes":sum(r["allocated_bytes"] for r in unique),
        "compressed_size_api_unique_bytes":sum(r["compressed_size_api_bytes"] for r in unique),
        "known_duplicate_hardlink_bytes":sum(r["allocated_bytes"] for r in rows)-sum(r["allocated_bytes"] for r in unique),
        "external_hardlink_file_ids":external,"unstable_file_ids":unstable,
        "eligible_all_links_removed_allocation_ceiling_bytes":sum(r["allocated_bytes"] for r in eligible),
        "compressed_file_count":sum(r["compressed"] for r in rows),
        "sparse_file_count":sum(r["sparse"] for r in rows),
        "delete_pending_count":sum(r["delete_pending"] for r in rows)}

def scan_allocated(root,seconds=120,max_files=50000,metadata=file_metadata):
    root=os.path.abspath(root);start=time.monotonic();rows=[];errors=[];skips=[]
    # Reject reparse components, including an explicitly supplied root.
    cursor=root
    while True:
        s=os.lstat(cursor)
        if stat.S_ISLNK(s.st_mode) or getattr(s,"st_file_attributes",0)&0x400:
            raise ValueError("REPARSE_ROOT_COMPONENT_REJECTED")
        parent=os.path.dirname(cursor)
        if parent==cursor:break
        cursor=parent
    before=shutil.disk_usage(root);stack=[root];complete=True;directories=0
    while stack:
        if time.monotonic()-start>seconds or len(rows)>=max_files:complete=False;break
        path=stack.pop()
        try:
            s=os.lstat(path)
            if stat.S_ISLNK(s.st_mode) or getattr(s,"st_file_attributes",0)&0x400:skips.append(path);continue
            if stat.S_ISDIR(s.st_mode):
                directories+=1
                with os.scandir(path) as entries:
                    for entry in entries:
                        if time.monotonic()-start>seconds:complete=False;break
                        stack.append(entry.path)
                continue
            if stat.S_ISREG(s.st_mode):
                r=metadata(path);r["mtime_utc"]=datetime.fromtimestamp(s.st_mtime,timezone.utc).isoformat();rows.append(r)
        except OSError as e:errors.append({"path":path,"error":str(e)})
    after=shutil.disk_usage(root)
    return {"schema":"ntfs-allocation-audit-v1","observed_time":utc(),"root":root,
        "traversal":"COMPLETE_ACCESSIBLE_NAMESPACE" if complete else "BOUNDED_PARTIAL",
        "file_count":len(rows),"directory_count":directories,"elapsed_seconds":round(time.monotonic()-start,3),
        **summarize(rows),"errors":errors,"skipped_reparse_paths":skips,
        "volume_before":dict(zip(("total","used","free"),before)),
        "volume_after":dict(zip(("total","used","free"),after)),
        "last_modified_range":[min((r["mtime_utc"] for r in rows),default=None),max((r["mtime_utc"] for r in rows),default=None)],
        "extension_counts":dict(Counter(os.path.splitext(r["path"])[1].lower() for r in rows)),
        "files":rows,"mutation":False,
        "limits":"Data-stream allocation only; directory/MFT/ADS not included. Not an atomic snapshot. External hardlinks excluded from eligibility. Uninstall coverage/open handles/snapshot retention unproven; zero guaranteed reclaim until verified removal receipt."}
