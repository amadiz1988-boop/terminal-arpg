param([Parameter(Mandatory=$true)][string]$Request,[ValidateSet('Inspect','Apply')][string]$Mode='Inspect',[switch]$Execute)
$ErrorActionPreference='Stop'
Import-Module (Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/Modules/Microsoft.PowerShell.Security/Microsoft.PowerShell.Security.psd1') -ErrorAction Stop
if($Mode -eq 'Apply' -and !$Execute){throw 'ACL_EXECUTE_REQUIRED'}
$requestObject=Get-Content -Raw -LiteralPath $Request | ConvertFrom-Json
$contract=Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'phase1a-formal-contract.json')|ConvertFrom-Json
$root=[IO.Path]::GetFullPath($requestObject.root)
if($Mode -eq 'Apply'){
 $base=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../.local/observability'))
 $isolated=(Split-Path $root -Parent) -eq $base -and (Split-Path $root -Leaf) -match '^formal-[0-9a-f]{32}$'
 $formal=$root -eq $contract.formalRoot -and $requestObject.authorization -eq $contract.policy.executionFlag
 if(!$isolated -and !$formal){throw 'ACL_ROOT_AUTHORIZATION_FENCE'}
}
$rows=@(foreach($row in $requestObject.rows){
 $path=[IO.Path]::GetFullPath($row.path)
 if(!$path.StartsWith($root+'\',[StringComparison]::OrdinalIgnoreCase) -and $path -ne $root){throw 'ACL_PATH_FENCE'}
 $ancestor=$path
 while($ancestor){if(Test-Path -LiteralPath $ancestor){if((Get-Item -LiteralPath $ancestor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'ACL_REPARSE_DENIED'}};$parent=Split-Path $ancestor -Parent;if($parent -eq $ancestor){break};$ancestor=$parent}
 $item=Get-Item -LiteralPath $path -Force
 if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'ACL_REPARSE_DENIED'}
 $acl=if($item.PSIsContainer){New-Object Security.AccessControl.DirectorySecurity}else{New-Object Security.AccessControl.FileSecurity}
 $acl.SetOwner([Security.Principal.SecurityIdentifier]$contract.acl.owner);$acl.SetAccessRuleProtection($contract.acl.protectedDacl,$false)
 foreach($grant in $row.grants){
  $sid=[Security.Principal.SecurityIdentifier]$grant.sid
  if($item.PSIsContainer){$rule=[Security.AccessControl.FileSystemAccessRule]::new($sid,$grant.rights,'ContainerInherit,ObjectInherit','None','Allow')}
  else{$rule=[Security.AccessControl.FileSystemAccessRule]::new($sid,$grant.rights,'Allow')}
  $acl.AddAccessRule($rule)
 }
 if($Mode -eq 'Apply'){Set-Acl -LiteralPath $path -AclObject $acl}
 $actual=Get-Acl -LiteralPath $path
 function AccessSignature($a){@($a.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])|ForEach-Object {'{0}:{1}:{2}:{3}:{4}:{5}' -f $_.IdentityReference.Value,[int]$_.FileSystemRights,$_.AccessControlType,$_.InheritanceFlags,$_.PropagationFlags,$_.IsInherited}|Sort-Object) -join ';'}
 $sddl=$actual.GetSecurityDescriptorSddlForm([Security.AccessControl.AccessControlSections]::All)
 $bytes=[Text.Encoding]::UTF8.GetBytes($sddl);$hash=[Security.Cryptography.SHA256]::Create();try{$sha=([BitConverter]::ToString($hash.ComputeHash($bytes))).Replace('-','').ToLowerInvariant()}finally{$hash.Dispose()}
 @{path=$path;sddl=$sddl;sha256=$sha;matches=($actual.AreAccessRulesProtected -and $actual.GetOwner([Security.Principal.SecurityIdentifier]).Value -eq $contract.acl.owner -and (AccessSignature $actual) -eq (AccessSignature $acl))}
})
ConvertTo-Json -InputObject $rows -Depth 6 -Compress
