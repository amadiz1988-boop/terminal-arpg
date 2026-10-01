[CmdletBinding()]
param([Parameter(Mandatory)][string]$Package,[Parameter(Mandatory)][string]$ReadOnlyProduction)
$ErrorActionPreference='Stop'
$packageRoot=(Resolve-Path -LiteralPath $Package).Path
$productionRoot=(Resolve-Path -LiteralPath $ReadOnlyProduction).Path
if ($packageRoot.StartsWith($productionRoot,[StringComparison]::OrdinalIgnoreCase)) {throw 'ISOLATION_REQUIRED'}
$m=Get-Content -LiteralPath (Join-Path $packageRoot 'manifest-review.json') -Raw | ConvertFrom-Json
if($m.deployable -ne $false){throw 'SOURCE_REVIEW_PACKAGE_REQUIRED'}
$isoRoot=Join-Path $packageRoot ('rollback-test-'+[Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $isoRoot | Out-Null
$metadata=@(); $proof=@()
foreach($r in $m.changes){
 if($r.path -notmatch '^ops/ro-stack/dashboard/[a-z0-9.-]+$'){throw 'PATH_NOT_AUTHORIZED'}
 $target=[IO.Path]::GetFullPath((Join-Path $isoRoot $r.path))
 if(!$target.StartsWith($isoRoot+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw 'OUTSIDE_ISOLATED_ROOT'}
 New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
 $live=Join-Path $productionRoot $r.path
 $meta=$null
 if($r.production_preimage -eq 'PRESENT'){
  if((Get-FileHash -LiteralPath $live).Hash.ToLowerInvariant() -ne $r.production_preimage_sha256){throw 'PREIMAGE_DRIFT'}
  $item=Get-Item -LiteralPath $live; $acl=Get-Acl -LiteralPath $live
  $meta=[ordered]@{path=$r.path;present=$true;sha256=$r.production_preimage_sha256;length=$item.Length;attributes=[int]$item.Attributes;lastWriteUtcTicks=$item.LastWriteTimeUtc.Ticks;creationUtcTicks=$item.CreationTimeUtc.Ticks;sddl=$acl.Sddl;owner=$acl.Owner}
  Copy-Item -LiteralPath (Join-Path $packageRoot $r.rollback_preimage) -Destination $target
  Set-Acl -LiteralPath $target -AclObject $acl
 }else{
  if(Test-Path -LiteralPath $live){throw 'EXPECTED_ABSENT'}
  $meta=[ordered]@{path=$r.path;present=$false;sha256=$null}
 }
 $metadata+=$meta
 # Simulate candidate bytes only inside the verified isolated directory.
 Copy-Item -LiteralPath (Join-Path $packageRoot $r.candidate_file) -Destination $target
 if((Get-FileHash -LiteralPath $target).Hash.ToLowerInvariant() -ne $r.sha256){throw 'CANDIDATE_MISMATCH'}
 if($meta.present){
  Copy-Item -LiteralPath (Join-Path $packageRoot $r.rollback_preimage) -Destination $target
  Set-Acl -LiteralPath $target -AclObject $acl
  $item=Get-Item -LiteralPath $target
  $item.CreationTimeUtc=[DateTime]::new($meta.creationUtcTicks,[DateTimeKind]::Utc)
  $item.LastWriteTimeUtc=[DateTime]::new($meta.lastWriteUtcTicks,[DateTimeKind]::Utc)
  $item.Attributes=[IO.FileAttributes]$meta.attributes
  if((Get-FileHash -LiteralPath $target).Hash.ToLowerInvariant() -ne $meta.sha256){throw 'RESTORE_HASH'}
  if((Get-Acl -LiteralPath $target).Sddl -ne $meta.sddl){throw 'RESTORE_ACL'}
  if((Get-Item -LiteralPath $target).LastWriteTimeUtc.Ticks -ne $meta.lastWriteUtcTicks){throw 'RESTORE_TIME'}
  if((Get-Item -LiteralPath $target).CreationTimeUtc.Ticks -ne $meta.creationUtcTicks){throw 'RESTORE_CREATION_TIME'}
  if([int](Get-Item -LiteralPath $target).Attributes -ne $meta.attributes){throw 'RESTORE_ATTRIBUTES'}
  if((Get-Item -LiteralPath $target).Length -ne $meta.length){throw 'RESTORE_LENGTH'}
 }else{
  # Exact single-file cleanup, never recursive; target was checked inside isoRoot above.
  Remove-Item -LiteralPath $target
  if(Test-Path -LiteralPath $target){throw 'RESTORE_ABSENT'}
 }
 $proof+=@{path=$r.path;pass=$true;restored=$r.production_preimage}
}
$metadata | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath (Join-Path $packageRoot 'rollback-metadata.json') -Encoding utf8
@{kind='REAL_POWERSHELL_ISOLATED_BYTE_ACL_ROUNDTRIP';pass=$true;isolatedRoot=$isoRoot;checks=$proof;productionTouched=$false;nativeRestart=$false} | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath (Join-Path $packageRoot 'rollback-proof.json') -Encoding utf8
Write-Output ('ROLLBACK_PASS changed='+$proof.Count+' absent='+@($metadata|Where-Object{!$_.present}).Count)
