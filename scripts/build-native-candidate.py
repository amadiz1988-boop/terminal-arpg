"""Canonical private GitHub build. Outputs stay outside source and Production."""
import argparse
import hashlib
import json
import os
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
    test_contract = materialize_test_contract(dest, args.sha) if is_krm else None
    src = dest / 'source'
    run(['git', 'clone', '--no-tags', '--single-branch', '--branch', branch, URL, str(src)])
    if is_krm:
        require(run(['git','rev-parse','HEAD'],src) == args.sha, 'KRM_RELEASE_TIP_CHANGED')
    run(['git', 'merge-base', '--is-ancestor', args.sha, 'origin/' + branch], src)
    run(['git', 'checkout', '--detach', args.sha], src)
    require(run(['git', 'status', '--porcelain=v1', '--untracked-files=all'], src) == '', 'SOURCE_NOT_CLEAN')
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
    if is_krm:
        results, original_regression = reconcile_krm_regressions(dest, src, results, offline_exit, test_contract)
    else:
        require(offline_exit == 0, 'REGRESSION_FAILED')
    require(results and all(x['exitCode'] == 0 for x in results), 'REGRESSION_FAILED')
    if is_krm:
        run(['powershell.exe','-NoProfile','-ExecutionPolicy','Bypass','-File',
             str(ROOT / 'scripts/test-krm-native-release.ps1'),'-SourceRoot',str(src),
             '-OutputDirectory',str(tests)],src,dest / 'krm-regression.log')
        krm_results = read(tests / 'krm-results.json')
        require(len(krm_results) == len(KRM_TESTS) and
                sorted(x['test'] for x in krm_results) == sorted(KRM_TESTS) and
                all(x['exitCode'] == 0 for x in krm_results), 'KRM_REGRESSION_FAILED')
        results.extend(krm_results)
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
        log = tests / ('m1-policy.log' if item['test'] == 'C++ M1 supply policy' else Path(item['test']).name + '.log')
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
    try:
        print(json.dumps(execute(p.parse_args())))
    except Exception as error:
        # Error text never contains the credential or HTTP request headers.
        print(json.dumps({'result': 'FAIL', 'error': str(error)}))
        raise SystemExit(1)
