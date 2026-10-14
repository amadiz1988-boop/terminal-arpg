# Import defines the wrapper only; no process is started.
function New-MapConsoleProcess {
  param([string]$FilePath,[string]$WorkingDirectory,[string]$StandardOutput,[string]$StandardError)
  if(-not ('MapConsoleProcess' -as [type])){
    Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
public static class MapConsoleProcess {
  [StructLayout(LayoutKind.Sequential)] struct SA { public int size; public IntPtr descriptor; public int inherit; }
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct SI {
    public int cb; public string reserved, desktop, title;
    public uint x,y,xSize,ySize,xChars,yChars,fill,flags;
    public short show, reservedSize; public IntPtr reserved2,input,output,error;
  }
  [StructLayout(LayoutKind.Sequential)] struct PI { public IntPtr process,thread; public uint pid,tid; }
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
  static extern IntPtr CreateFile(string name,uint access,uint share,ref SA sa,uint disposition,uint flags,IntPtr template);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
  static extern bool CreateProcess(string app,StringBuilder command,IntPtr pa,IntPtr ta,bool inherit,uint flags,IntPtr env,string cwd,ref SI si,out PI pi);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  static IntPtr Open(string name,uint access,uint disposition,ref SA sa) {
    IntPtr h=CreateFile(name,access,3,ref sa,disposition,0x80,IntPtr.Zero);
    if(h==new IntPtr(-1)) throw new Win32Exception(Marshal.GetLastWin32Error());
    return h;
  }
  public static Process Start(string exe,string cwd,string stdout,string stderr) {
    SA sa=new SA {size=Marshal.SizeOf(typeof(SA)),inherit=1};
    IntPtr input=IntPtr.Zero,output=IntPtr.Zero,error=IntPtr.Zero;
    PI pi=new PI();
    try {
      input=Open("NUL",0x80000000,3,ref sa);
      output=Open(stdout,0x40000000,1,ref sa);
      error=Open(stderr,0x40000000,1,ref sa);
      SI si=new SI {cb=Marshal.SizeOf(typeof(SI)),flags=0x101,show=0,input=input,output=output,error=error};
      // CREATE_NEW_CONSOLE; STARTF_USESHOWWINDOW/SW_HIDE; inherit environment.
      if(!CreateProcess(exe,new StringBuilder("\""+exe+"\""),IntPtr.Zero,IntPtr.Zero,true,0x10,IntPtr.Zero,cwd,ref si,out pi))
        throw new Win32Exception(Marshal.GetLastWin32Error());
      return Process.GetProcessById((int)pi.pid);
    } finally {
      if(pi.thread!=IntPtr.Zero) CloseHandle(pi.thread);
      if(pi.process!=IntPtr.Zero) CloseHandle(pi.process);
      if(input!=IntPtr.Zero) CloseHandle(input);
      if(output!=IntPtr.Zero) CloseHandle(output);
      if(error!=IntPtr.Zero) CloseHandle(error);
    }
  }
}
'@
  }
  [MapConsoleProcess]::Start($FilePath,$WorkingDirectory,$StandardOutput,$StandardError)
}
