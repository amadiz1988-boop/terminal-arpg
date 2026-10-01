// Read-only SCM configuration and real restricted-token filesystem probes.
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.ComponentModel;
using System.Collections.Generic;
public static class ScmAdmissionReadback {
    [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern IntPtr OpenSCManager(string m,string d,uint a);
    [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern IntPtr OpenService(IntPtr m,string n,uint a);
    [DllImport("advapi32.dll", SetLastError=true)] static extern bool QueryServiceConfig2(IntPtr s,uint level,IntPtr b,uint size,out uint needed);
    [DllImport("advapi32.dll")] static extern bool CloseServiceHandle(IntPtr h);
    [DllImport("advapi32.dll", SetLastError=true)] static extern bool CreateRestrictedToken(IntPtr token,uint flags,uint disabled,IntPtr disable,uint privileges,IntPtr delete,uint restricted,IntPtr restrict,out IntPtr result);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    [StructLayout(LayoutKind.Sequential)] struct Failure { public uint reset; public IntPtr reboot,command; public uint count; public IntPtr actions; }
    [StructLayout(LayoutKind.Sequential)] struct SidEntry { public IntPtr sid; public uint attributes; }
    public static object FailureActions(string name) {
        IntPtr manager=OpenSCManager(null,null,1),service=IntPtr.Zero,buffer=IntPtr.Zero;
        try {
            if(manager==IntPtr.Zero)throw new Win32Exception();
            service=OpenService(manager,name,1);if(service==IntPtr.Zero)throw new Win32Exception();
            uint needed;QueryServiceConfig2(service,2,IntPtr.Zero,0,out needed);
            if(needed<1||needed>65536)throw new Exception("SCM_BUFFER_INVALID");
            buffer=Marshal.AllocHGlobal((int)needed);
            if(!QueryServiceConfig2(service,2,buffer,needed,out needed))throw new Win32Exception();
            var f=(Failure)Marshal.PtrToStructure(buffer,typeof(Failure));
            if(f.count>8)throw new Exception("UNBOUNDED_ACTIONS");
            var actions=new List<object>();
            for(int i=0;i<f.count;i++)actions.Add(new {type=Marshal.ReadInt32(f.actions,i*8),delayMs=Marshal.ReadInt32(f.actions,i*8+4)});
            return new {resetSeconds=f.reset,actions=actions,reboot=Marshal.PtrToStringUni(f.reboot),command=Marshal.PtrToStringUni(f.command)};
        } finally {if(buffer!=IntPtr.Zero)Marshal.FreeHGlobal(buffer);if(service!=IntPtr.Zero)CloseServiceHandle(service);if(manager!=IntPtr.Zero)CloseServiceHandle(manager);}
    }
    public static object OrdinaryAccess(string root) {
        // DISABLE_MAX_PRIVILEGE plus restricting SID BUILTIN\Users: every access
        // must also be granted to Users. No account creation, no credential use.
        var sid=new SecurityIdentifier("S-1-5-32-545");var bytes=new byte[sid.BinaryLength];sid.GetBinaryForm(bytes,0);
        IntPtr sidPtr=Marshal.AllocHGlobal(bytes.Length),entry=Marshal.AllocHGlobal(Marshal.SizeOf(typeof(SidEntry))),restricted=IntPtr.Zero;
        try {
            Marshal.Copy(bytes,0,sidPtr,bytes.Length);Marshal.StructureToPtr(new SidEntry {sid=sidPtr,attributes=0},entry,false);
            using(var current=WindowsIdentity.GetCurrent()) {
                if(!CreateRestrictedToken(current.Token,1,0,IntPtr.Zero,0,IntPtr.Zero,1,entry,out restricted))throw new Win32Exception();
            }
            var writes=new Dictionary<string,bool>();bool read;
            using(WindowsIdentity.Impersonate(restricted)) {
                foreach(var dir in new[]{"app","data","logs","protected"}) {
                    try {File.WriteAllText(Path.Combine(root,dir,"ordinary-deny.txt"),"unexpected");writes[dir]=true;}
                    catch(UnauthorizedAccessException){writes[dir]=false;}
                }
                try {File.ReadAllText(Path.Combine(root,"app","read-proof.txt"));read=true;}
                catch(UnauthorizedAccessException){read=false;}
            }
            return new {mode="ACTUAL_RESTRICTED_TOKEN_BUILTIN_USERS_NOT_SEPARATE_ACCOUNT",writes=writes,appRead=read};
        } finally {if(restricted!=IntPtr.Zero)CloseHandle(restricted);Marshal.FreeHGlobal(entry);Marshal.FreeHGlobal(sidPtr);}
    }
}
