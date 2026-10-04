"""Canonical private GitHub build. Outputs stay outside source and Production."""
import argparse
import hashlib
import json
import os
import re
import sys
from pathlib import Path
import subprocess
import urllib.request
import uuid
from datetime import datetime, timezone

ROOT = Path(__file__).resolve().parents[1]
REPO = 'amadiz1988-boop/ghost-island-rathena'
URL = 'https://github.com/' + REPO + '.git'
EXACT_SHA = '6b87b345f18049d4cbba6d68cc1fee0447f6081e'
KRM_PRODUCT_SHA = '8382039d762786ede1cbfef4a46297c2042aaf60'
RESTART_TEST = 'tools/pa-restart-restore/Test-PaRestartRestore.ps1'
TEST_CONTRACT = {
    'identity': 'krm-restart-restore-2b2c6c7',
    'repository': URL,
    'ref': '2b2c6c724b4a13c1ae72667d4b95fc86dd1e5f8d',
    'source_commit': '2b2c6c724b4a13c1ae72667d4b95fc86dd1e5f8d',
    'source_parent': KRM_PRODUCT_SHA,
    'product_sha': KRM_PRODUCT_SHA,
    'source_path': RESTART_TEST,
    'source_blob_oid': '3d7bfc8faa2afaf640891734a6727294594eed25',
    'sha256': 'C161414A281C843458885C3B3DCC544A87806BA6DCBB8A8249C5A9374CF610AD',
    'tooling_path': 'scripts/krm-native-restart-contract.ps1',
    'provenance': 'EXPLICIT_TEST_ONLY_CHECKPOINT',
}
TOOLING_FILES = ['scripts/build-native-candidate.py', 'scripts/test-krm-native-release.ps1',
                 TEST_CONTRACT['tooling_path'], 'docs/project-control/ci824-krm-release-contract.json']
OFFLINE_TESTS = [
    'tools/pa-command-contract/Test-PaCommandContract.ps1',
    'tools/pa-command-contract/build-and-test-pa-contract.ps1',
    'tools/pa-quarantine-idle-recovery/build-and-test.ps1', RESTART_TEST,
    'tools/pa-command-contract/Test-M1CanonicalSource.ps1',
    'tools/pa-command-contract/Test-M1AmmoBlockedSource.ps1',
    'tools/pa-post-warp-observation/Test-NonConsumableAmmo.ps1',
    'tools/pa-post-warp-observation/Test-PostWarpObservation.ps1',
    'tools/pa-fly-rejection/build-and-test-fly-rejection.ps1',
    'tools/pa-recovery-policy/build-and-test-recovery-policy.ps1',
    'tools/pa-auto-farm-target/test-auto-farm-target-acquisition.mjs',
    'tools/pa-supply-recovery/test-supply-recovery.mjs', 'C++ M1 supply policy',
]
KRM_TESTS = ['tools/pa-command-contract/' + name for name in [
    'merchant-source-harness.mjs', 'refine-source-harness.mjs', 'kafra-source-harness.mjs',
    'test-merchant-command-cas.mjs', 'test-merchant-native.cpp', 'test-refine-native.cpp',
    'test-kafra-native.cpp']]
DIRECT_PROFILE = 'NATIVE_SOURCE_DIRECT_PASS'
APPROACH_SHA = '336b19bd0893eb16727f120d0058abc90e194d91'
APPROACH_TEST = 'tools/pa-command-contract/test-service-approach.py'
OFFLINE_RUNNER = 'tools/canonical-source-validation/run-offline.ps1'


def native_build_profile(krm):
    """Only the tracked canonical contract selects a new product/test tuple."""
    sha = krm['native']['accepted_source_sha']
    profile = krm.get('native_build')
    if sha == KRM_PRODUCT_SHA:
        require(profile is None or profile == {'profile': 'LEGACY_838_STALE_TEST'},
                'KRM_LEGACY_PROFILE_CHANGED')
        return None
    require(isinstance(profile, dict) and profile.get('profile') == DIRECT_PROFILE and
            profile.get('schema_version') == 1 and profile.get('source_sha') == sha and
            re.fullmatch('[a-f0-9]{40}', sha) and
            profile.get('release_ref') == krm['native']['release_ref'] and
            re.fullmatch(r'refs/heads/[A-Za-z0-9_./-]+', profile['release_ref']),
            'KRM_NATIVE_BUILD_PROFILE_REQUIRED')
    restart = profile.get('restart_contract', {})
    require(restart == {'source_path': RESTART_TEST,
                       'source_blob_oid': TEST_CONTRACT['source_blob_oid'],
                       'sha256': TEST_CONTRACT['sha256'], 'checks': 41},
            'KRM_DIRECT_RESTART_CONTRACT_CHANGED')
    focused = profile.get('focused_tests')
    require(isinstance(focused, list) and focused and
            len({x.get('test') for x in focused}) == len(focused), 'KRM_FOCUSED_COVERAGE_INVALID')
    names = set(OFFLINE_TESTS + KRM_TESTS)
    outputs = set()
    for row in focused:
        require(set(row) == {'test', 'runner', 'inputs', 'output', 'artifacts', 'pass_marker'} and
                isinstance(row['test'], str) and row['test'] not in names and
                re.fullmatch(r'tools/[A-Za-z0-9_-]+/[A-Za-z0-9_.-]+\.(py|ps1|mjs)', row['test']) and
                row['runner'] == {'.py': 'python-output', '.ps1': 'powershell', '.mjs': 'node'}[Path(row['test']).suffix] and
                re.fullmatch(r'[a-z0-9][a-z0-9-]*', row['output']) and row['output'] not in outputs,
                'KRM_FOCUSED_TEST_INVALID')
        require(isinstance(row['inputs'], list) and row['test'] in row['inputs'] and
                len(set(row['inputs'])) == len(row['inputs']) and
                all(re.fullmatch(r'(tools|src|sql-files)/[A-Za-z0-9_./-]+', x) and
                    '..' not in x.split('/') for x in row['inputs']), 'KRM_TEST_INPUTS_INVALID')
        require(isinstance(row['artifacts'], list) and len(set(row['artifacts'])) == len(row['artifacts']) and
                all(re.fullmatch(r'[A-Za-z0-9_.-]+', x) and x not in ('.', '..') for x in row['artifacts']) and
                isinstance(row['pass_marker'], str) and row['pass_marker'] and
                '\n' not in row['pass_marker'] and '\r' not in row['pass_marker'], 'KRM_FOCUSED_EVIDENCE_INVALID')
        names.add(row['test'])
        outputs.add(row['output'])
    approach = next((x for x in focused if x['test'] == APPROACH_TEST), {})
    require(approach.get('runner') == 'python-output' and
            approach.get('pass_marker') == 'SERVICE_APPROACH_CHECKS 20 FAILURES 0' and
            'tools/pa-command-contract/test-service-approach.cpp' in approach.get('inputs', []) and
            set(['result.json', 'tests.log', 'compile.log', 'compile.cmd',
                 'service-approach-extracted.cpp', 'service-approach-test.exe', 'test.obj']) <= set(approach.get('artifacts', [])),
            'KRM_APPROACH_COVERAGE_REQUIRED')
    combat = profile.get('combat_tests')
    require(isinstance(combat, list) and len(set(combat)) == len(combat) and
            all(x in {t['test'] for t in focused} and x != APPROACH_TEST for x in combat) and
            (sha == APPROACH_SHA or combat), 'KRM_COMBAT_COVERAGE_REQUIRED')
    # Log basenames are part of the existing pipeline; reject collisions.
    suites = OFFLINE_TESTS + KRM_TESTS + [x['test'] for x in focused]
    require(len({suite_log(x) for x in suites}) == len(suites), 'KRM_LOG_PATH_COLLISION')
    return profile


def suite_log(test):
    return 'm1-policy.log' if test == 'C++ M1 supply policy' else Path(test).name + '.log'


def evidence(dest, file):
    file = Path(file)
    require(file.resolve().is_relative_to(dest.resolve()) and not file.is_symlink(), 'KRM_EVIDENCE_PATH_INVALID')
    return {'path': file.relative_to(dest).as_posix(), 'sha256': digest(file)}


def direct_source_identity(src, krm, profile):
    sha = profile['source_sha']
    require(run(['git', 'rev-parse', 'HEAD'], src) == sha, 'SOURCE_SHA_CHANGED')
    run(['git', 'merge-base', '--is-ancestor', APPROACH_SHA, sha], src)
    inputs = {OFFLINE_RUNNER, *KRM_TESTS,
              *[x for x in OFFLINE_TESTS if x != 'C++ M1 supply policy'],
              'tools/pa-command-contract/test-m1-supply-policy.cpp'}
    for row in profile['focused_tests']:
        inputs.update(row['inputs'])
    records = []
    for name in sorted(inputs):
        file = src / name
        require(file.resolve().is_relative_to(src.resolve()) and not file.is_symlink(), 'KRM_TEST_INPUT_PATH_INVALID')
        oid = run(['git', 'rev-parse', sha + ':' + name], src)
        blob = subprocess.run(['git', 'cat-file', 'blob', oid], cwd=src, capture_output=True)
        require(blob.returncode == 0 and digest(file) == hash_bytes(blob.stdout), 'KRM_TEST_INPUT_BYTES_CHANGED')
        records.append({'path': name, 'source_blob_oid': oid, 'sha256': digest(file)})
    restart = next(x for x in records if x['path'] == RESTART_TEST)
    require(restart['source_blob_oid'] == profile['restart_contract']['source_blob_oid'] and
            restart['sha256'] == profile['restart_contract']['sha256'], 'KRM_DIRECT_RESTART_CONTRACT_CHANGED')
    return {'source_sha': sha, 'source_tree_oid': run(['git', 'rev-parse', sha + '^{tree}'], src),
            'release_ref': profile['release_ref'], 'inputs': records}


def direct_regressions(dest, results, exit_code, profile):
    require(len(results) == len(OFFLINE_TESTS) and
            sorted(x['test'] for x in results) == sorted(OFFLINE_TESTS), 'KRM_OFFLINE_COVERAGE_INVALID')
    require(type(exit_code) is int and exit_code == 0 and
            all(type(x['exitCode']) is int and x['exitCode'] == 0 for x in results), 'KRM_DIRECT_REGRESSION_FAILED')
    log = dest / 'tests' / suite_log(RESTART_TEST)
    lines = log_text(log).splitlines()
    checks = profile['restart_contract']['checks']
    require(lines and lines[-1] == f'PA_RESTART_RESTORE_PASS checks={checks}' and
            sum(x.startswith('PASS ') for x in lines) == checks and
            not any(x.startswith('FAIL ') for x in lines), 'KRM_DIRECT_RESTART_OUTPUT_INVALID')
    return {'result': 'PASS', 'classification': 'CANONICAL_DIRECT_PASS', 'exit_code': 0,
            'test_suite': RESTART_TEST, 'receipt': evidence(dest, log),
            'results': evidence(dest, dest / 'tests/results.json'),
            'runner_log': evidence(dest, dest / 'regression.log')}


def run_focused_tests(dest, src, profile):
    results, artifacts = [], []
    for row in profile['focused_tests']:
        test = src / row['test']
        out = dest / 'tests' / row['output']
        require(not out.exists(), 'KRM_FOCUSED_OUTPUT_NOT_FRESH')
        if row['runner'] == 'python-output':
            command = [sys.executable, '-B', str(test), '--output', str(out)]
        elif row['runner'] == 'powershell':
            command = ['powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', str(test)]
        else:
            command = ['node', str(test)]
        log = dest / 'tests' / suite_log(row['test'])
        run(command, src, log)
        lines = log_text(log).splitlines()
        require(lines.count(row['pass_marker']) == 1 and not any(x.startswith('FAIL ') for x in lines),
                'KRM_FOCUSED_PASS_MARKER_MISSING')
        if row['test'] == APPROACH_TEST:
            result = read(out / 'result.json')
            require(result.get('result') == 'PASS' and result.get('baseline') is False and
                    result.get('runtime_started') is False and
                    result.get('source_sha256', '').upper() == digest(src / 'src/map/persistent_agent.cpp') and
                    result.get('generated_sha256', '').upper() == digest(out / 'service-approach-extracted.cpp'),
                    'KRM_APPROACH_RESULT_INVALID')
        artifacts.extend(evidence(dest, out / name) for name in row['artifacts'])
        results.append({'test': row['test'], 'exitCode': 0})
    return results, artifacts


def require(ok, code):
    if not ok:
        raise ValueError(code)


def read(p):
    return json.loads(Path(p).read_text(encoding='utf-8-sig'))


def digest(p):
    with open(p, 'rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest().upper()


def hash_bytes(data):
    return hashlib.sha256(data).hexdigest().upper()


def krm_tooling_identity(krm):
    require(run(['git', 'status', '--porcelain=v1', '--untracked-files=all']) == '',
            'KRM_BUILD_TOOLING_NOT_CLEAN')
    sha = run(['git', 'rev-parse', 'HEAD'])
    require(run(['git', 'remote', 'get-url', 'origin']) == krm['web']['repository'],
            'KRM_BUILD_TOOLING_REMOTE_INVALID')
    require(run(['git', 'ls-remote', '--exit-code', 'origin', krm['tooling_ref']]).split()[0] == sha,
            'KRM_BUILD_TOOLING_NOT_PUSHED')
    return {'git_sha': sha, 'ref': krm['tooling_ref'], 'source_tree_state': 'CLEAN',
            'repository': krm['web']['repository'], 'pushed_sha': sha,
            'files': [{'path': name, 'sha256': digest(ROOT / name),
                       'source_blob_oid': run(['git', 'rev-parse', sha + ':' + name])}
                      for name in TOOLING_FILES]}


def materialize_test_contract(dest, product_sha):
    require(product_sha == TEST_CONTRACT['product_sha'], 'KRM_TEST_CONTRACT_PRODUCT_MISMATCH')
    # Git's text checkout can use CRLF. Execute the exact pinned LF Git blob,
    # outside product source; the tooling receipt also pins raw checkout bytes.
    data = (ROOT / TEST_CONTRACT['tooling_path']).read_bytes().replace(b'\r\n', b'\n')
    require(hash_bytes(data) == TEST_CONTRACT['sha256'], 'KRM_TEST_CONTRACT_HASH_CHANGED')
    target = dest / 'test-contract' / 'Test-PaRestartRestore.ps1'
    target.parent.mkdir()
    with target.open('xb') as stream:
        stream.write(data)
    return {**TEST_CONTRACT, 'path': target.relative_to(dest).as_posix()}


def log_text(file):
    data = Path(file).read_bytes()
    return data.decode('utf-16' if data.startswith((b'\xff\xfe', b'\xfe\xff')) else 'utf-8-sig')


def reconcile_krm_regressions(dest, src, results, exit_code, contract):
    require(len(results) == len(OFFLINE_TESTS) and
            sorted(x['test'] for x in results) == sorted(OFFLINE_TESTS), 'KRM_OFFLINE_COVERAGE_INVALID')
    failed = [x for x in results if x['exitCode'] != 0]
    original_log = dest / 'tests' / 'Test-PaRestartRestore.ps1.log'
    lines = log_text(original_log).splitlines()
    require(lines and exit_code == 1 and failed == [{'test': RESTART_TEST, 'exitCode': 1}] and
            [line for line in lines if line.startswith('FAIL ')] == ['FAIL stopped_farm_clears_target_intent'] and
            lines[-1] == 'PA_RESTART_RESTORE_FAIL 1/39' and
            sum(line.startswith('PASS ') for line in lines) == 38,
            'KRM_ORIGINAL_REGRESSION_UNEXPECTED')
    # Keep original results/logs intact. A new test contract must independently
    # pass; it never turns the stale test's recorded FAIL into a PASS.
    corrected = dest / 'tests' / 'krm-native-restart-contract.ps1.log'
    run(['powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
         str(dest / contract['path']), '-Root', str(src)], src, corrected)
    corrected_lines = log_text(corrected).splitlines()
    require(corrected_lines and corrected_lines[-1] == 'PA_RESTART_RESTORE_PASS checks=41' and
            not any(line.startswith('FAIL ') for line in corrected_lines) and
            sum(line.startswith('PASS ') for line in corrected_lines) == 41,
            'KRM_TEST_CONTRACT_FAILED')
    evidence = lambda file: {'path': file.relative_to(dest).as_posix(), 'sha256': digest(file)}
    original = {'result': 'FAIL', 'classification': 'STALE_TEST_CONTRACT', 'exit_code': exit_code,
                'test_suite': RESTART_TEST, 'receipt': evidence(original_log),
                'results': evidence(dest / 'tests' / 'results.json'),
                'runner_log': evidence(dest / 'regression.log')}
    effective = [dict(x) for x in results if x['test'] != RESTART_TEST]
    effective.append({'test': TEST_CONTRACT['tooling_path'], 'exitCode': 0})
    return effective, original


def run(args, cwd=ROOT, log=None):
    if log:
        with open(log, 'w', encoding='utf-8') as out:
            r = subprocess.run(args, cwd=cwd, stdout=out, stderr=subprocess.STDOUT)
        require(r.returncode == 0, 'COMMAND_FAILED:' + Path(str(args[0])).name)
        return ''
    r = subprocess.run(args, cwd=cwd, capture_output=True, text=True, encoding='utf-8', errors='replace')
    require(r.returncode == 0, 'COMMAND_FAILED:' + Path(str(args[0])).name)
    return r.stdout.strip()


def remove_generated_test_outputs(src, is_krm=False):
    # Exact output paths of the pinned harnesses, confined to the fresh clone.
    paths = [f'tools/{folder}/out/{name}.{suffix}'
             for folder, name in [('pa-command-contract', 'test_pa_contract'),
                                  ('pa-fly-rejection', 'test_fly_rejection'),
                                  ('pa-quarantine-idle-recovery', 'test_quarantine_idle_recovery'),
                                  ('pa-recovery-policy', 'test_recovery_policy')]
             for suffix in ['exe', 'obj']]
    if is_krm:
        paths.extend('tools/pa-command-contract/out/' + name for name in
                     ['kafra-source.inc', 'merchant-source.inc', 'refine-options-types.inc',
                      'refine-projection-source.inc', 'refine-source.inc'])
    generated = []
    for relative in paths:
        p = src / relative
        if p.exists():
            require(p.resolve().is_relative_to(src.resolve()) and not p.is_symlink(), 'GENERATED_PATH_INVALID')
            require(run(['git', 'ls-files', '--', relative], src) == '', 'GENERATED_PATH_TRACKED')
            generated.append({'path': relative, 'sha256': digest(p)})
            p.unlink()
    return generated


def remote_metadata():
    token = os.environ.get('GH_TOKEN') or os.environ.get('GITHUB_TOKEN')
    if not token:
        r = subprocess.run(['git', 'credential', 'fill'], input='protocol=https\nhost=github.com\n\n',
                           capture_output=True, text=True, cwd=ROOT, timeout=20,
                           env={**os.environ, 'GCM_INTERACTIVE': 'Never', 'GIT_TERMINAL_PROMPT': '0'})
        token = dict(x.split('=', 1) for x in r.stdout.splitlines() if '=' in x).get('password')
    require(bool(token), 'GITHUB_AUTH_REQUIRED')
    req = urllib.request.Request('https://api.github.com/repos/' + REPO,
          headers={'Authorization': 'Bearer ' + token, 'User-Agent': 'ghost-island-native-build',
                   'Accept': 'application/vnd.github+json'})
    # Never forward credentials to a redirect destination.
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *args, **kwargs):
            return None
    with urllib.request.build_opener(NoRedirect).open(req, timeout=30) as response:
        meta = json.load(response)
    require(meta.get('private') is True and meta.get('full_name') == REPO and
            meta.get('default_branch') == 'main', 'CANONICAL_PRIVATE_MAIN_REQUIRED')
    return {'repository': REPO, 'private': True, 'branch': 'main'}


def execute(args):
    if getattr(args, 'import_existing_build', None):
        require(args.owner and args.import_existing_build_sha256,
                'KRM_EXISTING_BUILD_EXPLICIT_BINDING_REQUIRED')
        return json.loads(run(['node', str(ROOT / 'ops/ro-stack/krm-successor-contract.mjs'),
                               '--import-existing-build', args.import_existing_build,
                               '--input-sha256', args.import_existing_build_sha256,
                               '--sha', args.sha, '--owner', args.owner,
                               '--output', args.output or '', '--mode', 'import'], cwd=ROOT))
    authority = read(ROOT / 'docs/project-control/production-release-authority.json')['native']
    krm = read(ROOT / 'docs/project-control/ci824-krm-release-contract.json')
    is_krm = args.promotion_mode == krm['mode']
    require(args.promotion_mode is None or is_krm, 'PROMOTION_MODE_INVALID')
    if is_krm:
        authority = {**krm['native'], 'github_repository': krm['native']['repository']}
    branch = authority['release_ref'].removeprefix('refs/heads/') if is_krm else 'main'
    require(not is_krm or args.sha == krm['native']['accepted_source_sha'], 'KRM_EXACT_NATIVE_SHA_REQUIRED')
    replacement = args.sha == EXACT_SHA
    require((args.sha == authority['accepted_source_sha'] or replacement) and authority['github_repository'] == URL,
            'NATIVE_SHA_NOT_APPROVED')
    profile = native_build_profile(krm) if is_krm else None
    metadata = remote_metadata()
    if args.verify_remote_only:
        return metadata
    # This approval pins the existing D Release bytes. A fresh PE build is not
    # automatically the same approved artifact; use the exact-artifact packager.
    require(not replacement, 'EXACT_APPROVED_ARTIFACT_PACKAGE_REQUIRED')
    require(bool(args.output), 'OUTPUT_REQUIRED')
    build_tooling = krm_tooling_identity(krm) if is_krm else None
    dest = Path(args.output).resolve()
    production = Path(r'C:\Users\Administrator\ghost-island-production\ro-stack').resolve()
    require(not dest.exists() and not dest.is_relative_to(ROOT) and not dest.is_relative_to(production),
            'FRESH_EXTERNAL_OUTPUT_REQUIRED')
    dest.mkdir(parents=True, exist_ok=False)
    test_contract = materialize_test_contract(dest, args.sha) if is_krm and not profile else None
    src = dest / 'source'
    run(['git', 'clone', '-c', 'core.autocrlf=false', '-c', 'core.eol=lf', '--no-tags', '--single-branch', '--branch', branch, URL, str(src)])
    if is_krm:
        require(run(['git','rev-parse','HEAD'],src) == args.sha, 'KRM_RELEASE_TIP_CHANGED')
    run(['git', 'merge-base', '--is-ancestor', args.sha, 'origin/' + branch], src)
    run(['git', 'checkout', '--detach', args.sha], src)
    require(run(['git', 'status', '--porcelain=v1', '--untracked-files=all'], src) == '', 'SOURCE_NOT_CLEAN')
    if profile:
        source_identity = direct_source_identity(src, krm, profile)
        test_contract = {'identity': DIRECT_PROFILE, 'repository': URL, 'ref': profile['release_ref'],
                         'source_commit': args.sha, 'product_sha': args.sha,
                         **profile['restart_contract'], 'path': 'source/' + RESTART_TEST,
                         'provenance': 'CANONICAL_NATIVE_SOURCE'}
    vswhere = r'C:\Program Files (x86)\Microsoft Visual Studio\Installer\vswhere.exe'
    msbuild = run([vswhere, '-latest', '-products', '*', '-requires', 'Microsoft.Component.MSBuild',
                   '-find', r'MSBuild\**\Bin\MSBuild.exe']).splitlines()[0]
    version = run([msbuild, '-nologo', '-version'])
    print('REMOTE_PRIVATE_MAIN_VERIFIED; FRESH_SOURCE_CLEAN; BUILD_STARTED', flush=True)
    run([msbuild, 'rAthena.sln', '/m:4', '/p:Configuration=Release', '/p:Platform=x64', '/nologo'],
        src, dest / 'build.log')
    tests = dest / 'tests'
    offline_command = ['powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
                       str(src / 'tools/canonical-source-validation/run-offline.ps1'),
                       '-OutputDirectory', str(tests)]
    with (dest / 'regression.log').open('w', encoding='utf-8') as log:
        offline_exit = subprocess.run(offline_command, cwd=src, stdout=log, stderr=subprocess.STDOUT).returncode
    results = read(tests / 'results.json')
    if profile:
        original_regression = direct_regressions(dest, results, offline_exit, profile)
    elif is_krm:
        results, original_regression = reconcile_krm_regressions(dest, src, results, offline_exit, test_contract)
    else:
        require(offline_exit == 0, 'REGRESSION_FAILED')
    require(results and all(x['exitCode'] == 0 for x in results), 'REGRESSION_FAILED')
    if is_krm:
        run(['powershell.exe','-NoProfile','-ExecutionPolicy','Bypass','-File',
             str(ROOT / 'scripts/test-krm-native-release.ps1'),'-SourceRoot',str(src),
             '-OutputDirectory',str(tests),'-PromotionMode',krm['mode']],src,dest / 'krm-regression.log')
        krm_results = read(tests / 'krm-results.json')
        require(len(krm_results) == len(KRM_TESTS) and
                sorted(x['test'] for x in krm_results) == sorted(KRM_TESTS) and
                all(x['exitCode'] == 0 for x in krm_results), 'KRM_REGRESSION_FAILED')
        results.extend(krm_results)
    if profile:
        focused_results, focused_artifacts = run_focused_tests(dest, src, profile)
        results.extend(focused_results)
        require(direct_source_identity(src, krm, profile) == source_identity, 'KRM_SOURCE_TEST_INPUTS_CHANGED')
    # These are the only unignored outputs of the pinned canonical test programs.
    # Remove exact generated files inside this newly created clone, never source.
    generated = remove_generated_test_outputs(src, is_krm)
    require(run(['git', 'status', '--porcelain=v1', '--untracked-files=all'], src) == '', 'SOURCE_NOT_CLEAN_AFTER_BUILD')
    require(run(['git', 'rev-parse', 'HEAD'], src) == args.sha, 'SOURCE_SHA_CHANGED')
    artifacts = [{'path': name + '-server.exe', 'sha256': digest(src / (name + '-server.exe'))}
                 for name in ['login', 'char', 'map']]
    contract_path = 'conf/persistent_agent_commands.json'
    config_artifacts = [{'source_path': contract_path,
                         'candidate_package_path': 'source/' + contract_path,
                         'source_git_sha': args.sha,
                         'source_blob_oid': run(['git', 'rev-parse', 'HEAD:' + contract_path], src),
                         'sha256': digest(src / contract_path)}]
    suites = []
    for item in results:
        log = tests / suite_log(item['test'])
        suites.append({'test_suite': item['test'], 'result': 'PASS',
                       'receipt': {'path': log.relative_to(dest).as_posix(), 'sha256': digest(log)}})
    receipt = {'schema_version': 'native-build-v1', 'build_id': 'native-' + uuid.uuid4().hex,
               'built_at': datetime.now(timezone.utc).isoformat(), 'native_git_sha': args.sha,
               'canonical_repository': URL, 'canonical_branch': branch, 'build_configuration': 'Release x64',
               'toolchain': {'msbuild': msbuild, 'version': version}, 'binary_path': 'source/map-server.exe',
               'binary_sha256': artifacts[2]['sha256'], 'artifacts': artifacts,
               'config_artifacts': config_artifacts, 'source_root': str(src),
               'source_tree_state': 'CLEAN', 'tests_run': suites, 'tests_result': 'PASS',
               'remote': metadata, 'generated_test_outputs': generated,
               'build_log': {'path': 'build.log', 'sha256': digest(dest / 'build.log')}}
    if is_krm:
        require(krm_tooling_identity(krm) == build_tooling, 'KRM_BUILD_TOOLING_CHANGED_DURING_BUILD')
        require(digest(dest / test_contract['path']) == test_contract['sha256'], 'KRM_TEST_CONTRACT_HASH_CHANGED')
        receipt['build_tooling'] = build_tooling
        receipt['test_contract'] = test_contract
        receipt['original_regression'] = original_regression
        if profile:
            require(direct_regressions(dest, read(tests / 'results.json'), offline_exit, profile) == original_regression,
                    'KRM_DIRECT_REGRESSION_EVIDENCE_CHANGED')
            receipt['native_build'] = profile
            receipt['source_identity'] = source_identity
            receipt['test_manifest'] = {
                'schema_version': 1,
                'required_suites': OFFLINE_TESTS + KRM_TESTS + [x['test'] for x in profile['focused_tests']],
                'results': [evidence(dest, tests / 'results.json'), evidence(dest, tests / 'krm-results.json')],
                'runner_logs': [evidence(dest, dest / 'regression.log'), evidence(dest, dest / 'krm-regression.log')],
                'focused_results': focused_results, 'focused_artifacts': focused_artifacts,
                'compiled_artifacts': [evidence(dest, tests / (name + suffix))
                                       for name in ['m1-policy', 'merchant', 'refine', 'kafra']
                                       for suffix in ['.exe', '.obj']],
                'stderr_artifacts': [evidence(dest, tests / (Path(name).name + '.log.stderr'))
                                     for name in KRM_TESTS if name.endswith('.mjs')],
            }
    with open(dest / 'build-receipt.json', 'x', encoding='utf-8') as f:
        json.dump(receipt, f, indent=2)
    return {'build_receipt': str(dest / 'build-receipt.json'), 'sha256': digest(dest / 'build-receipt.json'),
            'tests': len(suites), 'result': 'PASS'}


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('--sha', required=True)
    p.add_argument('--output')
    p.add_argument('--verify-remote-only', action='store_true')
    p.add_argument('--promotion-mode')
    p.add_argument('--import-existing-build')
    p.add_argument('--import-existing-build-sha256')
    p.add_argument('--owner')
    try:
        print(json.dumps(execute(p.parse_args())))
    except Exception as error:
        # Error text never contains the credential or HTTP request headers.
        print(json.dumps({'result': 'FAIL', 'error': str(error)}))
        raise SystemExit(1)
