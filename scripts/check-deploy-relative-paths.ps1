# Mechanical policy requested by PR347 R2: relative paths must use the shared helper.
param([string]$Root=(Join-Path $PSScriptRoot '..\ops\ro-stack\deploy-211'))
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
function Unwrap-DeployExpression($Node){
  while($Node -is [Management.Automation.Language.ParenExpressionAst]){$Node=$Node.Pipeline.GetPureExpression()}
  return $Node
}
$findings=@(foreach($file in Get-ChildItem -LiteralPath $Root -Recurse -File -Filter *.ps1|Where-Object{$_.Name -like 'deploy-211*' -or $_.Name -like 'rollback-211*'}){
  $tokens=$null;$errors=$null
  $ast=[Management.Automation.Language.Parser]::ParseFile($file.FullName,[ref]$tokens,[ref]$errors)
  if($errors.Count){throw ($errors -join '; ')}
  foreach($call in $ast.FindAll({param($n) $n -is [Management.Automation.Language.InvokeMemberExpressionAst]},$true)){
    if($call.Member.Value -ne 'Substring' -or $call.Arguments.Count -ne 1){continue}
    $arg=Unwrap-DeployExpression $call.Arguments[0]
    if($arg -isnot [Management.Automation.Language.BinaryExpressionAst] -or $arg.Operator -ne 'Plus'){continue}
    $left=Unwrap-DeployExpression $arg.Left
    $right=Unwrap-DeployExpression $arg.Right
    if($left -is [Management.Automation.Language.MemberExpressionAst] -and $left.Member.Value -eq 'Length' -and $right -is [Management.Automation.Language.ConstantExpressionAst] -and $right.Value -eq 1){
      [ordered]@{code='RAW_RELATIVE_PATH_LENGTH';file=$file.FullName;line=$call.Extent.StartLineNumber}
    }
  }
})
[ordered]@{findings=$findings}|ConvertTo-Json -Depth 5 -Compress
if($findings.Count){exit 1}
