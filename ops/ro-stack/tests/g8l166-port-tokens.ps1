param([Parameter(Mandatory=$true)][string]$File,[string]$Function)
$ErrorActionPreference='Stop';$tokens=$null;$errors=$null
$ast=[System.Management.Automation.Language.Parser]::ParseFile([IO.Path]::GetFullPath($File),[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'PORT_PARSE_FAILED'}
if($Function){
  $f=$ast.FindAll({param($n)$n -is [System.Management.Automation.Language.FunctionDefinitionAst]},$false)|Where-Object Name -eq $Function
  if(@($f).Count -ne 1){throw 'PORT_FUNCTION_REQUIRED'}
  $tokens=$tokens|Where-Object {$_.Extent.StartOffset -ge $f.Extent.StartOffset -and $_.Extent.EndOffset -le $f.Extent.EndOffset}
}
$rows=@($tokens|Where-Object {$_.Kind -notin @('NewLine','Comment','EndOfInput')}|
  ForEach-Object {[ordered]@{kind=[string]$_.Kind;text=$_.Text.Replace("`r`n","`n")}})
$json=ConvertTo-Json -InputObject $rows -Depth 5 -Compress
$hash=[Security.Cryptography.SHA256]::Create()
try {[BitConverter]::ToString($hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($json))).Replace('-','').ToLowerInvariant()}
finally {$hash.Dispose()}
