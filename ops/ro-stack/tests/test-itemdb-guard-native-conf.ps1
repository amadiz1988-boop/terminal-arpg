# G8L-211: component regressions against Native's shared T31f conf contract.
# Fixture authority: ghost-island-rathena origin/pr84, 8d24e2ce08492d07b7ae657c578ddc1f4cd58df8.
# No Native binary, DB, process, task, production conf or slot-identity discovery is used.
# Until a checked-in fixtures/t31f is supplied, pass an absolute -NativeFixtureRoot explicitly.
[CmdletBinding()]
param([string]$LibraryRoot,[string]$NativeFixtureRoot,[string]$EvidencePath,[string]$FixtureWorkRoot)
$ErrorActionPreference='Stop'
if(-not $LibraryRoot){$LibraryRoot=Split-Path -Parent $PSScriptRoot}
$repo=Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $PSScriptRoot))
if(-not $FixtureWorkRoot){$FixtureWorkRoot=Join-Path $repo '.local\itemdb-guard-fixtures'}
$root=$null
$ready=$false
$planned=30
$results=[Collections.Generic.List[object]]::new()
$caseIds=@('f1-production','f2-late-import','f3-case-insensitive','f4-ignored-lines','f5-required-syntax','f6-required-reset','f7-missing-import','f8-monster-after-items','f9-long-required')
$keys=@('item_db_health_mode','item_db_required_files','item_db_max_skipped','item_db_min_entries')
$manifestSha256=$null
$pinnedManifestSha256='02706ab6de9b719861f726d9721d9ae1973b0f7d5f65a2a0250990f1436f68f8'
function Require([bool]$Condition,[string]$Message){if(-not $Condition){throw $Message}}
function Case([string]$Name,[scriptblock]$Check){
  try{& $Check;$results.Add([pscustomobject]@{name=$Name;passed=$true;error=$null})}
  catch{$results.Add([pscustomobject]@{name=$Name;passed=$false;error=$_.Exception.Message})}
}
function Assert-Sequence($Actual,$Expected,[string]$Label){
  $a=@();if($null -ne $Actual){$a=@($Actual|ForEach-Object {$_})}
  $e=@();if($null -ne $Expected){$e=@($Expected|ForEach-Object {$_})}
  # Ordinal element checks deliberately detect case folding and preserve order/duplicates.
  Require (@($a).Count -eq @($e).Count) ($Label+': expected '+(@($e) -join ' | ')+'; got '+(@($a) -join ' | '))
  for($i=0;$i -lt @($e).Count;$i++){
    Require ([string]::Equals([string]$a[$i],[string]$e[$i],[StringComparison]::Ordinal)) ($Label+': element '+$i+' expected '+$e[$i]+'; got '+$a[$i])
  }
}
function Get-NativeFixtureInteger([string]$Token,[string]$Key){
  # Test-only oracle: committed strlib.cpp config_switch + battle_set_value range/default.
  # Keep it independent of ConvertFrom-RathenaSwitch (one of the production functions under test).
  # This suite's inputs fit int32; overflow/platform-dependent strtol behavior is outside its scope.
  if($Token -iin @('on','yes','oui','ja','si','sim')){$number=[long]1}
  elseif($Token -iin @('off','no','non','nein','nao')){$number=[long]0}
  else{
    $number=[long]0
    $match=[regex]::Match($Token,'^\s*([+-]?)(0[xX][0-9a-fA-F]+|0[0-7]*|[1-9][0-9]*)')
    if($match.Success){
      $digits=$match.Groups[2].Value
      if($digits.StartsWith('0x',[StringComparison]::OrdinalIgnoreCase)){$number=[Convert]::ToInt64($digits.Substring(2),16)}
      elseif($digits.StartsWith('0')){$number=[Convert]::ToInt64($digits,8)}
      else{$number=[Convert]::ToInt64($digits,10)}
      if($match.Groups[1].Value -ceq '-'){$number=-$number}
      Require ($number -ge [int]::MinValue -and $number -le [int]::MaxValue) 'fixture integer exceeds the test oracle int32 domain'
    }
  }
  $maximum=if($Key -ceq 'item_db_health_mode'){2}else{[int]::MaxValue}
  $default=if($Key -ceq 'item_db_min_entries'){20000}else{0}
  if($number -lt 0 -or $number -gt $maximum){return $default}
  return [int]$number
}
function Expected-Faults($FixtureCase){
  foreach($a in $FixtureCase.ambiguous_lines){':ambiguous_line:{0}:{1}' -f $a.file,$a.line}
  foreach($m in $FixtureCase.missing_imports){':import_missing:'+$m.target}
}
function Expected-Source($Entry){
  if($Entry.file -ceq '(default)'){return 'default'}
  return '{0}:{1}' -f $Entry.file,$Entry.line
}
function Put-Conf([string]$Name,[string]$Text){
  $dir=Join-Path $root $Name
  $conf=Join-Path $dir 'conf'
  [IO.Directory]::CreateDirectory($conf)|Out-Null
  [IO.File]::WriteAllText((Join-Path $conf 'battle_athena.conf'),$Text,[Text.UTF8Encoding]::new($false))
  return $dir
}
function Fixture-Slot([bool]$Protected){
  # A supplied slot avoids all host/production identity queries. Only the real S6 guard is exercised.
  return [pscustomobject]@{
    protected=$Protected;policy_code=$null;registration=$null;pending=$null;pending_code=$null
    policy=[pscustomobject]@{required_files=@($manifest.required_files_main);native_mode_required=2;approved_baseline=$null}
  }
}
# Import is expected to be side-effect-free; fail immediately if it attempts host discovery.
function Get-ScheduledTask {throw 'TEST_MUST_NOT_QUERY_REAL_TASK'}
function Get-SlotHostFacts {throw 'TEST_MUST_NOT_QUERY_REAL_HOST'}
try{
  # Setup is a counted failure, not a silent fixture skip. Import at script scope so functions persist.
  try{
    if(-not $NativeFixtureRoot){$NativeFixtureRoot=Join-Path $PSScriptRoot 'fixtures\t31f'}
    Require ([IO.Path]::IsPathRooted($NativeFixtureRoot) -and $NativeFixtureRoot -notmatch '^[A-Za-z]:($|[^\\/])') 'NativeFixtureRoot must be a full absolute path to the shared Native tools/itemdb-health/fixtures/t31f directory'
    $NativeFixtureRoot=[IO.Path]::GetFullPath($NativeFixtureRoot)
    $manifestPath=Join-Path $NativeFixtureRoot 'cases.json'
    Require ([IO.File]::Exists($manifestPath)) ('Shared T31f fixture missing: '+$manifestPath+'. Supply -NativeFixtureRoot with the full absolute path to the pinned Native tools/itemdb-health/fixtures/t31f directory; no fixture is copied or skipped.')
    $manifestSha256=(Get-FileHash -LiteralPath $manifestPath -Algorithm SHA256).Hash.ToLowerInvariant()
    Require ($manifestSha256 -ceq $pinnedManifestSha256) 'Native cases.json does not match the pinned PR84 manifest SHA256'
    $manifest=[IO.File]::ReadAllText($manifestPath)|ConvertFrom-Json
    Require ($manifest.fixture -ceq 'T31f' -and $manifest.entry -ceq 'conf/battle_athena.conf') 'unexpected Native fixture schema/entry'
    Assert-Sequence -Actual @($manifest.cases|ForEach-Object {$_.case}) -Expected $caseIds -Label 'Native manifest f1-f9 coverage'
    foreach($fixtureCase in $manifest.cases){
      $fixturePath=Join-Path $NativeFixtureRoot $fixtureCase.case
      Require ([IO.File]::Exists((Join-Path $fixturePath $manifest.entry))) ('missing shared case entry: '+$fixtureCase.case)
      Assert-Sequence -Actual @($fixtureCase.effective.PSObject.Properties|ForEach-Object {$_.Name}) -Expected $keys -Label ($fixtureCase.case+' manifest keys')
    }
    foreach($module in @('itemdb-guard.lib.ps1','rathena-conf.lib.ps1','slot-identity.lib.ps1','itemdb-guard-state.lib.ps1','itemdb-guard-launch.lib.ps1')){
      Require ([IO.File]::Exists((Join-Path $LibraryRoot $module))) ('missing module: '+$module)
    }
    . (Join-Path $LibraryRoot 'itemdb-guard.lib.ps1')
    $root=Join-Path $FixtureWorkRoot ([guid]::NewGuid().ToString('N'))
    [IO.Directory]::CreateDirectory($root)|Out-Null
    $ready=$true
    $results.Add([pscustomobject]@{name='setup shared T31f f1-f9 and existing guard import';passed=$true;error=$null})
  }catch{
    $results.Add([pscustomobject]@{name='setup shared T31f f1-f9 and existing guard import';passed=$false;error=$_.Exception.Message})
  }
  if($ready){
    foreach($fixtureCase in $manifest.cases){
      Case ('shared '+$fixtureCase.case+' effective values, provenance and explicit faults') {
        $fixturePath=Join-Path $NativeFixtureRoot $fixtureCase.case
        $graph=Read-RathenaConfGraph -RathenaRoot $fixturePath -RootFile $manifest.entry -Keys $keys -Dialect Battle
        $guard=Get-MapItemDbGuardConf -RathenaRoot $fixturePath
        foreach($key in $keys){
          $expected=$fixtureCase.effective.$key
          $entry=Get-RathenaConfValue $graph $key
          if($expected.file -ceq '(default)'){
            # The graph reports assignments, not battle_set_defaults. f9 omits min_entries on purpose.
            Require ($null -eq $entry -and $expected.line -eq 0) ($key+' should have no explicit assignment')
          }else{
            Require ($null -ne $entry) ($key+' assignment missing')
            Require ($entry.file -ceq $expected.file -and $entry.line -eq $expected.line) ($key+' source differs from Native manifest')
            if($key -cne 'item_db_required_files'){
              # Native checks all four settings. max/min stay graph-only, not invented S6 fields;
              # compare semantic switch/base-0/default values through the bounded test-only oracle.
              $semantic=Get-NativeFixtureInteger -Token $entry.value -Key $key
              Require ($semantic -eq $expected.value) ($key+' semantic value differs: '+$entry.value)
            }
          }
        }
        Require ($guard.mode -eq $fixtureCase.effective.item_db_health_mode.value) ('mode differs: '+$guard.mode)
        Require ($guard.mode_source -ceq (Expected-Source $fixtureCase.effective.item_db_health_mode)) 'mode provenance differs'
        Assert-Sequence -Actual $guard.required_files -Expected $fixtureCase.effective.item_db_required_files.files -Label 'normalized required files'
        Require ($guard.required_source -ceq (Expected-Source $fixtureCase.effective.item_db_required_files)) 'required-files provenance differs'
        Assert-Sequence -Actual $graph.faults -Expected @(Expected-Faults $fixtureCase) -Label 'graph diagnostics'
        Assert-Sequence -Actual $guard.faults -Expected @(Expected-Faults $fixtureCase) -Label 'S6 diagnostics'
        Assert-Sequence -Actual $guard.files -Expected $graph.files -Label 'S6 visited files'
        if($fixtureCase.case -ceq 'f9-long-required'){
          $line=[IO.File]::ReadAllLines((Join-Path $fixturePath $manifest.entry))[1]
          Require ([Text.Encoding]::UTF8.GetByteCount($line) -gt 1023 -and $line.IndexOf('missing.yml',[StringComparison]::Ordinal) -ge 1023) 'f9 no longer crosses the Native 1023-byte boundary'
          Require ((Get-RathenaConfValue $graph 'item_db_max_skipped').line -eq 3) 'logical-line reader swallowed the following setting'
        }
      }
    }
    foreach($id in @('f4-ignored-lines','f7-missing-import')){
      Case ($id+' protected S6 fails closed despite Native continuing') {
        $fixtureCase=@($manifest.cases|Where-Object {$_.case -ceq $id})[0]
        $fixturePath=Join-Path $NativeFixtureRoot $id
        $verdict=Test-MapItemDbFiles -RathenaRoot $fixturePath -Slot (Fixture-Slot $true)
        $expected=@(Expected-Faults $fixtureCase|ForEach-Object {'ITEMDB_GUARD_CONF_MISMATCH'+$_})
        # The shared conf-only fixture intentionally has no item DB. Ignore unrelated S1/S7 codes,
        # but require exactly the S6 faults; missing-import must not be mistaken for Native rejection.
        $actual=@($verdict.codes|Where-Object {$_.StartsWith('ITEMDB_GUARD_CONF_MISMATCH',[StringComparison]::Ordinal)})
        Assert-Sequence -Actual $actual -Expected $expected -Label 'protected S6 refusal codes'
        Require ($actual.Count -gt 0) 'protected conf fault did not block'
        Require ($verdict.guard.mode -eq $fixtureCase.effective.item_db_health_mode.value) 'fail-closed guard lost Native effective mode'
      }
    }
    Case 'f7 unprotected S6 missing import is an explicit warning, never silently ignored' {
      $fixtureCase=@($manifest.cases|Where-Object {$_.case -ceq 'f7-missing-import'})[0]
      $verdict=Test-MapItemDbFiles -RathenaRoot (Join-Path $NativeFixtureRoot $fixtureCase.case) -Slot (Fixture-Slot $false)
      $warnings=@($verdict.warnings|Where-Object {$_.StartsWith('ITEMDB_GUARD_CONF_MISMATCH',[StringComparison]::Ordinal)})
      Assert-Sequence -Actual $warnings -Expected @('ITEMDB_GUARD_CONF_MISMATCH:import_missing:conf/import/missing.txt') -Label 'unprotected warning'
      Require (@($verdict.codes|Where-Object {$_.StartsWith('ITEMDB_GUARD_CONF_MISMATCH',[StringComparison]::Ordinal)}).Count -eq 0) 'unprotected import diagnostic became a blocking S6 fault'
    }
    # itemdb_health.hpp:48-100: full-line trim, one surrounding double-quote pair,
    # comma ONLY, entry trim/drop empties, backslash conversion, repeated ./ removal, ordinal case.
    $grammar=@(
      @{name='full line spaces and CRLF';raw='"DB\One File.yml, ./db/two.yml "';files=@('DB/One File.yml','db/two.yml')},
      @{name='semicolon is not a separator';raw='db/a.yml;db/b.yml';files=@('db/a.yml;db/b.yml')},
      @{name='quoted empty resets list';raw='  ""  ';files=@()},
      @{name='empty comma entries are dropped';raw=',, a.yml , ,b.yml,,';files=@('a.yml','b.yml')},
      @{name='normalize backslash and repeated leading dot slash';raw='.\././DB\One.yml,././db/two.yml';files=@('DB/One.yml','db/two.yml')},
      @{name='path case is preserved and distinct';raw='DB/Custom.yml,db/custom.yml';files=@('DB/Custom.yml','db/custom.yml')},
      @{name='special string retains inline comment text';raw='a.yml,b.yml // literal';files=@('a.yml','b.yml // literal')},
      @{name='single quotes are literal';raw="'DB\One.yml'";files=@("'DB/One.yml'")},
      @{name='only one surrounding double quote pair removed';raw='""DB\One.yml""';files=@('"DB/One.yml"')}
    )
    foreach($syntax in $grammar){
      Case ('required grammar '+$syntax.name) {
        $fixturePath=Put-Conf ('grammar-'+[guid]::NewGuid().ToString('N')) ("item_db_health_mode: 2`r`nitem_db_required_files: "+$syntax.raw+"`r`nitem_db_max_skipped: 7`r`n")
        $guard=Get-MapItemDbGuardConf -RathenaRoot $fixturePath
        Assert-Sequence -Actual $guard.required_files -Expected $syntax.files -Label $syntax.name
        Require ($guard.required_source -ceq 'conf/battle_athena.conf:2') 'required provenance lost'
        Require ($guard.mode -eq 2 -and @($guard.faults).Count -eq 0) 'valid Native syntax was rejected'
      }
    }
    # battle_set_value uses config_switch (strtol base 0 plus localized on/off), then range/default.
    # No new S6 API is required: these checks use the existing mode/mode_source fields.
    foreach($modeCase in @(
      @{name='case insensitive ON';raw='ON';value=1},
      @{name='localized oui switch';raw='oui';value=1},
      @{name='base zero hexadecimal';raw='0x2';value=2},
      @{name='out of range defaults';raw='3';value=0},
      @{name='negative defaults';raw='-1';value=0},
      @{name='numeric token before comment';raw='2 // on';value=2}
    )){
      Case ('mode Native config_switch '+$modeCase.name) {
        $fixturePath=Put-Conf ('mode-'+[guid]::NewGuid().ToString('N')) ('item_db_health_mode: '+$modeCase.raw+"`nitem_db_required_files: a.yml`n")
        $guard=Get-MapItemDbGuardConf -RathenaRoot $fixturePath
        Require ($guard.mode -eq $modeCase.value) ('expected Native mode '+$modeCase.value+'; got '+$guard.mode)
        Require ($guard.mode_source -ceq 'conf/battle_athena.conf:1') 'default fallback lost the assigning source'
        Require (@($guard.faults).Count -eq 0) 'Native switch/default was treated as a parse fault'
      }
    }
    Case 'absent N1 settings keep Native defaults without fabricating graph assignments' {
      $fixturePath=Put-Conf 'defaults' "// no N1 assignments`n"
      $guard=Get-MapItemDbGuardConf -RathenaRoot $fixturePath
      Require ($guard.mode -eq 0 -and $guard.mode_source -ceq 'default') 'Native mode default differs'
      Assert-Sequence -Actual $guard.required_files -Expected @() -Label 'Native empty required default'
      Require ($guard.required_source -ceq 'default' -and @($guard.faults).Count -eq 0) 'Native required default differs'
      $graph=Read-RathenaConfGraph -RathenaRoot $fixturePath -RootFile 'conf/battle_athena.conf' -Keys $keys -Dialect Battle
      foreach($key in $keys){Require ($null -eq (Get-RathenaConfValue $graph $key)) ('fabricated default assignment: '+$key)}
      # Native max_skipped=0/min_entries=20000 are defaults, not properties of the S6 result.
    }
    Case 'Battle special required-files full line does not change other keys token grammar' {
      $raw='"DB\One File.yml, ./db/two.yml"'
      $text='item_db_required_files: '+$raw+"`r`nitem_db_health_mode: 2 // on`r`nitem_db_max_skipped: 7 ignored`r`nitem_db_min_entries: 20000 ignored`r`n"
      $graph=Read-RathenaConfText -Text $text -Keys $keys -Dialect Battle -Name '<fixture-memory>'
      Require ((Get-RathenaConfValue $graph 'item_db_required_files').value -ceq $raw) 'special required value was tokenized or stripped too early'
      foreach($pair in @(@('item_db_health_mode','2'),@('item_db_max_skipped','7'),@('item_db_min_entries','20000'))){
        Require ((Get-RathenaConfValue $graph $pair[0]).value -ceq $pair[1]) ($pair[0]+' no longer uses the Native first-token grammar')
      }
      Require (@($graph.faults).Count -eq 0) 'valid Battle text reported an ambiguity'
    }
  }
}finally{
  if($root -and [IO.Directory]::Exists($root)){[IO.Directory]::Delete($root,$true)}
  $failed=@($results|Where-Object {-not $_.passed}).Count
  $complete=$ready -and $results.Count -eq $planned
  $report=[ordered]@{
    suite='itemdb-native-conf';scope='Component subset: shared T31f conf parity and S6 diagnostics; not T1-T38 acceptance'
    native_fixture_root=$NativeFixtureRoot;fixture_authority='ghost-island-rathena origin/pr84 8d24e2ce08492d07b7ae657c578ddc1f4cd58df8'
    manifest_sha256=$manifestSha256;pinned_manifest_sha256=$pinnedManifestSha256
    planned=$planned;executed=$results.Count;complete=$complete;passed=($results.Count-$failed);failed=$failed;cases=$results.ToArray()
  }
  $json=$report|ConvertTo-Json -Depth 8
  if($EvidencePath){[IO.File]::WriteAllText($EvidencePath,$json,[Text.UTF8Encoding]::new($false))}
  Write-Output $json
}
if($failed -or -not $complete){exit 1}
