[CmdletBinding()]
param([string]$LibraryRoot,[string]$EvidencePath)
# I-41 production marker ACL (design 2.0.3, T35 5): readable by everyone, writable only by SYSTEM/Administrators.
# The marker here is a fixture file written by the real New-ProductionMarker. The check runs under a LUA-restricted copy of the
# current token (Administrators become deny-only), which is the situation of the UAC-filtered session the design worries about.
# NOT covered: a real S4U scheduled-task token. Registering an OS task on a host that may be production is not done by tests (reported as UNKNOWN).
$ErrorActionPreference='Stop'
if(-not $LibraryRoot){$LibraryRoot=Split-Path -Parent $PSScriptRoot}
$results=[Collections.Generic.List[object]]::new()
function Require([bool]$Condition,[string]$Message){if(-not $Condition){throw $Message}}
function Case([string]$Name,[scriptblock]$Check){
  try{& $Check;$results.Add([pscustomobject]@{name=$Name;passed=$true;error=$null})}
  catch{$results.Add([pscustomobject]@{name=$Name;passed=$false;error=$_.Exception.Message;at=$_.ScriptStackTrace})}
}
. (Join-Path $PSScriptRoot 'itemdb-guard-fixture.lib.ps1')
$roots=[Collections.Generic.List[string]]::new()
try{
  . (Join-Path $LibraryRoot 'itemdb-guard.lib.ps1')
  if(-not ('LuaToken' -as [type])){
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class LuaToken {
  [DllImport("advapi32.dll",SetLastError=true)] static extern bool OpenProcessToken(IntPtr process,uint access,out IntPtr token);
  [DllImport("advapi32.dll",SetLastError=true)] static extern bool CreateRestrictedToken(IntPtr existing,uint flags,uint disableCount,IntPtr disable,uint deleteCount,IntPtr delete,uint restrictCount,IntPtr restrict,out IntPtr created);
  [DllImport("advapi32.dll",SetLastError=true)] static extern bool DuplicateTokenEx(IntPtr existing,uint access,IntPtr attributes,int level,int type,out IntPtr created);
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  // An impersonation token for the current user with Administrators turned into deny-only (DISABLE_MAX_PRIVILEGE | LUA_TOKEN).
  public static IntPtr Create() {
    IntPtr process, restricted, impersonation;
    if(!OpenProcessToken(GetCurrentProcess(), 0x2 | 0x8 | 0x1, out process)) throw new System.ComponentModel.Win32Exception();
    try {
      if(!CreateRestrictedToken(process, 0x1 | 0x4, 0, IntPtr.Zero, 0, IntPtr.Zero, 0, IntPtr.Zero, out restricted)) throw new System.ComponentModel.Win32Exception();
      try {
        if(!DuplicateTokenEx(restricted, 0xF01FF, IntPtr.Zero, 2, 2, out impersonation)) throw new System.ComponentModel.Win32Exception();
        return impersonation;
      } finally { CloseHandle(restricted); }
    } finally { CloseHandle(process); }
  }
  public static void Close(IntPtr token) { CloseHandle(token); }
}
'@
  }
  function New-MarkerFixture {
    $root=New-GuardFixtureRoot;$roots.Add($root)
    $path=Join-Path $root 'ProgramData\GhostIsland\production-slot.json'
    New-ProductionMarker -Content (New-ProductionMarkerContent -Receipt 'acl-fixture' -ApprovedBy 'fixture' -AuditHead ('A'*64)) -Path $path
    return $path
  }
  function Invoke-AsRestricted([scriptblock]$Body){
    $token=[LuaToken]::Create()
    try{
      $identity=[Security.Principal.WindowsIdentity]::new($token)
      $ctx=$identity.Impersonate()
      try{
        $principal=[Security.Principal.WindowsPrincipal]::new($identity)
        return (& $Body $principal)
      }finally{$ctx.Undo();$identity.Dispose()}
    }finally{[LuaToken]::Close($token)}
  }
  Case 'T35-5 the restricted token really has Administrators as deny-only (the test is meaningful)' {
    $isAdmin=([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    Require $isAdmin 'precondition: the test process is an elevated administrator'
    $r=Invoke-AsRestricted {param($p)$p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)}
    Require ($r -eq $false) 'restricted token still counts as Administrators'
  }
  Case 'T35-5 restricted token reads the marker (Everyone read) and the reader classifies it OK' {
    $path=New-MarkerFixture
    $text=Invoke-AsRestricted {param($p)[IO.File]::ReadAllText($path)}
    Require ($text -like '*acl-fixture*') 'restricted token could not read the marker'
    $state=Invoke-AsRestricted {param($p)(Read-ProductionMarker -Path $path).state}
    Require ($state -ceq 'OK') ('reader state under restricted token: '+$state)
  }
  Case 'T35-5 restricted token can not write, append, delete, replace, or change the ACL of the marker or its directory' {
    $path=New-MarkerFixture;$dir=Split-Path -Parent $path;$before=(Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
    $outcome=Invoke-AsRestricted {param($p)
      $r=@{}
      $r.write=$(try{[IO.File]::WriteAllText($path,'x');'WROTE'}catch{'DENIED'})
      $r.append=$(try{[IO.File]::AppendAllText($path,'x');'WROTE'}catch{'DENIED'})
      $r.delete=$(try{[IO.File]::Delete($path);'DELETED'}catch{'DENIED'})
      $r.attrs=$(try{[IO.File]::SetAttributes($path,[IO.FileAttributes]::Normal);'CHANGED'}catch{'DENIED'})
      $r.create=$(try{[IO.File]::WriteAllText((Join-Path $dir 'production-slot.broken-x.json'),'x');'CREATED'}catch{'DENIED'})
      $r.acl=$(try{$a=[IO.File]::GetAccessControl($path);$a.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new('S-1-1-0'),[Security.AccessControl.FileSystemRights]::FullControl,[Security.AccessControl.AccessControlType]::Allow));[IO.File]::SetAccessControl($path,$a);'CHANGED'}catch{'DENIED'})
      return $r}
    foreach($k in $outcome.Keys){Require ($outcome[$k] -ceq 'DENIED') ('restricted token operation '+$k+': '+$outcome[$k])}
    Require ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ceq $before -and -not [IO.File]::Exists((Join-Path $dir 'production-slot.broken-x.json'))) 'marker or directory changed'
  }
  Case 'T35-5 the full administrator token keeps the right to repair (rename) the marker' {
    $path=New-MarkerFixture;$dir=Split-Path -Parent $path
    [IO.File]::SetAttributes($path,[IO.FileAttributes]::Normal)
    [IO.File]::Move($path,(Join-Path $dir 'production-slot.broken-ok.json'))
    Require ([IO.File]::Exists((Join-Path $dir 'production-slot.broken-ok.json'))) 'administrator could not rename the marker'
  }
  Case 'T35-5 ACL audit: no write right for anyone except SYSTEM and Administrators, no inheritance, read-only attribute set' {
    $path=New-MarkerFixture
    $f=Test-ProductionMarkerAcl -Path $path;Require $f.ok ('file ACL issues: '+($f.issues -join ','))
    $d=Test-ProductionMarkerAcl -Path (Split-Path -Parent $path) -Directory;Require $d.ok ('dir ACL issues: '+($d.issues -join ','))
    Require (([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReadOnly) -ne 0) 'not read-only'
  }
  Case 'T35-5 ACL audit rejects a marker with an extra writer, with inherited rules, or a directory with an extra writer' {
    $path=New-MarkerFixture;$dir=Split-Path -Parent $path
    $everyone=[Security.Principal.SecurityIdentifier]::new('S-1-1-0')
    [IO.File]::SetAttributes($path,[IO.FileAttributes]::Normal)
    $acl=[IO.File]::GetAccessControl($path)
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($everyone,[Security.AccessControl.FileSystemRights]::Write,[Security.AccessControl.AccessControlType]::Allow))
    [IO.File]::SetAccessControl($path,$acl)
    $f=Test-ProductionMarkerAcl -Path $path
    Require (-not $f.ok -and @($f.issues|Where-Object {$_ -like 'writer:S-1-1-0'}).Count -eq 1) ('extra writer not reported: '+($f.issues -join ','))
    $path2=New-MarkerFixture
    [IO.File]::SetAttributes($path2,[IO.FileAttributes]::Normal)
    $acl2=[IO.File]::GetAccessControl($path2);$acl2.SetAccessRuleProtection($false,$true);[IO.File]::SetAccessControl($path2,$acl2)
    $g=Test-ProductionMarkerAcl -Path $path2
    Require (-not $g.ok -and $g.issues -contains 'inherited') ('inheritance not reported: '+($g.issues -join ','))
    $dir2=Split-Path -Parent (New-MarkerFixture)
    $dacl=[IO.Directory]::GetAccessControl($dir2)
    $dacl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($everyone,[Security.AccessControl.FileSystemRights]::Modify,[Security.AccessControl.AccessControlType]::Allow))
    [IO.Directory]::SetAccessControl($dir2,$dacl)
    $h=Test-ProductionMarkerAcl -Path $dir2 -Directory
    Require (-not $h.ok -and @($h.issues|Where-Object {$_ -like 'writer:*'}).Count -ge 1) ('directory writer not reported: '+($h.issues -join ','))
  }
}finally{
  foreach($r in $roots){try{Remove-GuardFixtureRoot $r}catch{}}
  $failed=@($results|Where-Object {-not $_.passed})
  $doc=[ordered]@{suite='itemdb-marker-acl';scope='Marker ACL under a LUA-restricted token; S4U scheduled-task token NOT exercised (UNKNOWN)';passed=@($results|Where-Object passed).Count;failed=$failed.Count;cases=$results}
  if($EvidencePath){[IO.File]::WriteAllText($EvidencePath,($doc|ConvertTo-Json -Depth 6),[Text.UTF8Encoding]::new($false))}
  $doc|ConvertTo-Json -Depth 6
  if($failed.Count){exit 1}
}
