// G8L-211 I-41 static guards (design 1.2 T17, T17b, 6.1 T17d, T34). Run: node --max-old-space-size=2048 --test ops/ro-stack/tests/test-itemdb-guard-static.mjs
// Reads repository text only. Every negative case runs the SAME scanners over a fixture tree under
// <repo>\.local\itemdb-guard-fixtures\<guid>\ so the real repo files are never modified. ITEMDB_STATIC_LIB lets the mutation runner
// point at a mutated copy of the scanner library.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = path.resolve(process.env.ITEMDB_STATIC_REPO ?? fileURLToPath(new URL('../../../', import.meta.url)));
const lib = await import(process.env.ITEMDB_STATIC_LIB ? pathToFileURL(process.env.ITEMDB_STATIC_LIB).href : new URL('./itemdb-guard-static.lib.mjs', import.meta.url).href);
const { scanMapSpawners, checkMapSpawners, checkRoStackMapBranch, scanMapTaskTriggers, checkMapTaskTriggers } = await import(new URL('./itemdb-guard-spawn.lib.mjs', import.meta.url).href);
const { listCodeFiles, scanWriters, checkAllowlist, scanSeamCallers, checkSeamCallers, scanSeamEnvSetters, scanMarkerLiteral, listTextFiles, loadSlotAnchors, checkFormalValues } = lib;

// ---- T17b allowlist: file + reason, exact strings only (no prefix, no wildcard in any path) ------------------------------------
// paths are normalized (backslashes -> '/', rathena-relative db/ conf/ get the .local/ro-stack/rathena/ prefix).
// `any: true` is only for the registered-flow writers whose targets come from a manifest at run time.
const R = '.local/ro-stack/rathena/';
export const WRITER_ALLOWLIST = [
  { file: 'ops/ro-stack/restart-map.ps1', any: true, reason: 'W1 replace stage and R1 (-CandidateDataManifest): swaps the candidate exe and data files named by a verified manifest, then registers them (design 1.2 W1, 3.2). Runtime check (control ruling 2026-10-19): the writes live in restart-map-itemdb.lib.ps1 and each one first passes Assert-RestartDataWrite (target / staged / backup must be exactly the paths derived from a rel the verified manifest named).' },
  { file: 'ops/ro-stack/itemdb-guard-register.lib.ps1', any: true, reason: 'R2/R3/R4 and the production marker install/repair: R4 restores the registered snapshot into the item_db chain (design 4.3), marker-install writes production-slot.json (2.0.3). Targets come from the registered snapshot and the 2.0.2 anchors. Runtime check (control ruling 2026-10-19): R4 resolves every target through Resolve-ItemDbRestoreTarget (must be in the snapshot\'s own listing, ordinal, inside <rathena>\\db) before its first write.' },
  { file: 'ops/ro-stack/slot-identity.lib.ps1', paths: ['production-slot.json', R + 'conf/battle_athena.conf'], reason: 'production-slot.json: the marker path constant used by New-ProductionMarker (the only marker writer, T35). conf/battle_athena.conf: read only, the identity reads the N1 conf graph root (2.0.6) and never writes it.' },
  { file: 'ops/ro-stack/ro-stack.ps1', paths: [R + 'conf/import', R + 'db/import/item_db.yml'], git: ['git checkout', 'git apply'], reason: 'W2 `setup` (Setup-Stack): pinned rathena checkout, patches, template expansion into conf/import/*.txt and db/import/item_db.yml. Runs only after Assert-SetupAllowed (design 3.8).' },
  { file: 'ops/ro-stack/krm-rollover-admission.mjs', paths: [R + 'db/import/map_cache.dat', R + 'db/import/map_index.txt', R + 'conf/import/map_conf.txt', R + 'conf/import/g8l_hub_map.conf'], reason: 'W8 KRM hub deployment: the four HUB_TARGETS inside the scan range. Not an item_db file and not on the N1 conf graph; the other four hub targets are npc/ files outside the range (design 1.2 W8).' },
  { file: 'ops/ro-stack/rotate-interserver.ps1', paths: [R + 'conf/import/char_conf.txt', R + 'conf/import/map_conf.txt'], reason: 'I-46 inter-server password rotation: Write-FileAtomic replaces only the `passwd:` group of char_conf.txt and map_conf.txt (its own userid/passwd pattern checks). Not item_db, not an N1 setting. Found by this scan; not in the design 1.2 table.' },
  { file: 'ops/ro-stack/krm-error-hints.mjs', git: ['git checkout'], reason: 'Only the text of an operator hint ("HEAD is the current checkout"); no git command is run.' },
  { file: 'ops/ro-stack/krm-rehearsal-fixtures.mjs', git: ['git checkout'], reason: '`git checkout -q -b main` inside a throw-away rehearsal fixture repository created by the same helper with `git init` (repo(dir)); never a rathena tree.' },
  { file: 'scripts/build-native-candidate.py', git: ['git checkout'], reason: '`git checkout --detach <sha>` in a fresh clone under the new build output directory (dest.mkdir(exist_ok=False)); the live rathena tree is never the target.' },
  { file: 'scripts/package-exact-native-replacement.mjs', git: ['git checkout'], reason: '`git checkout --detach` in a fresh clone under the new output directory; the live rathena tree is never the target.' },
];

// ---- T17d delegations: a library passing its own parameter / query result to its own helper is not an outside caller ------------
export const SEAM_DELEGATIONS = [
  { file: 'ops/ro-stack/slot-identity.lib.ps1', seam: 'HostFacts', arg: '$HostFacts', reason: 'Get-MapSlotIdentityCore / Get-SetupSlotIdentity / Assert-SetupAllowed forward their own -HostFacts parameter to Invoke-SlotHostFacts or Get-SetupSlotIdentity; Resolve-MapSlotIdentity and ro-stack setup never supply a value.' },
  { file: 'ops/ro-stack/slot-identity.lib.ps1', seam: 'HostFacts', arg: '$facts', reason: 'Complete-SlotIdentity receives the library\'s own Invoke-SlotHostFacts result.' },
  { file: 'ops/ro-stack/itemdb-guard-register.lib.ps1', seam: 'New-ProductionMarker -Path', arg: '$path', reason: 'Install-ProductionMarker forwards the path it resolved from its own test-only -MarkerPath parameter or the 2.0.2 anchor; no production caller passes -MarkerPath (checked by the same scan).' },
];

const HEX = () => crypto.randomBytes(16).toString('hex');
function fixture(t) {
  const root = path.join(REPO, '.local', 'itemdb-guard-fixtures', HEX());
  fs.mkdirSync(root, { recursive: true });
  t.after(() => { const base = path.join(REPO, '.local', 'itemdb-guard-fixtures') + path.sep; if (root.startsWith(base) && /^[0-9a-f]{32}$/.test(path.basename(root))) fs.rmSync(root, { recursive: true, force: true }); });
  return root;
}
function put(root, rel, text) {
  const p = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
}
const fileLevel = new Set(WRITER_ALLOWLIST.map((a) => a.file));
const run = (root) => checkAllowlist(scanWriters(root, listCodeFiles(root), fileLevel), WRITER_ALLOWLIST);
const fmt = (v) => v.map((h) => `${h.file}:${h.line} ${h.kind} ${h.path ?? h.what ?? ''} ${h.arg ?? h.value ?? ''}`).join('\n');

// ================================================================ T17b
test('T17b allowlist hygiene: every entry has a file and a reason; paths are exact (no wildcard, no directory prefix)', () => {
  const seen = new Set();
  for (const a of WRITER_ALLOWLIST) {
    assert.ok(!seen.has(a.file), `duplicate file ${a.file}`); seen.add(a.file);
    assert.match(a.file, /^[\w.\-/]+$/, `file must be a plain relative path: ${a.file}`);
    assert.ok(typeof a.reason === 'string' && a.reason.length >= 40, `reason too short: ${a.file}`);
    for (const p of a.paths ?? []) assert.match(p, /^[\w.\-/]+$/, `wildcard or odd character in allowlist path: ${p}`);
    for (const g of a.git ?? []) assert.ok(['git checkout', 'git apply'].includes(g), `unknown git entry ${g}`);
    assert.ok(a.any === undefined || a.any === true);
  }
  const anyFiles = WRITER_ALLOWLIST.filter((a) => a.any).map((a) => a.file).sort();
  assert.deepEqual(anyFiles, ['ops/ro-stack/itemdb-guard-register.lib.ps1', 'ops/ro-stack/restart-map.ps1'], 'only the two registered-flow writers may use any:true');
  for (const a of WRITER_ALLOWLIST) assert.ok(!/(^|\/)tests?\//.test(a.file), 'test code is excluded from the scan, it must not need allowing');
});

test('T17b real repo: no write to the item_db chain, N1 conf, import trees, production-slot.json or git checkout/apply outside the allowlist', () => {
  const files = listCodeFiles(REPO);
  assert.ok(files.length > 300, `scan looks empty (${files.length} files)`);
  assert.ok(files.includes('ops/ro-stack/ro-stack.ps1') && files.includes('ops/ro-stack/krm-rollover-admission.mjs') && files.includes('scripts/build-native-candidate.py'), 'scan range misses expected writers');
  const { violations, used } = checkAllowlist(scanWriters(REPO, files, fileLevel), WRITER_ALLOWLIST);
  assert.equal(violations.length, 0, `writes outside the allowlist (add the writer to the registered flow or allowlist it with a reason):\n${fmt(violations)}`);
  // The scan must actually see the known writers (a scanner that finds nothing would pass vacuously).
  assert.ok(used.get('ops/ro-stack/ro-stack.ps1').has('git:git apply') && used.get('ops/ro-stack/ro-stack.ps1').has('path:' + R + 'db/import/item_db.yml'), 'ro-stack.ps1 W2 not seen');
  assert.equal(used.get('ops/ro-stack/krm-rollover-admission.mjs').size, 4, 'the four HUB_TARGETS paths are not all seen: ' + [...used.get('ops/ro-stack/krm-rollover-admission.mjs')]);
  assert.ok(used.get('ops/ro-stack/rotate-interserver.ps1').size === 2, 'rotate-interserver not seen');
});

test('T17b scan range: tests are not scanned, comments are not writes, reads are not writes', (t) => {
  const root = fixture(t);
  put(root, 'ops/ro-stack/tests/test-x.ps1', "Set-Content (Join-Path $r 'db\\import\\item_db.yml') 'x'\n");
  put(root, 'scripts/test-y.mjs', "fs.writeFileSync('db/re/item_db_etc.yml', 'x');\n");
  put(root, 'ops/ro-stack/reader.ps1', "$t = Get-Content (Join-Path $r 'db\\import\\item_db.yml') -Raw\n$u = Get-Content conf/battle_athena.conf\n");
  put(root, 'ops/ro-stack/commented.ps1', "# Set-Content db/import/item_db.yml\nGet-Date\n");
  // A read followed by a write to an unrelated file further down (outside the 2-line window) is not a write to the item_db file.
  put(root, 'scripts/reader.mjs', "const t = fs.readFileSync(path.join(root, 'db', 're', 'item_db_etc.yml'), 'utf8');\nconst a = 1;\nconst b = 2;\nconst c = 3;\nfs.writeFileSync('out.json', t);\n");
  const r = run(root);
  assert.equal(r.violations.length, 0, fmt(r.violations));
});

for (const [name, rel, text, want] of [
  ['PowerShell Set-Content on item_db.yml', 'ops/ro-stack/new-tool.ps1', "Set-Content -LiteralPath (Join-Path $rathena 'db\\import\\item_db.yml') -Value $x\n", R + 'db/import/item_db.yml'],
  ['PowerShell File.WriteAllText on a main item_db file', 'ops/ro-stack/new-tool2.ps1', "[IO.File]::WriteAllText($p, $x) # target db\\re\\item_db_etc.yml\n", R + 'db/re/item_db_etc.yml'],
  ['PowerShell variable flow: path in a variable, written later', 'ops/ro-stack/flow.ps1', "$p = Join-Path $r 'conf\\import\\battle_conf.txt'\n$a = 1\n$b = 2\n$c = 3\n$d = 4\nSet-Content $p $a\n", R + 'conf/import/battle_conf.txt'],
  ['PowerShell write whose path is on the continuation line', 'ops/ro-stack/cont.ps1', "Copy-Item $src `\n  (Join-Path $r 'db\\re\\item_db_etc.yml') -Force\n", R + 'db/re/item_db_etc.yml'],
  ['Node writeFileSync on a battle conf', 'scripts/new-writer.mjs', "fs.writeFileSync(path.join(root, 'conf', 'battle', 'monster.conf'), text);\n", R + 'conf/battle/monster.conf'],
  ['Node copyFileSync onto battle_athena.conf', 'ops/ro-stack/copy-conf.mjs', "fs.copyFileSync(src, 'conf/battle_athena.conf');\n", R + 'conf/battle_athena.conf'],
  ['cmd copy onto item_db', 'setup-x.cmd', "copy /Y x.yml db\\re\\item_db_usable.yml\n", R + 'db/re/item_db_usable.yml'],
  ['PowerShell redirection into conf/import', 'ops/ro-stack/redir.ps1', "'a' | Out-File conf\\import\\map_conf.txt\n", R + 'conf/import/map_conf.txt'],
  ['writing production-slot.json', 'ops/ro-stack/marker.ps1', "[IO.File]::WriteAllText('production-slot.json', $json)\n", 'production-slot.json'],
]) {
  test(`T17b fixture: ${name} is a violation`, (t) => {
    const root = fixture(t);
    put(root, rel, text);
    const v = run(root).violations;
    assert.ok(v.some((h) => h.file === rel && h.kind === 'path' && h.path === want), `not detected (${want}):\n${fmt(v)}`);
  });
}

for (const [name, text] of [
  ['git -C <rathena root> checkout', "git -C $rathenaRoot checkout --force --detach $commit\n"],
  ['git apply in a rathena script', "$rathena = 'x'\ngit -C $rathena apply --whitespace=nowarn $patch\n"],
]) {
  test(`T17b fixture: ${name} is a violation`, (t) => {
    const root = fixture(t);
    put(root, 'ops/ro-stack/git-writer.ps1', text);
    assert.ok(run(root).violations.some((h) => h.kind === 'git' && h.file === 'ops/ro-stack/git-writer.ps1'));
  });
}

test('T17b fixture: any:true covers manifest-driven paths of the registered-flow writers but never git checkout/apply', (t) => {
  const root = fixture(t);
  put(root, 'ops/ro-stack/restart-map.ps1', "Copy-Item $src (Join-Path $rathenaRoot 'db\\re\\item_db_etc.yml')\ngit -C $rathenaRoot apply $patch\n");
  const v = run(root).violations;
  assert.deepEqual(v.map((h) => h.kind + ':' + h.path), ['git:git apply'], fmt(v));
});

test('T17b fixture: git checkout in a file that never mentions rathena is not this rule', (t) => {
  const root = fixture(t);
  put(root, 'ops/ro-stack/other.ps1', 'git -C $web checkout main\n');
  assert.equal(run(root).violations.length, 0);
});

// W8: the KRM hub target list, with the real file as the base.
const KRM = 'ops/ro-stack/krm-rollover-admission.mjs';
const krmText = () => fs.readFileSync(path.join(REPO, ...KRM.split('/')), 'utf8');
const HUB_HEAD = "const HUB_TARGETS=['db/import/map_cache.dat',";
test('T17b W8 fixture base: the unmodified KRM file copy has no violation (the fixture mechanism is not vacuous)', (t) => {
  const root = fixture(t);
  assert.ok(krmText().includes(HUB_HEAD), 'HUB_TARGETS head moved; update the test base');
  put(root, KRM, krmText());
  const r = run(root);
  assert.equal(r.violations.length, 0, fmt(r.violations));
  assert.equal(r.used.get(KRM).size, 4);
});
for (const [name, extra] of [
  ['db/import/item_db.yml added to HUB_TARGETS', 'db/import/item_db.yml'],
  ['a main item_db file added to HUB_TARGETS', 'db/re/item_db_equip.yml'],
  ['a name that only STARTS with an allowed path (no prefix match)', 'db/import/map_cache.dat.old'],
  ['an allowed directory plus a new file (no directory match)', 'conf/import/char_conf.txt'],
  ['a conf/battle file added', 'conf/battle/items.conf'],
]) {
  test(`T17b W8 fixture: ${name} -> FAIL`, (t) => {
    const root = fixture(t);
    put(root, KRM, krmText().replace(HUB_HEAD, `const HUB_TARGETS=['${extra}','db/import/map_cache.dat',`));
    const v = run(root).violations;
    assert.ok(v.some((h) => h.file === KRM && h.path === R + extra), `not flagged:\n${fmt(v)}`);
  });
}

// ================================================================ T17d
test('T17d real repo: -HostFacts / -MarkerPath / -TestSeam / New-ProductionMarker -Path are called only from ops/ro-stack/tests/** (library forwarding is listed with a reason)', () => {
  const hits = scanSeamCallers(REPO);
  const bad = checkSeamCallers(hits, SEAM_DELEGATIONS);
  assert.equal(bad.length, 0, `internal seams passed from outside the tests:\n${fmt(bad)}`);
  for (const d of SEAM_DELEGATIONS) assert.ok(d.reason.length >= 40);
  assert.ok(hits.length > 0 && hits.every((h) => !h.file.startsWith('ops/ro-stack/tests/')), 'scanner saw no library forwarding at all or leaked tests');
});
for (const [name, rel, text, seam] of [
  ['-HostFacts passed by a tool', 'ops/ro-stack/tool.ps1', "$id = Resolve-MapSlotIdentity -RathenaRoot $r -HostFacts @{production_host=$false}\n", 'HostFacts'],
  ['-HostFacts passed to Get-MapSlotIdentityCore by a launcher', 'ops/ro-stack/map-launcher.ps1', "Get-MapSlotIdentityCore -RathenaRoot $r -HostFacts $fake\n", 'HostFacts'],
  ['-TestSeam passed to demo-watchdog by a tool', 'ops/ro-stack/ops-tool.ps1', "& $watchdog run -TestSeam $seam\n", 'TestSeam'],
  ['-TestSeam passed by a deploy script', 'ops/ro-stack/deploy-211/x.ps1', "powershell -File demo-watchdog.ps1 run -TestSeam C:\\x\\seam.ps1\n", 'TestSeam'],
  ['-MarkerPath passed to the installer', 'ops/ro-stack/restart-map.ps1', "Install-ProductionMarker -Runtime $rt -MarkerPath 'C:\\x\\m.json'\n", 'MarkerPath'],
  ['New-ProductionMarker -Path on one line', 'ops/ro-stack/m.ps1', "New-ProductionMarker -Content $c -Path $other\n", 'New-ProductionMarker -Path'],
  ['New-ProductionMarker -Path on a continuation line', 'ops/ro-stack/m2.ps1', "New-ProductionMarker -Content $c `\n  -Path $other\n", 'New-ProductionMarker -Path'],
  ['a different argument in a delegating library', 'ops/ro-stack/slot-identity.lib.ps1', "Invoke-SlotHostFacts -HostFacts @{x=1} -Anchors $a\n", 'HostFacts'],
]) {
  test(`T17d fixture: ${name} -> FAIL`, (t) => {
    const root = fixture(t);
    put(root, rel, text);
    const bad = checkSeamCallers(scanSeamCallers(root, listCodeFiles(root, { includeTests: true })), SEAM_DELEGATIONS);
    assert.ok(bad.some((h) => h.file === rel && h.seam === seam), `not flagged:\n${fmt(bad)}`);
  });
}
test('T17d real repo: ITEMDB_WATCHDOG_TEST_SEAM is never set outside ops/ro-stack/tests/** (the watchdog only reads it)', () => {
  const v = scanSeamEnvSetters(REPO);
  assert.equal(v.length, 0, `the watchdog test seam switch is set outside the tests:\n${fmt(v)}`);
  const src = fs.readFileSync(path.join(REPO, 'ops/ro-stack/demo-watchdog.ps1'), 'utf8');
  assert.match(src, /if\(\$TestSeam\)\{\s*if\(\$env:ITEMDB_WATCHDOG_TEST_SEAM -cne '1'\)\{\s*throw 'WATCHDOG_TEST_SEAM_DISABLED'\s*\};?\s*\.\s*\$TestSeam\s*\}/);
  assert.ok(fs.readFileSync(path.join(REPO, 'ops/ro-stack/tests/test-itemdb-tools-watchdog.ps1'), 'utf8').includes('ITEMDB_WATCHDOG_TEST_SEAM'), 'the watchdog test no longer switches the seam on');
});
for (const [name, rel, text] of [
  ['PowerShell assignment', 'ops/ro-stack/wrap.ps1', "$env:ITEMDB_WATCHDOG_TEST_SEAM = '1'\n"],
  ['Env: drive assignment', 'ops/ro-stack/wrap2.ps1', "Set-Item Env:ITEMDB_WATCHDOG_TEST_SEAM 1\n$x = 1; $env:ITEMDB_WATCHDOG_TEST_SEAM='1'\n"],
  ['SetEnvironmentVariable', 'ops/ro-stack/wrap3.ps1', "[Environment]::SetEnvironmentVariable('ITEMDB_WATCHDOG_TEST_SEAM','1')\n"],
  ['node child env map', 'scripts/wd.mjs', "spawn('powershell', args, { env: { ...process.env, ITEMDB_WATCHDOG_TEST_SEAM: '1' } });\n"],
  ['cmd set', 'scripts/wd.cmd', "set ITEMDB_WATCHDOG_TEST_SEAM=1\n"],
  ['sh export', 'scripts/wd.sh', "export ITEMDB_WATCHDOG_TEST_SEAM=1\n"],
]) {
  test(`T17d fixture: ${name} of the watchdog seam switch outside the tests -> FAIL`, (t) => {
    const root = fixture(t);
    put(root, rel, text);
    const v = scanSeamEnvSetters(root, listCodeFiles(root, { includeTests: true }));
    assert.ok(v.some((h) => h.file === rel), `not flagged:\n${fmt(v)}`);
  });
}
test('T17d fixture: the watchdog reading the switch, the tests setting it and comments are not setters', (t) => {
  const root = fixture(t);
  put(root, 'ops/ro-stack/demo-watchdog.ps1', "if($TestSeam){ if($env:ITEMDB_WATCHDOG_TEST_SEAM -cne '1'){ throw 'WATCHDOG_TEST_SEAM_DISABLED' }; . $TestSeam }\n");
  put(root, 'ops/ro-stack/tests/test-w.ps1', "$env:ITEMDB_WATCHDOG_TEST_SEAM = '1'\n");
  put(root, 'ops/ro-stack/note.ps1', "# set ITEMDB_WATCHDOG_TEST_SEAM=1 only inside the tests\nGet-Date\n");
  const v = scanSeamEnvSetters(root, listCodeFiles(root, { includeTests: true }));
  assert.equal(v.length, 0, fmt(v));
});
test('T17d fixture: tests, definitions, delegations and comments are not callers', (t) => {
  const root = fixture(t);
  put(root, 'ops/ro-stack/tests/test-a.ps1', "Get-MapSlotIdentityCore -RathenaRoot $r -HostFacts $f\nNew-ProductionMarker -Content $c -Path $p\n");
  put(root, 'ops/ro-stack/lib.ps1', "function Get-X {\n  param([string]$RathenaRoot,$HostFacts,[string]$MarkerPath)\n  function New-ProductionMarker { param($Content,[string]$Path) }\n}\n# call it with -HostFacts $x -MarkerPath $y\n");
  put(root, 'ops/ro-stack/slot-identity.lib.ps1', "$f = Invoke-SlotHostFacts -HostFacts $HostFacts -Anchors $a\n");
  put(root, 'ops/ro-stack/itemdb-guard-register.lib.ps1', "New-ProductionMarker -Content $content -Path $path\n");
  const bad = checkSeamCallers(scanSeamCallers(root, listCodeFiles(root, { includeTests: true })), SEAM_DELEGATIONS);
  assert.equal(bad.length, 0, fmt(bad));
});

test('T17d real repo: the literal C:\\ProgramData\\GhostIsland appears only in the SLOT ANCHORS block, tests and docs', () => {
  const files = listTextFiles(REPO);
  assert.ok(files.includes('ops/ro-stack/slot-identity.lib.ps1'));
  const hits = scanMarkerLiteral(REPO, files);
  assert.equal(hits.length, 0, `marker path literal outside the anchors:\n${fmt(hits)}`);
});
test('T17d fixture: the machine marker literal in another library, or in slot-identity outside the anchors block -> FAIL; inside the block, tests and docs -> ok', (t) => {
  const root = fixture(t);
  put(root, 'ops/ro-stack/other.lib.ps1', "$m = 'C:\\ProgramData\\GhostIsland\\production-slot.json'\n");
  put(root, 'scripts/x.mjs', "const m = 'C:/ProgramData/GhostIsland/production-slot.json';\n");
  put(root, 'ops/ro-stack/slot-identity.lib.ps1', "# BEGIN SLOT ANCHORS (x)\nfunction Get-SlotAnchors { @{ProductionMarker='C:\\ProgramData\\GhostIsland\\production-slot.json'} }\n# END SLOT ANCHORS\nfunction Other { 'C:\\ProgramData\\GhostIsland\\elsewhere.json' }\n");
  put(root, 'ops/ro-stack/tests/t.ps1', "'C:\\ProgramData\\GhostIsland\\x'\n");
  put(root, 'docs/design.md', 'C:\\ProgramData\\GhostIsland\\x\n');
  const files = listTextFiles(root);
  const hits = scanMarkerLiteral(root, files).map((h) => `${h.file}:${h.line}`).sort();
  assert.deepEqual(hits, ['ops/ro-stack/other.lib.ps1:1', 'ops/ro-stack/slot-identity.lib.ps1:4', 'scripts/x.mjs:1']);
});

// ================================================================ T34
let anchors;
const getAnchors = () => (anchors ??= loadSlotAnchors(REPO, spawnSync));
const T34_FILES = ['ops/ro-stack/runtime-guard.ps1', 'ops/ro-stack/restart-map.ps1', 'ops/ro-stack/native-runtime-adapter.ps1', 'ops/ro-stack/isolated-runtime.mjs', 'ops/ro-stack/stack.config.psd1', 'ops/ro-stack/slot-identity.lib.ps1'];
function t34Fixture(t, edit = {}) {
  const root = fixture(t);
  for (const f of T34_FILES) {
    let text = fs.readFileSync(path.join(REPO, ...f.split('/')), 'utf8');
    for (const [from, to] of edit[f] ?? []) { assert.ok(text.includes(from), `${f}: fixture edit base moved: ${from}`); text = text.replace(from, to); }
    put(root, f, text);
  }
  return root;
}
test('T34 real repo: production roots, ports, task name, DB names and service names mirrored outside slot-identity.lib.ps1 are all anchor constants', () => {
  const a = getAnchors();
  for (const k of ['ProductionRoot', 'ProductionRathenaRoot', 'ProductionDb', 'ProductionPorts', 'RetiredPorts', 'ProductionTask', 'IsolatedDb']) assert.ok(a[k], `anchor ${k} missing`);
  const r = checkFormalValues(REPO, a);
  assert.equal(r.violations.length, 0, `formal values that are not anchors:\n${r.violations.map((v) => `${v.file} ${v.what} = ${v.value}`).join('\n')}`);
  assert.ok(r.checked.length >= 25, `only ${r.checked.length} formal values checked; the extractors look broken`);
  for (const f of ['runtime-guard.ps1', 'restart-map.ps1', 'native-runtime-adapter.ps1', 'stack.config.psd1', 'isolated-runtime.mjs']) assert.ok(r.checked.some((c) => c.file.endsWith(f)), `${f}: nothing checked`);
});
test('T34 fixture base: an unmodified copy of the six files has no violation', (t) => {
  const root = t34Fixture(t);
  assert.equal(checkFormalValues(root, getAnchors()).violations.length, 0);
});
for (const [name, file, from, to, what] of [
  ['restart-map port 5122 -> 5129', 'ops/ro-stack/restart-map.ps1', '-LocalPort 5122)', '-LocalPort 5129)', 'port'],
  ['restart-map production root edited', 'ops/ro-stack/restart-map.ps1', "ghost-island-production\\ro-stack',", "ghost-island-production2\\ro-stack',", 'production root literal'],
  ['restart-map task name edited', 'ops/ro-stack/restart-map.ps1', "$taskName='GhostIslandRO-CanonicalMap'", "$taskName='GhostIslandRO-OtherMap'", 'scheduled task name'],
  ['runtime-guard canonical root edited', 'ops/ro-stack/runtime-guard.ps1', "ghost-island-production\\ro-stack\\.local", "ghost-island-production\\ro-stack2\\.local", 'production root literal'],
  ['runtime-guard db name edited', 'ops/ro-stack/runtime-guard.ps1', "$canonical = @{ db = 'ragnarok';", "$canonical = @{ db = 'ragnarok2';", 'database name'],
  ['runtime-guard login port edited', 'ops/ro-stack/runtime-guard.ps1', 'login = 6901;', 'login = 6911;', 'port'],
  ['runtime-guard retired ports list edited', 'ops/ro-stack/runtime-guard.ps1', '@(6902, 6123,', '@(6903, 6123,', 'retired port list'],
  ['native-runtime-adapter root edited', 'ops/ro-stack/native-runtime-adapter.ps1', "ghost-island-production\\ro-stack'", "ghost-island-prod\\ro-stack'", 'production root literal'],
  ['native-runtime-adapter dashboard port edited', 'ops/ro-stack/native-runtime-adapter.ps1', 'LocalPort -eq 8788', 'LocalPort -eq 8789', 'port'],
  ['isolated-runtime database pattern loosened', 'ops/ro-stack/isolated-runtime.mjs', '/^test_[a-z0-9_]*$/i', '/^(test|ragnarok)_[a-z0-9_]*$/i', 'isolated database pattern'],
  ['stack.config MariaDbPort 3307 -> 3309', 'ops/ro-stack/stack.config.psd1', 'MariaDbPort = 3307', 'MariaDbPort = 3309', 'MariaDbPort'],
  ['stack.config MariaDbService renamed', 'ops/ro-stack/stack.config.psd1', "MariaDbService = 'GhostIslandROMariaDB'", "MariaDbService = 'GhostIslandROMariaDB2'", 'MariaDbService'],
  ['stack.config MainDatabase renamed', 'ops/ro-stack/stack.config.psd1', "MainDatabase = 'ragnarok'", "MainDatabase = 'ragnarok_b'", 'MainDatabase'],
  ['stack.config MapPort changed', 'ops/ro-stack/stack.config.psd1', 'MapPort = 5122', 'MapPort = 5132', 'MapPort'],
]) {
  test(`T34 fixture: ${name} -> FAIL`, (t) => {
    const root = t34Fixture(t, { [file]: [[from, to]] });
    const v = checkFormalValues(root, getAnchors()).violations;
    assert.ok(v.some((x) => x.file === file && x.what === what), `drift not detected:\n${JSON.stringify(v)}`);
  });
}
test('T34 fixture: the anchors moving instead of the file is the same drift (anchor port list without 5122)', (t) => {
  const root = t34Fixture(t);
  const a = JSON.parse(JSON.stringify(getAnchors()));
  a.ProductionPorts = a.ProductionPorts.filter((p) => p !== 5122);
  const v = checkFormalValues(root, a).violations;
  assert.ok(v.some((x) => x.file.endsWith('restart-map.ps1') && x.what === 'port' && x.value === 5122), JSON.stringify(v));
});


// ================================================================ T17 (map spawn sites, spawn arguments)
const spawnRun = (root) => checkMapSpawners(root, scanMapSpawners(root, listCodeFiles(root)));
const spawnFmt = (v) => v.map((h) => `${h.file}:${h.line} ${h.kind} ${h.why}`).join('\n');
test('T17 real repo: map-server.exe is created only by the allowlisted guarded spawners, with no arguments', () => {
  const v = spawnRun(REPO);
  assert.equal(v.length, 0, spawnFmt(v));
  assert.deepEqual(scanMapSpawners(REPO).map((h) => `${h.file}|${h.kind}`).sort(), [
    'ops/ro-stack/map-console.lib.ps1|console-class', 'ops/ro-stack/map-launcher.ps1|console-call', 'ops/ro-stack/ro-stack.ps1|start-process']);
});
test('T17 real repo: ro-stack.ps1 keeps the map out of the generic Start-Process branch', () => {
  const v = checkRoStackMapBranch(REPO);
  assert.equal(v.length, 0, JSON.stringify(v));
});
const SPAWN_BASE = {
  'ops/ro-stack/map-launcher.ps1': 'Invoke-MapGuardedLaunch -Spawn {New-MapConsoleProcess -FilePath $mapExe}\n',
  'ops/ro-stack/ro-stack.ps1': 'Invoke-MapGuardedLaunch -Spawn { Start-Process -FilePath $mapSpawnExe -PassThru }\n',
  'ops/ro-stack/map-console.lib.ps1': 'function New-MapConsoleProcess { [MapConsoleProcess]::Start($e) }\n',
};
function spawnFixture(t, extra = {}, replace = {}) {
  const root = fixture(t);
  for (const [f, text] of Object.entries({ ...SPAWN_BASE, ...replace, ...extra })) put(root, f, text);
  return root;
}
test('T17 fixture base: the allowlisted shapes alone have no violation (the mechanism is not vacuous)', (t) => {
  const v = spawnRun(spawnFixture(t));
  assert.equal(v.length, 0, spawnFmt(v));
});
for (const [name, rel, text, want] of [
  ['Start-Process of map-server.exe in a new tool', 'ops/ro-stack/new-start.ps1', "Start-Process -FilePath (Join-Path $r 'map-server.exe') -PassThru\n", 'start-process'],
  ['Start-Process of a $mapExe variable', 'scripts/quick-start.ps1', '$p = Start-Process $mapExe -WindowStyle Hidden\n', 'start-process'],
  ['New-MapConsoleProcess called from another script', 'ops/ro-stack/other.ps1', '$c = New-MapConsoleProcess -FilePath $exe -WorkingDirectory $w\n', 'console-call'],
  ['System.Diagnostics.Process::Start on map-server', 'ops/ro-stack/dotnet.ps1', "[System.Diagnostics.Process]::Start('map-server.exe')\n", 'dotnet-process'],
  ['ProcessStartInfo for the map exe', 'ops/ro-stack/psi.ps1', '$psi = New-Object System.Diagnostics.ProcessStartInfo\n$psi.FileName = $mapExe\n', 'dotnet-process'],
  ['Node spawn of map-server.exe', 'scripts/node-start.mjs', "const c = spawn(path.join(root, 'map-server.exe'), []);\n", 'proc'],
  ['Python subprocess of map-server.exe', 'scripts/py-start.py', "subprocess.Popen(['map-server.exe'])\n", 'proc'],
]) {
  test(`T17 fixture: ${name} -> FAIL`, (t) => {
    const v = spawnRun(spawnFixture(t, { [rel]: text }));
    assert.ok(v.some((h) => h.file === rel && h.kind === want), `not detected (${want}):\n${spawnFmt(v)}`);
  });
}
for (const [name, rel, text] of [
  ['-ArgumentList on the guarded ro-stack spawn', 'ops/ro-stack/ro-stack.ps1', "Invoke-MapGuardedLaunch -Spawn { Start-Process -FilePath $mapSpawnExe -ArgumentList '--battle-config x' -PassThru }\n"],
  ['--battle-config in a launcher spawn', 'ops/ro-stack/map-launcher.ps1', 'Invoke-MapGuardedLaunch -Spawn {New-MapConsoleProcess -FilePath $mapExe --battle-config conf/battle.conf}\n'],
]) {
  test(`T17 fixture: ${name} -> FAIL`, (t) => {
    const v = spawnRun(spawnFixture(t, {}, { [rel]: text }));
    assert.ok(v.some((h) => h.file === rel && h.kind === 'args'), spawnFmt(v));
  });
}
test('T17 fixture: an allowlisted spawner that stops calling Invoke-MapGuardedLaunch, or stops spawning, is a violation', (t) => {
  const bare = spawnRun(spawnFixture(t, {}, { 'ops/ro-stack/ro-stack.ps1': 'Start-Process -FilePath $mapSpawnExe -PassThru\n' }));
  assert.ok(bare.some((h) => h.file === 'ops/ro-stack/ro-stack.ps1' && /Invoke-MapGuardedLaunch/.test(h.why)), spawnFmt(bare));
  const stale = spawnRun(spawnFixture(t, {}, { 'ops/ro-stack/map-launcher.ps1': "Write-Host 'nothing'\n" }));
  assert.ok(stale.some((h) => h.file === 'ops/ro-stack/map-launcher.ps1' && /stale/.test(h.why)), spawnFmt(stale));
});
test('T17 fixture: tests, comments, other Start-Process calls and Start-ScheduledTask are not spawn sites', (t) => {
  const v = spawnRun(spawnFixture(t, {
    'ops/ro-stack/tests/test-x.ps1': 'Start-Process map-server.exe\n',
    'ops/ro-stack/commented.ps1': '# Start-Process $mapExe\nGet-Date\n',
    'ops/ro-stack/char.ps1': 'Start-Process -FilePath $charExe -PassThru\nStart-ScheduledTask -TaskName GhostIslandRO-CanonicalMap\n',
  }));
  assert.equal(v.length, 0, spawnFmt(v));
});
test('T17 fixture: ro-stack.ps1 where the generic Start-Process is no longer the else of the map branch -> FAIL', (t) => {
  const good = "if ($server.name -eq 'map') {\n  Invoke-MapGuardedLaunch -Spawn { }\n} else {\n  $process = Start-Process -FilePath $path -PassThru\n}\n";
  assert.equal(checkRoStackMapBranch(spawnFixture(t, {}, { 'ops/ro-stack/ro-stack.ps1': good })).length, 0);
  const noBranch = '$process = Start-Process -FilePath $path -PassThru\nInvoke-MapGuardedLaunch -Spawn { }\n';
  assert.ok(checkRoStackMapBranch(spawnFixture(t, {}, { 'ops/ro-stack/ro-stack.ps1': noBranch })).length > 0);
  const unconditional = "if ($server.name -eq 'map') {\n  Write-Host 'x'\n}\n$process = Start-Process -FilePath $path -PassThru\nInvoke-MapGuardedLaunch -Spawn { }\n";
  assert.ok(checkRoStackMapBranch(spawnFixture(t, {}, { 'ops/ro-stack/ro-stack.ps1': unconditional })).length > 0);
  const lateGuard = "if ($server.name -eq 'map') {\n  Write-Host 'x'\n} else {\n  $process = Start-Process -FilePath $path -PassThru\n}\nInvoke-MapGuardedLaunch -Spawn { }\n";
  assert.ok(checkRoStackMapBranch(spawnFixture(t, {}, { 'ops/ro-stack/ro-stack.ps1': lateGuard })).length > 0);
});

// ================================================================ T17b any:true runtime checks (control ruling 2026-10-19)
function psFunctionBody(text, name) {
  const m = new RegExp(`^function ${name} \\{`, 'm').exec(text);
  assert.ok(m, `function ${name} not found`);
  const rest = text.slice(m.index + m[0].length);
  const next = /^function /m.exec(rest);
  return next ? rest.slice(0, next.index) : rest;
}
test('T17b any:true is backed by a runtime check at every write site: restart-map data replace (manifest) and R4 restore (snapshot)', () => {
  const lib = fs.readFileSync(path.join(REPO, 'ops/ro-stack/restart-map-itemdb.lib.ps1'), 'utf8');
  const guards = { 'Initialize-RestartDataStage': ['target', 'staged'], 'Invoke-RestartDataReplace': ['target', 'staged', 'backup'], 'Restore-RestartData': ['target', 'backup'], 'Remove-RestartDataStage': ['staged'] };
  for (const [fn, kinds] of Object.entries(guards)) {
    const body = psFunctionBody(lib, fn);
    for (const k of kinds) assert.match(body, new RegExp(`Assert-RestartDataWrite -Plan \\$Plan -File \\$f -Kind ${k}\\b`), `${fn}: no ${k} check`);
    // the check precedes the first write/delete in the function
    const firstWrite = body.search(/\[IO\.File\]::(?:Copy|Move|Replace|Delete)|CreateDirectory/);
    const firstCheck = body.search(/Assert-RestartDataWrite/);
    assert.ok(firstCheck >= 0 && firstCheck < firstWrite, `${fn}: the first write comes before the first check`);
  }
  const assertBody = psFunctionBody(lib, 'Assert-RestartDataWrite');
  assert.match(assertBody, /DATA_WRITE_TARGET_NOT_IN_MANIFEST/);
  assert.match(assertBody, /-cne \$want/);
  const reg = fs.readFileSync(path.join(REPO, 'ops/ro-stack/itemdb-guard-register.lib.ps1'), 'utf8');
  const r4 = psFunctionBody(reg, 'Restore-MapItemDbRegistered');
  assert.ok(r4.search(/Resolve-ItemDbRestoreTarget/) >= 0 && r4.search(/Resolve-ItemDbRestoreTarget/) < r4.search(/\[IO\.File\]::(?:Copy|Move|Replace)/), 'R4: targets are not resolved before the first write');
  assert.doesNotMatch(r4, /\$target=Join-Path \$RathenaRoot/, 'R4 builds a write target without the snapshot check');
  assert.match(psFunctionBody(reg, 'Resolve-ItemDbRestoreTarget'), /RESTORE_TARGET_NOT_IN_SNAPSHOT/);
});

// ================================================================ E9 (map task triggers)
const triggerRun = (root) => checkMapTaskTriggers(scanMapTaskTriggers(root, listCodeFiles(root)));
const triggerFmt = (v) => v.map((h) => `${h.file}:${h.line} ${h.arg} ${h.why}`).join('\n');
const TRIGGER_BASE = {
  'ops/ro-stack/restart-map.ps1': "$taskName='GhostIslandRO-CanonicalMap'\nfunction Start-GuardedMapTask { New-RestartMapTicket\n  Start-ScheduledTask -TaskName $taskName -ErrorAction Stop }\n$s = New-MapSignalTask\nStart-ScheduledTask -TaskName $signalTask.name -ErrorAction Stop\n",
  'ops/ro-stack/restart-group.ps1': "param([string]$MapTaskName='GhostIslandRO-CanonicalMap')\n$sig = New-MapSignalTask\ntry{Start-ScheduledTask -TaskName $sig.name -ErrorAction Stop}finally{}\nInvoke-RestartMapChild -Action start-map\n",
  'ops/ro-stack/deploy-211/deploy-211.ps1': "$taskName='GhostIslandRO-CanonicalDashboard'\nStart-ScheduledTask -TaskName $taskName\n",
};
function triggerFixture(t, extra = {}, replace = {}) {
  const root = fixture(t);
  for (const [f, text] of Object.entries({ ...TRIGGER_BASE, ...replace, ...extra })) put(root, f, text);
  return root;
}
test('E9 real repo: the canonical map task is triggered only by restart-map.ps1 (restart-group.ps1 delegates to its start-map)', () => {
  const v = triggerRun(REPO);
  assert.equal(v.length, 0, triggerFmt(v));
  assert.deepEqual(scanMapTaskTriggers(REPO).map((h) => `${h.file}|${h.arg}`), ['ops/ro-stack/restart-map.ps1|$taskName']);
});
test('E9 fixture base: restart-map trigger, signal helpers and a dashboard task alone have no violation (the mechanism is not vacuous)', (t) => {
  const root = triggerFixture(t);
  assert.equal(triggerRun(root).length, 0, triggerFmt(triggerRun(root)));
  assert.equal(scanMapTaskTriggers(root, listCodeFiles(root)).length, 1);
});
for (const [name, rel, text] of [
  ['restart-group triggering the map task by its own variable (the pre-E9 shape)', 'ops/ro-stack/restart-group.ps1', "param([string]$MapTaskName='GhostIslandRO-CanonicalMap')\nStart-ScheduledTask -TaskName $MapTaskName -ErrorAction Stop\n"],
  ['a new tool triggering the literal canonical task name', 'ops/ro-stack/quick.ps1', "Start-ScheduledTask -TaskName 'GhostIslandRO-CanonicalMap'\n"],
  ['schtasks /run on the canonical task', 'ops/ro-stack/quick2.ps1', 'schtasks /run /tn GhostIslandRO-CanonicalMap\n'],
  ['a node script starting the canonical task through powershell', 'scripts/start-map.mjs', "execFileSync('powershell', ['-Command', 'Start-ScheduledTask GhostIslandRO-CanonicalMap']);\n"],
  ['a second trigger in restart-map.ps1 with the SAME argument (outside Start-GuardedMapTask)', 'ops/ro-stack/restart-map.ps1', "$taskName='GhostIslandRO-CanonicalMap'\nStart-ScheduledTask -TaskName $taskName\nStart-ScheduledTask -TaskName $taskName\n"],
  ['a second trigger in restart-map.ps1 with another argument', 'ops/ro-stack/restart-map.ps1', "$taskName='GhostIslandRO-CanonicalMap'\nStart-ScheduledTask -TaskName $taskName\nStart-ScheduledTask -TaskName $other\n"],
]) {
  test(`E9 fixture: ${name} -> FAIL`, (t) => {
    const v = triggerRun(triggerFixture(t, { [rel]: text }));
    assert.ok(v.some((h) => h.file === rel && /outside restart-map|stale|more than/.test(h.why)) || (rel === 'ops/ro-stack/restart-map.ps1' && v.some((h) => h.file === rel && h.arg === '$other')), `not detected:\n${triggerFmt(v)}`);
  });
}
test('E9 fixture: tests, comments and non-map tasks are not triggers; a stale allowlist entry is a violation', (t) => {
  const v = triggerRun(triggerFixture(t, {
    'ops/ro-stack/tests/test-x.ps1': "Start-ScheduledTask -TaskName 'GhostIslandRO-CanonicalMap'\n",
    'ops/ro-stack/commented.ps1': "# Start-ScheduledTask -TaskName 'GhostIslandRO-CanonicalMap'\nGet-Date\n",
    'ops/ro-stack/other-task.ps1': "Start-ScheduledTask -TaskName GhostIslandRO-CanonicalDashboard\n",
    'ops/ro-stack/advice.ps1': "$u+='restore by hand, then Start-ScheduledTask GhostIslandRO-CanonicalMap (see RUNBOOK)'\n",
  }));
  assert.equal(v.length, 0, triggerFmt(v));
  const stale = triggerRun(triggerFixture(t, {}, { 'ops/ro-stack/restart-map.ps1': "$taskName='GhostIslandRO-CanonicalMap'\n" }));
  assert.ok(stale.some((h) => /stale/.test(h.why)), triggerFmt(stale));
});

// ================================================================ historical reconcile tool vs the V3 ro-stack.ps1 (I-41 A1)
test('reconcile tool launcher binding accepts the real ro-stack.ps1 (Import-PowerShellDataFile) and still the historical Invoke-Expression text', async () => {
  const { launcherReadsStartupConfig } = await import(pathToFileURL(path.join(REPO, 'ops', 'ro-stack', 'reconcile-active-runtime-config.mjs')).href);
  const real = fs.readFileSync(path.join(REPO, 'ops', 'ro-stack', 'ro-stack.ps1'), 'utf8');
  assert.equal(launcherReadsStartupConfig(real), true, 'the real launcher is no longer recognised');
  assert.equal(launcherReadsStartupConfig("$config = Invoke-Expression (Get-Content (Join-Path $scriptRoot 'stack.config.psd1') -Raw)\n"), true);
  assert.equal(launcherReadsStartupConfig("$config = Import-PowerShellDataFile -LiteralPath (Join-Path $scriptRoot 'stack.config.psd1')\n"), true);
  for (const bad of [
    "$config = Get-Content (Join-Path $scriptRoot 'stack.config.psd1') -Raw\n",
    "$config = Import-PowerShellDataFile -LiteralPath (Join-Path $scriptRoot 'other.psd1')\n",
    "# $config = Import-PowerShellDataFile -LiteralPath (Join-Path $scriptRoot 'stack.config.psd1')\n$config = $null\n".replace(/^# .*\n/, ''),
  ]) assert.equal(launcherReadsStartupConfig(bad), false, bad);
});
