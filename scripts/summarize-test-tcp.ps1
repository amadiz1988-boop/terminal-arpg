param([string]$SummaryPath = $env:GITHUB_STEP_SUMMARY)
$ErrorActionPreference = 'Stop'
try {
    $states = @(Get-NetTCPConnection -ErrorAction Stop | Group-Object State | Sort-Object Name | ForEach-Object {
        [pscustomobject]@{ state = [string]$_.Name; count = [int]$_.Count }
    })
    $record = [pscustomobject]@{ capturedAt = [DateTime]::UtcNow.ToString('o'); states = $states }
    $json = ConvertTo-Json -InputObject $record -Depth 4
    Write-Output $json
    if ($SummaryPath) {
        @('### Failed test job: TCP states (machine-wide snapshot)', '```json', $json, '```') |
            Out-File -FilePath $SummaryPath -Append -Encoding utf8
    }
} catch {
    $message = 'TCP_STATE_SUMMARY_UNAVAILABLE: ' + $_.Exception.Message
    Write-Warning $message
    if ($SummaryPath) { $message | Out-File -FilePath $SummaryPath -Append -Encoding utf8 }
    exit 1
}
