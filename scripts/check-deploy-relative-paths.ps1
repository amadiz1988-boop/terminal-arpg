# Mechanical policy requested by PR347 R2: relative paths must use the shared helper.
param([string]$Root=(Join-Path $PSScriptRoot '..\ops\ro-stack\deploy-211'))
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
function Unwrap-DeployExpression($Node){
  while($Node -is [Management.Automation.Language.ParenExpressionAst]){$Node=$Node.Pipeline.GetPureExpression()}
  return $Node
}
function Test-DeployLengthPlusOnePair($Length,$One){
  $lengthNode=Unwrap-DeployExpression $Length
  $oneNode=Unwrap-DeployExpression $One
  return $lengthNode -is [Management.Automation.Language.MemberExpressionAst] -and $lengthNode.Member.Value -eq 'Length' -and $oneNode -is [Management.Automation.Language.ConstantExpressionAst] -and $oneNode.Value -eq 1
}
function Test-DeployLengthPlusOne($Node){
  $arg=Unwrap-DeployExpression $Node
  if($arg -isnot [Management.Automation.Language.BinaryExpressionAst] -or $arg.Operator -ne 'Plus'){return $false}
  return (Test-DeployLengthPlusOnePair $arg.Left $arg.Right) -or (Test-DeployLengthPlusOnePair $arg.Right $arg.Left)
}
$findings=@(foreach($file in Get-ChildItem -LiteralPath $Root -Recurse -File -Filter *.ps1){
  $tokens=$null;$errors=$null
  $ast=[Management.Automation.Language.Parser]::ParseFile($file.FullName,[ref]$tokens,[ref]$errors)
  if($errors.Count){throw ($errors -join '; ')}
  foreach($call in $ast.FindAll({param($n) $n -is [Management.Automation.Language.InvokeMemberExpressionAst]},$true)){
    $arg=$null
    if($call.Member.Value -eq 'Substring' -and $call.Arguments.Count -in 1,2){$arg=$call.Arguments[0]}
    elseif($call.Member.Value -eq 'Remove' -and $call.Arguments.Count -eq 2){
      $start=Unwrap-DeployExpression $call.Arguments[0]
      if($start -is [Management.Automation.Language.ConstantExpressionAst] -and $start.Value -eq 0){$arg=$call.Arguments[1]}
    }
    if(Test-DeployLengthPlusOne $arg){
      [ordered]@{code='RAW_RELATIVE_PATH_LENGTH';file=$file.FullName;line=$call.Extent.StartLineNumber}
    }
  }
})
[ordered]@{findings=$findings}|ConvertTo-Json -Depth 5 -Compress
if($findings.Count){exit 1}
