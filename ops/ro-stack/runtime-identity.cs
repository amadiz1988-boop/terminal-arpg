using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;

// One physical-path and process-generation boundary for all lifecycle callers.
public sealed class RuntimeProcessLease : IDisposable {
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern SafeFileHandle CreateFile(string path, uint access, uint share, IntPtr security, uint mode, uint flags, IntPtr template);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern uint GetFinalPathNameByHandle(SafeFileHandle file, StringBuilder path, uint size, uint flags);
  [DllImport("kernel32.dll", SetLastError=true)]
  static extern SafeProcessHandle OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll", SetLastError=true)]
  static extern bool GetProcessTimes(SafeProcessHandle process, out long created, out long exited, out long kernel, out long user);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern bool QueryFullProcessImageName(SafeProcessHandle process, uint flags, StringBuilder path, ref int size);
  [DllImport("kernel32.dll", SetLastError=true)]
  static extern bool TerminateProcess(SafeProcessHandle process, uint code);
  [DllImport("kernel32.dll", SetLastError=true)]
  static extern uint WaitForSingleObject(SafeProcessHandle process, uint milliseconds);

  readonly SafeProcessHandle handle;
  public int Id { get; private set; }
  public string Path { get; private set; }
  public long CreationTicks { get; private set; }
  RuntimeProcessLease(SafeProcessHandle h) { handle=h; }

  // Reject network/device namespaces before opening anything (no UNC probes).
  // Opening the target follows junctions/symlinks and expands real 8.3 aliases.
  public static string ResolvePath(string path) {
    if (String.IsNullOrWhiteSpace(path)) return null;
    try {
      path=path.Replace('/', '\\');
      if (path.StartsWith(@"\\?\", StringComparison.Ordinal)) path=path.Substring(4);
      if (path.StartsWith(@"\\", StringComparison.Ordinal) || path.Length<3 || path[1]!=':' || path[2]!='\\') return null;
      path=System.IO.Path.GetFullPath(path);
      if (path.Length>3) path=path.TrimEnd('\\');
      using (var file=CreateFile(path,0,7,IntPtr.Zero,3,0x02000000,IntPtr.Zero)) {
        if (file.IsInvalid) return null;
        var buffer=new StringBuilder(32768);
        uint length=GetFinalPathNameByHandle(file,buffer,(uint)buffer.Capacity,0);
        if (length==0 || length>=buffer.Capacity) return null;
        string final=buffer.ToString();
        if (final.StartsWith(@"\\?\",StringComparison.Ordinal)) final=final.Substring(4);
        if (final.Length<3 || final[1]!=':' || final[2]!='\\') return null;
        return final.TrimEnd('\\');
      }
    } catch (ArgumentException) { return null; }
      catch (NotSupportedException) { return null; }
      catch (IOException) { return null; }
      catch (UnauthorizedAccessException) { return null; }
  }

  public static RuntimeProcessLease Open(int pid, string expectedPath, long expectedCreationTicks) {
    if (pid<=0 || expectedCreationTicks<=0) throw new InvalidOperationException("RUNTIME_PROCESS_GENERATION_REQUIRED");
    string expected=ResolvePath(expectedPath);
    if (expected==null) throw new InvalidOperationException("RUNTIME_PROCESS_PATH_UNRESOLVED");
    // The same handle is used for identity, wait and termination. Never reopen by PID.
    var h=OpenProcess(0x00100000|0x1000|0x0001,false,pid);
    if (h.IsInvalid) { h.Dispose(); throw new Win32Exception(Marshal.GetLastWin32Error(),"RUNTIME_PROCESS_OPEN_FAILED"); }
    var lease=new RuntimeProcessLease(h);
    try {
      long created,exited,kernel,user;
      var image=new StringBuilder(32768);int size=image.Capacity;
      if (!GetProcessTimes(h,out created,out exited,out kernel,out user) || !QueryFullProcessImageName(h,0,image,ref size))
        throw new Win32Exception(Marshal.GetLastWin32Error(),"RUNTIME_PROCESS_IDENTITY_UNAVAILABLE");
      lease.Id=pid;lease.Path=ResolvePath(image.ToString());lease.CreationTicks=DateTime.FromFileTimeUtc(created).Ticks;
      // Win32_Process.CreationDate truncates FILETIME to microseconds (0..9 ticks).
      long delta=lease.CreationTicks-expectedCreationTicks;
      if (lease.HasExited || delta<0 || delta>9 || !String.Equals(lease.Path,expected,StringComparison.OrdinalIgnoreCase))
        throw new InvalidOperationException("RUNTIME_PROCESS_GENERATION_CHANGED");
      return lease;
    } catch { lease.Dispose(); throw; }
  }
  public bool HasExited {
    get {
      uint result=WaitForSingleObject(handle,0);
      if (result==0) return true;
      if (result==258) return false;
      throw new Win32Exception(Marshal.GetLastWin32Error(),"RUNTIME_PROCESS_WAIT_FAILED");
    }
  }
  public void Terminate() {
    if (HasExited) throw new InvalidOperationException("RUNTIME_PROCESS_ALREADY_EXITED");
    if (!TerminateProcess(handle,1)) throw new Win32Exception(Marshal.GetLastWin32Error(),"RUNTIME_PROCESS_STOP_FAILED");
  }
  public bool WaitForExit(int milliseconds) {
    uint result=WaitForSingleObject(handle,(uint)milliseconds);
    if (result==0) return true;
    if (result==258) return false;
    throw new Win32Exception(Marshal.GetLastWin32Error(),"RUNTIME_PROCESS_WAIT_FAILED");
  }
  public void Dispose() { handle.Dispose(); }
}
