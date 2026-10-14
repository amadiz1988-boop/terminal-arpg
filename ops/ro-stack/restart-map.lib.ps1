# Side-effect-free on import. Production probes run only when explicitly called.
function Read-MapSharedLog {
  param([Parameter(Mandatory=$true)][string]$Path)
  $stream=$null
  $reader=$null
  try {
    $stream=[IO.File]::Open($Path,[IO.FileMode]::Open,[IO.FileAccess]::Read,
      ([IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete))
    $reader=[IO.StreamReader]::new($stream,[Text.Encoding]::UTF8,$true)
    return $reader.ReadToEnd()
  } catch [IO.FileNotFoundException] {
    return ''
  } catch [IO.DirectoryNotFoundException] {
    return ''
  } finally {
    if($reader){$reader.Dispose()}
    if($stream){$stream.Dispose()}
  }
}

function Wait-MapReady {
  param(
    [Parameter(Mandatory=$true)][int]$NewMapId,
    [Parameter(Mandatory=$true)][int]$OldMapId,
    [Parameter(Mandatory=$true)][string]$ExpectedPath,
    [Parameter(Mandatory=$true)][string]$LogPath,
    [Parameter(Mandatory=$true)][ValidateRange(1,65535)][int]$MapPort,
    [ValidateRange(1,600000)][int]$TimeoutMilliseconds=60000,
    [ValidateRange(1,5000)][int]$PollMilliseconds=500
  )
  if($NewMapId -le 0 -or $NewMapId -eq $OldMapId){throw 'MAP_PID_NOT_NEW'}
  $watch=[Diagnostics.Stopwatch]::StartNew()
  while($watch.ElapsedMilliseconds -lt $TimeoutMilliseconds){
    $process=Get-CimInstance Win32_Process -Filter "ProcessId=$NewMapId"
    if(-not $process){throw 'REPLACEMENT_MAP_EXITED'}
    if($process.ProcessId -ne $NewMapId -or $process.Name -ine 'map-server.exe' -or
        $process.ExecutablePath -ine $ExpectedPath){throw 'REPLACEMENT_MAP_IDENTITY_MISMATCH'}
    $text=Read-MapSharedLog -Path $LogPath
    $connected=$text.Contains('Successfully logged on to Char Server')
    $announced=$text.Contains("Server is 'ready' and listening")
    $listeners=@(Get-NetTCPConnection -State Listen -LocalPort $MapPort -ErrorAction SilentlyContinue |
      Where-Object { $_.OwningProcess -eq $NewMapId })
    if($connected -and $announced -and $listeners.Count -gt 0){
      # Recheck identity after file/network probes before publishing success.
      $process=Get-CimInstance Win32_Process -Filter "ProcessId=$NewMapId"
      if(-not $process){throw 'REPLACEMENT_MAP_EXITED'}
      if($process.ProcessId -ne $NewMapId -or $process.Name -ine 'map-server.exe' -or
          $process.ExecutablePath -ine $ExpectedPath){throw 'REPLACEMENT_MAP_IDENTITY_MISMATCH'}
      return [pscustomobject]@{pid=$NewMapId;port=$MapPort;char_connected=$true;listening=$true}
    }
    $remaining=$TimeoutMilliseconds-$watch.ElapsedMilliseconds
    if($remaining -gt 0){Start-Sleep -Milliseconds ([int][Math]::Min($PollMilliseconds,$remaining))}
  }
  throw 'MAP_READY_TIMEOUT'
}
