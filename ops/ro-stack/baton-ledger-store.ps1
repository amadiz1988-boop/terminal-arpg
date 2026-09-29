# Phase 2A fixture host only. FileShare.None denies competing handles and deletion;
# the lock file is permanent and never stolen by PID, age, TTL or unlink.
param([Parameter(Mandatory)][string]$Root, [Parameter(Mandatory)][string]$NodePath)
$ErrorActionPreference = 'Stop'
$lockHandle = $null
$proposalProcess = $null
function Write-Flushed([string]$File, [byte[]]$Bytes) {
    $stream = [IO.FileStream]::new($File, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
    try { $stream.Write($Bytes, 0, $Bytes.Length); $stream.Flush($true) } finally { $stream.Dispose() }
}
function Assert-NoReparse([string]$File) {
    if ((Test-Path -LiteralPath $File) -and ((Get-Item -LiteralPath $File -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'REPARSE_PATH_FORBIDDEN' }
}
try {
    if (-not $IsWindows) { throw 'WINDOWS_STORE_REQUIRED' }
    $Root = [IO.Path]::GetFullPath($Root)
    $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
    if (-not $Root.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -or -not ([IO.Path]::GetFileName($Root)).StartsWith('baton-fixture-')) { throw 'ISOLATED_ROOT_REQUIRED' }
    $cursor = $Root
    while ($cursor) { Assert-NoReparse $cursor; $cursor = [IO.Path]::GetDirectoryName($cursor) }
    $drive = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($Root))
    if ($drive.DriveType -ne [IO.DriveType]::Fixed -or $drive.DriveFormat -ne 'NTFS') { throw 'LOCAL_NTFS_REQUIRED' }
    if (-not (Test-Path -LiteralPath $Root -PathType Container)) { throw 'FIXTURE_ROOT_MISSING' }
    $packet = [Console]::In.ReadToEnd() | ConvertFrom-Json -AsHashtable -DateKind String
    foreach ($name in @('ledger.lock', 'state.json', 'registered.json', 'commit.pending', 'evidence')) { Assert-NoReparse (Join-Path $Root $name) }
    try { $lockHandle = [IO.FileStream]::new((Join-Path $Root 'ledger.lock'), [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None) }
    catch [IO.IOException] { throw 'LEDGER_LOCK_BUSY' }
    # Tests coordinate actual competing processes through these fixture-only hooks.
    if ($packet.lock_signal) { [IO.File]::WriteAllText((Join-Path $Root 'lock-held.signal'), 'held') }
    if ($packet.hold_lock_ms) { Start-Sleep -Milliseconds ([Math]::Min(10000, [int]$packet.hold_lock_ms)) }
    $stateFile = Join-Path $Root 'state.json'
    $registered = Join-Path $Root 'registered.json'
    $pending = Join-Path $Root 'commit.pending'
    if (Test-Path -LiteralPath $pending) { throw 'COMMIT_OUTCOME_UNKNOWN:PROJECT_CONTROL_DECISION_REQUIRED' }
    $snapshot = $null
    if ($packet.mode -eq 'INITIALIZE') {
        if ((Test-Path -LiteralPath $registered) -or (Test-Path -LiteralPath $stateFile)) { throw 'LEDGER_ALREADY_REGISTERED' }
    } else {
        if (-not (Test-Path -LiteralPath $registered) -or -not (Test-Path -LiteralPath $stateFile)) { throw 'LEDGER_MISSING:PROJECT_CONTROL_DECISION_REQUIRED' }
        $registration = [IO.File]::ReadAllText($registered) | ConvertFrom-Json -AsHashtable -DateKind String
        if ($registration.authority_id -ne $packet.authority_id -or $registration.root -ne $Root) { throw 'AUTHORITY_REGISTRATION_CONFLICT' }
        try { $snapshot = [IO.File]::ReadAllText($stateFile) | ConvertFrom-Json -AsHashtable -DateKind String }
        catch { throw 'LEDGER_CORRUPT:PROJECT_CONTROL_DECISION_REQUIRED' }
    }
    $start = [Diagnostics.ProcessStartInfo]::new()
    $start.FileName = $NodePath
    $start.ArgumentList.Add((Join-Path $PSScriptRoot 'baton-ledger-isolated-store.mjs'))
    $start.ArgumentList.Add('--proposal')
    $start.UseShellExecute = $false; $start.CreateNoWindow = $true
    $start.RedirectStandardInput = $true; $start.RedirectStandardOutput = $true; $start.RedirectStandardError = $true
    $proposalProcess = [Diagnostics.Process]::new(); $proposalProcess.StartInfo = $start
    $null = $proposalProcess.Start()
    $inputJson = @{root=$Root; snapshot=$snapshot; packet=$packet} | ConvertTo-Json -Depth 100 -Compress
    $outputTask = $proposalProcess.StandardOutput.ReadToEndAsync()
    $errorTask = $proposalProcess.StandardError.ReadToEndAsync()
    $proposalProcess.StandardInput.Write($inputJson); $proposalProcess.StandardInput.Close()
    if (-not $proposalProcess.WaitForExit(20000)) { $proposalProcess.Kill($true); throw 'PROPOSAL_TIMEOUT' }
    $proposal = $outputTask.GetAwaiter().GetResult() | ConvertFrom-Json -AsHashtable -DateKind String
    if (-not $proposal.ok) { throw $proposal.error }
    if ($proposal.changed) {
        Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class BatonNativeMove {
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool MoveFileEx(string source, string destination, uint flags);
}
'@
        $utf8 = [Text.UTF8Encoding]::new($false)
        # Establish uncertainty before any evidence/snapshot I/O that can fail. Never
        # auto-delete this marker on failure, including ENOSPC/flush/partial writes.
        Write-Flushed $pending ($utf8.GetBytes((@{snapshot_hash=$proposal.state.snapshot_hash} | ConvertTo-Json -Compress)))
        $evidenceDir = Join-Path $Root 'evidence'
        $null = [IO.Directory]::CreateDirectory($evidenceDir)
        foreach ($blob in $packet.evidence) {
            if ($blob.hash -notmatch '^[0-9a-f]{64}$') { throw 'INVALID_EVIDENCE_REF' }
            $bytes = [Convert]::FromBase64String($blob.base64)
            $actual = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)).ToLowerInvariant()
            if ($actual -cne $blob.hash) { throw 'EVIDENCE_HASH_MISMATCH' }
            $file = Join-Path $evidenceDir ($blob.hash + '.blob'); Assert-NoReparse $file
            if (Test-Path -LiteralPath $file) {
                if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant() -cne $blob.hash) { throw 'EVIDENCE_UNAVAILABLE' }
            } else { Write-Flushed $file $bytes }
        }
        if ($packet.mode -eq 'INITIALIZE') {
            Write-Flushed $registered ($utf8.GetBytes((@{root=$Root; authority_id=$packet.authority_id} | ConvertTo-Json -Compress)))
        }
        $tempState = Join-Path $Root ('snapshot-' + [Guid]::NewGuid().ToString() + '.tmp')
        $bytes = $utf8.GetBytes(($proposal.state | ConvertTo-Json -Depth 100 -Compress))
        if ($packet.fault -eq 'partial-write') {
            Write-Flushed $tempState $bytes[0..([Math]::Min(31, $bytes.Length-1))]
            throw 'INJECTED_PARTIAL_WRITE'
        }
        Write-Flushed $tempState $bytes
        if ($packet.fault -eq 'before-replace') { [Environment]::Exit(91) }
        if ($packet.fault -eq 'flush-failure') { throw 'INJECTED_FLUSH_FAILURE:PROJECT_CONTROL_DECISION_REQUIRED' }
        # Same directory, no cross-volume/copy fallback. Readers also hold ledger.lock.
        if (-not [BatonNativeMove]::MoveFileEx($tempState, $stateFile, 9)) { throw ('ATOMIC_REPLACE_FAILED:' + [Runtime.InteropServices.Marshal]::GetLastWin32Error()) }
        if ($packet.fault -eq 'after-replace') { [Environment]::Exit(92) }
        $barrier = [IO.FileStream]::new($stateFile, [IO.FileMode]::Open, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
        try { $barrier.Flush($true) } finally { $barrier.Dispose() }
        [IO.File]::Delete($pending)
        if ($packet.fault -eq 'after-commit') { [Environment]::Exit(93) }
    }
    # Process-crash tests do not establish storage-device power-loss guarantees.
    @{ok=$true; result=$proposal.result; changed=$proposal.changed; runtime_activated=$false; power_loss_durability='DURABILITY_UNPROVEN'} | ConvertTo-Json -Depth 100 -Compress
} catch {
    @{ok=$false; error=$_.Exception.Message; PROJECT_CONTROL_DECISION_REQUIRED=$true} | ConvertTo-Json -Compress
    exit 1
} finally {
    if ($proposalProcess) { if (-not $proposalProcess.HasExited) { $proposalProcess.Kill($true) }; $proposalProcess.Dispose() }
    if ($lockHandle) { $lockHandle.Dispose() }
}
