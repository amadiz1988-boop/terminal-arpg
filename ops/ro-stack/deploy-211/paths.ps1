# One Windows pathname policy for admission and every filesystem consumer (including Node).
param([string]$EncodedPaths)
$DefaultProductionRoot='C:\Users\Administrator\ghost-island-production\ro-stack'
if(-not ('Deploy211.NativePath' -as [type])){
  Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;
namespace Deploy211 {
  public static class NativePath {
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern SafeFileHandle CreateFileW(string path, uint access, uint share, IntPtr security, uint creation, uint flags, IntPtr template);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern uint GetFinalPathNameByHandleW(SafeFileHandle file, StringBuilder path, uint size, uint flags);
    public static string Resolve(string path) {
      // Metadata-only handle; share read/write/delete and allow directories. Never read file contents.
      using (var file = CreateFileW(path, 0, 7, IntPtr.Zero, 3, 0x02000000, IntPtr.Zero)) {
        if (file.IsInvalid) throw new Win32Exception(Marshal.GetLastWin32Error());
        var result = new StringBuilder(512);
        uint length = GetFinalPathNameByHandleW(file, result, (uint)result.Capacity, 0);
        if (length >= result.Capacity) {
          result.Capacity = checked((int)length + 1);
          length = GetFinalPathNameByHandleW(file, result, (uint)result.Capacity, 0);
        }
        if (length == 0 || length >= result.Capacity) throw new Win32Exception(Marshal.GetLastWin32Error());
        return result.ToString();
      }
    }
  }
}
'@
}
function Assert-DeployLocalPath([string]$Path){
  if([IO.Path]::GetPathRoot($Path) -notmatch '^[A-Za-z]:\\$'){throw 'PATH_NOT_LOCAL'}
}
function Normalize-DeployPath([string]$Path){
  if(-not $Path){return ''}
  $full=[IO.Path]::GetFullPath($Path)
  # Validate the normalized namespace, not a blacklist of user spellings.
  Assert-DeployLocalPath $full
  $tail=[Collections.Generic.List[string]]::new()
  $ancestor=$full
  while(-not (Test-Path -LiteralPath $ancestor)){
    $parent=[IO.Path]::GetDirectoryName($ancestor)
    if(-not $parent){throw 'PATH_VOLUME_UNAVAILABLE'}
    $tail.Insert(0,[IO.Path]::GetFileName($ancestor))
    $ancestor=$parent
  }
  # Refuse reparse points before final-path resolution could hide their presence.
  $cursor=$ancestor
  while($cursor){
    $item=Get-Item -LiteralPath $cursor -Force
    if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw "LINK_REFUSED: $cursor"}
    $cursor=[IO.Path]::GetDirectoryName($cursor)
  }
  # The OS resolves 8.3 and DOS drive mappings; VOLUME_NAME_DOS returns a \\?\ prefix.
  $native=[Deploy211.NativePath]::Resolve($ancestor)
  $full=$native.Substring(4)
  Assert-DeployLocalPath $full
  # Preserve API pathname casing only when the OS confirms the same long DOS path.
  if($full.Equals($ancestor,[StringComparison]::OrdinalIgnoreCase)){$full=$ancestor}
  $full=[IO.Path]::GetFullPath($full)
  foreach($part in $tail){$full=Join-Path $full $part}
  if($full.Length -gt 3){return $full.TrimEnd('\')}
  return $full
}
# Operands must be results of Normalize-DeployPath, never user spellings.
function Get-DeployRelativePath([string]$Root,[string]$Path){
  $prefix=$Root.TrimEnd('\')+'\'
  if($Path.Length -le $prefix.Length -or -not $Path.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase)){return $null}
  return $Path.Substring($prefix.Length)
}
function Test-DeployPathWithin([string]$Root,[string]$Path,[switch]$AllowSame){
  if($AllowSame -and $Path.Equals($Root,[StringComparison]::OrdinalIgnoreCase)){return $true}
  return $null -ne (Get-DeployRelativePath $Root $Path)
}
if($EncodedPaths){
  [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
  try{
    $paths=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($EncodedPaths))|ConvertFrom-Json
    $normalized=@($paths|ForEach-Object{Normalize-DeployPath ([string]$_)})
    [ordered]@{paths=$normalized;production_parent=Split-Path -Parent (Normalize-DeployPath $DefaultProductionRoot)}|ConvertTo-Json -Compress
  }catch{[Console]::Error.WriteLine($_.Exception.Message);exit 2}
}
