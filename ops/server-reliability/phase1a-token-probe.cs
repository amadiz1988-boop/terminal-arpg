using System;
using System.IO;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Collections.Generic;
public static class Phase1TokenProbe {
  [DllImport("advapi32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool SetFileSecurity(string file,uint info,byte[] descriptor);
  public static void RestoreDacl(string path,string sddl) {
    var sd=new System.Security.AccessControl.RawSecurityDescriptor(sddl);
    if((sd.ControlFlags & System.Security.AccessControl.ControlFlags.DiscretionaryAclAutoInherited)!=0)
      sd.SetFlags(sd.ControlFlags | System.Security.AccessControl.ControlFlags.DiscretionaryAclAutoInheritRequired);
    var bytes=new byte[sd.BinaryLength];sd.GetBinaryForm(bytes,0);
    if(!SetFileSecurity(path,4,bytes))throw new Win32Exception();
  }
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("advapi32.dll",SetLastError=true)] static extern bool OpenProcessToken(IntPtr process,uint access,out IntPtr token);
  public static object ProcessIdentity(IntPtr process) {
    IntPtr token=IntPtr.Zero;
    try {
      if(!OpenProcessToken(process,10,out token))throw new Win32Exception();
      using(var identity=new WindowsIdentity(token)) {
        var groups=new List<string>();foreach(var g in identity.Groups)groups.Add(g.Value);
        var principal=new WindowsPrincipal(identity);
        return new {identity=identity.Name,sid=identity.User.Value,groups=groups,
          perfmonEnabled=principal.IsInRole(new SecurityIdentifier("S-1-5-32-558")),
          administratorEnabled=principal.IsInRole(WindowsBuiltInRole.Administrator),isSystem=identity.IsSystem};
      }
    } finally {if(token!=IntPtr.Zero)CloseHandle(token);}
  }
  [DllImport("advapi32.dll",SetLastError=true)] static extern bool CreateRestrictedToken(IntPtr token,uint flags,uint disabled,IntPtr disable,uint priv,IntPtr delete,uint count,IntPtr restrict,out IntPtr result);
  [StructLayout(LayoutKind.Sequential)] struct SidEntry {public IntPtr sid;public uint attributes;}
  static object Access(IntPtr token,string[] readPaths,string[] writePaths) {
    using(WindowsIdentity.Impersonate(token)) {
      var identity=WindowsIdentity.GetCurrent();var groups=new List<string>();foreach(var g in identity.Groups)groups.Add(g.Value);
      var reads=new Dictionary<string,bool>();var writes=new Dictionary<string,bool>();
      foreach(var path in readPaths) {try {using(var f=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.ReadWrite)){f.ReadByte();} reads[path]=true;}catch(UnauthorizedAccessException){reads[path]=false;}}
      // Open existing files without writing any bytes; no config corruption even if ACL fails.
      foreach(var path in writePaths) {try {using(var f=new FileStream(path,FileMode.Open,FileAccess.Write,FileShare.ReadWrite)){} writes[path]=true;}catch(UnauthorizedAccessException){writes[path]=false;}}
      return new {identity=identity.Name,sid=identity.User.Value,groups=groups,read=reads,write=writes};
    }
  }
  public static object Current(string[] reads,string[] writes) {
    using(var identity=WindowsIdentity.GetCurrent())return Access(identity.Token,reads,writes);
  }
  public static object Ordinary(string[] reads,string[] writes) {
    var sid=new SecurityIdentifier("S-1-5-32-545");var b=new byte[sid.BinaryLength];sid.GetBinaryForm(b,0);IntPtr sp=Marshal.AllocHGlobal(b.Length),entry=Marshal.AllocHGlobal(Marshal.SizeOf(typeof(SidEntry))),t=IntPtr.Zero;
    try {Marshal.Copy(b,0,sp,b.Length);Marshal.StructureToPtr(new SidEntry{sid=sp,attributes=0},entry,false);using(var current=WindowsIdentity.GetCurrent()){if(!CreateRestrictedToken(current.Token,1,0,IntPtr.Zero,0,IntPtr.Zero,1,entry,out t))throw new Win32Exception();}return Access(t,reads,writes);}
    finally {if(t!=IntPtr.Zero)CloseHandle(t);Marshal.FreeHGlobal(entry);Marshal.FreeHGlobal(sp);}
  }
}
