import importlib.util
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
import unittest
import json
import subprocess
import sys
import tempfile
import copy
import os

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('native_builder', ROOT / 'scripts/build-native-candidate.py')
builder = importlib.util.module_from_spec(spec)
spec.loader.exec_module(builder)
KRM = builder.read(ROOT / 'docs/project-control/ci824-krm-release-contract.json')
# Legacy fixtures stay historical when the parent advances the live contract.
KRM = copy.deepcopy(KRM)
KRM['native']['accepted_source_sha'] = builder.KRM_PRODUCT_SHA
KRM['native']['release_ref'] = 'refs/heads/release/ci824-m1-krm-native-v1'
KRM.pop('native_build', None)


def successor_contract(sha=builder.APPROACH_SHA):
    contract = copy.deepcopy(KRM)
    # This fixture models the historical service-approach build before combat SQL3.
    # Keep it independent of the parent's current four-migration release profile.
    contract['sql'] = contract['sql'][:3]
    contract['native'].update(accepted_source_sha=sha, release_ref='refs/heads/codex/krm-native-recovery-v1')
    contract['native_build'] = {
        'schema_version': 1, 'profile': builder.DIRECT_PROFILE, 'source_sha': sha,
        'release_ref': contract['native']['release_ref'],
        'restart_contract': {'source_path': builder.RESTART_TEST,
                            'source_blob_oid': builder.TEST_CONTRACT['source_blob_oid'],
                            'sha256': builder.TEST_CONTRACT['sha256'], 'checks': 41},
        'focused_tests': [{'test': builder.APPROACH_TEST, 'runner': 'python-output',
                           'inputs': [builder.APPROACH_TEST, 'tools/pa-command-contract/test-service-approach.cpp'],
                           'output': 'service-approach', 'pass_marker': 'SERVICE_APPROACH_CHECKS 20 FAILURES 0',
                           'artifacts': ['result.json', 'tests.log', 'compile.log', 'compile.cmd',
                                         'service-approach-extracted.cpp', 'service-approach-test.exe', 'test.obj']}],
        'combat_tests': []}
    return contract


class NativeReleaseSelection(unittest.TestCase):
    def setUp(self):
        original = builder.read
        self.reader = patch.object(builder, 'read', side_effect=lambda p:
            copy.deepcopy(KRM) if Path(p).name == 'ci824-krm-release-contract.json' else original(p))
        self.reader.start()
        self.addCleanup(self.reader.stop)
    def args(self, sha=None, mode=None):
        return SimpleNamespace(sha=sha or KRM['native']['accepted_source_sha'],
                               promotion_mode=mode or KRM['mode'],
                               verify_remote_only=True, output=None)

    def test_exact_krm_source_selects_authorized_private_repository(self):
        with patch.object(builder, 'remote_metadata', return_value={'private':True}) as remote:
            self.assertEqual(builder.execute(self.args()), {'private':True})
            remote.assert_called_once()

    def test_wrong_native_commit_is_rejected_before_network(self):
        with patch.object(builder, 'remote_metadata') as remote:
            with self.assertRaisesRegex(ValueError, 'KRM_EXACT_NATIVE_SHA_REQUIRED'):
                builder.execute(self.args(sha='a'*40))
            remote.assert_not_called()

    def test_old_exact_replacement_is_not_a_krm_exception(self):
        with patch.object(builder, 'remote_metadata') as remote:
            with self.assertRaisesRegex(ValueError, 'KRM_EXACT_NATIVE_SHA_REQUIRED'):
                builder.execute(self.args(sha=builder.EXACT_SHA))
            remote.assert_not_called()

    def test_unknown_mode_rejected_before_network(self):
        with patch.object(builder, 'remote_metadata') as remote:
            with self.assertRaisesRegex(ValueError, 'PROMOTION_MODE_INVALID'):
                builder.execute(self.args(mode='UNREVIEWED_SUCCESSOR'))
            remote.assert_not_called()


class PinnedTestContract(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.dest = Path(self.temp.name)
        (self.dest / 'tests').mkdir()
        self.results = [{'test': name, 'exitCode': int(name == builder.RESTART_TEST)}
                        for name in builder.OFFLINE_TESTS]
        self.original = self.dest / 'tests/Test-PaRestartRestore.ps1.log'
        self.original.write_text('\n'.join(['PASS original'] * 38 +
            ['FAIL stopped_farm_clears_target_intent', 'PA_RESTART_RESTORE_FAIL 1/39']), encoding='utf-16')
        (self.dest / 'tests/results.json').write_text(json.dumps(self.results))
        (self.dest / 'regression.log').write_text('original runner FAIL')
        self.contract = builder.materialize_test_contract(self.dest, builder.KRM_PRODUCT_SHA)

    def corrected_run(self, args, cwd, log):
        self.assertEqual(args[-2:], ['-Root', str(self.dest / 'source')])
        self.assertEqual(Path(args[5]).read_bytes(), (self.dest / self.contract['path']).read_bytes())
        Path(log).write_text('\n'.join(['PASS corrected'] * 41 + ['PA_RESTART_RESTORE_PASS checks=41']))

    def reconcile(self, exit_code=1):
        return builder.reconcile_krm_regressions(self.dest, self.dest / 'source', self.results,
                                               exit_code, self.contract)

    def test_pinned_contract_is_exact_git_blob(self):
        self.assertEqual(builder.digest(self.dest / self.contract['path']), builder.TEST_CONTRACT['sha256'])
        self.assertEqual(self.contract['source_parent'], builder.KRM_PRODUCT_SHA)
        self.assertNotEqual(self.contract['source_commit'], self.contract['product_sha'])

    def test_product_child_cannot_become_product(self):
        with self.assertRaisesRegex(ValueError, 'PRODUCT_MISMATCH'):
            builder.materialize_test_contract(self.dest, self.contract['source_commit'])

    def test_changed_contract_bytes_rejected(self):
        with patch.object(Path, 'read_bytes', return_value=b'changed'):
            with self.assertRaisesRegex(ValueError, 'HASH_CHANGED'):
                builder.materialize_test_contract(self.dest, builder.KRM_PRODUCT_SHA)

    def test_only_known_stale_failure_replaced_and_original_preserved(self):
        before = {p: p.read_bytes() for p in [self.original, self.dest / 'tests/results.json',
                                             self.dest / 'regression.log']}
        with patch.object(builder, 'run', side_effect=self.corrected_run):
            effective, original = self.reconcile()
        self.assertEqual(original['result'], 'FAIL')
        self.assertEqual(original['classification'], 'STALE_TEST_CONTRACT')
        self.assertEqual(len(effective), 13)
        self.assertTrue(all(x['exitCode'] == 0 for x in effective))
        self.assertEqual(self.results[3]['exitCode'], 1)
        self.assertEqual(before, {p: p.read_bytes() for p in before})

    def test_other_failure_is_never_waived(self):
        self.results[0]['exitCode'] = 1
        with patch.object(builder, 'run') as run:
            with self.assertRaisesRegex(ValueError, 'ORIGINAL_REGRESSION_UNEXPECTED'):
                self.reconcile()
            run.assert_not_called()

    def test_missing_or_duplicate_suite_rejected(self):
        for results in [self.results[:-1], self.results[:-1] + [self.results[0]]]:
            with self.subTest(results=results):
                with self.assertRaisesRegex(ValueError, 'COVERAGE_INVALID'):
                    builder.reconcile_krm_regressions(self.dest, self.dest / 'source', results, 1, self.contract)

    def test_runner_failure_or_false_pass_rejected(self):
        for code in [0, 2, 127]:
            with self.subTest(code=code), self.assertRaisesRegex(ValueError, 'ORIGINAL_REGRESSION_UNEXPECTED'):
                self.reconcile(code)

    def test_different_restart_failure_rejected(self):
        self.original.write_text('FAIL other\nPA_RESTART_RESTORE_FAIL 1/39')
        with self.assertRaisesRegex(ValueError, 'ORIGINAL_REGRESSION_UNEXPECTED'):
            self.reconcile()

    def test_corrected_nonzero_is_not_waived(self):
        with patch.object(builder, 'run', side_effect=ValueError('COMMAND_FAILED:powershell.exe')):
            with self.assertRaisesRegex(ValueError, 'COMMAND_FAILED'):
                self.reconcile()

    def test_corrected_empty_or_partial_output_rejected(self):
        for content in ['', 'PA_RESTART_RESTORE_PASS checks=41', 'FAIL other\nPA_RESTART_RESTORE_PASS checks=41']:
            def fake_run(args, cwd, log):
                Path(log).write_text(content)
            with self.subTest(content=content), patch.object(builder, 'run', side_effect=fake_run):
                with self.assertRaisesRegex(ValueError, 'TEST_CONTRACT_FAILED'):
                    self.reconcile()


class ToolingProvenance(unittest.TestCase):
    def run_git(self, args):
        if args[1] == 'status': return ''
        if args[1] == 'remote': return KRM['web']['repository']
        if args[1] == 'ls-remote': return 'a' * 40 + '\t' + KRM['tooling_ref']
        if args[1] == 'rev-parse': return 'a' * 40
        raise AssertionError(args)

    def test_clean_published_checkpoint_records_all_inputs(self):
        with patch.object(builder, 'run', side_effect=self.run_git):
            identity = builder.krm_tooling_identity(KRM)
        self.assertEqual(identity['pushed_sha'], identity['git_sha'])
        self.assertEqual([x['path'] for x in identity['files']], builder.TOOLING_FILES)
        self.assertTrue(all(len(x['sha256']) == 64 for x in identity['files']))

    def test_dirty_unpushed_wrong_remote_rejected(self):
        for command, replacement, error in [('status', ' M other', 'NOT_CLEAN'),
            ('remote', 'https://example.invalid/repo', 'REMOTE_INVALID'),
            ('ls-remote', 'b'*40 + '\tref', 'NOT_PUSHED')]:
            def fake(args):
                return replacement if args[1] == command else self.run_git(args)
            with self.subTest(command=command), patch.object(builder, 'run', side_effect=fake):
                with self.assertRaisesRegex(ValueError, error):
                    builder.krm_tooling_identity(KRM)



class NativeBuildAdmission(unittest.TestCase):
    setUp = PinnedTestContract.setUp
    corrected_run = PinnedTestContract.corrected_run
    reconcile = PinnedTestContract.reconcile
    # Exercise the production inspector with isolated filesystem evidence and
    # controlled Git responses. No network, compile or Production access.
    def test_receipt_admission_and_fail_closed_cases(self):
        with patch.object(builder, 'run', side_effect=self.corrected_run):
            effective, original = self.reconcile()
        native = self.dest / 'source'
        (native / 'conf').mkdir(parents=True)
        (native / 'conf/persistent_agent_commands.json').write_text('{}')
        artifacts = []
        for name in ['login', 'char', 'map']:
            file = native / (name + '-server.exe')
            file.write_bytes(name.encode())
            artifacts.append({'path': file.name, 'sha256': builder.digest(file)})
        (self.dest / 'build.log').write_text('fixture build log')
        suites = []
        for item in effective + [{'test': x} for x in builder.KRM_TESTS]:
            name = 'm1-policy.log' if item['test'] == 'C++ M1 supply policy' else Path(item['test']).name + '.log'
            log = self.dest / 'tests' / name
            if not log.exists(): log.write_text('fixture PASS')
            suites.append({'test_suite': item['test'], 'result': 'PASS',
                           'receipt': {'path': log.relative_to(self.dest).as_posix(), 'sha256': builder.digest(log)}})
        tooling = {'git_sha': 'a'*40, 'pushed_sha': 'a'*40, 'ref': KRM['tooling_ref'],
                   'repository': KRM['web']['repository'], 'source_tree_state': 'CLEAN',
                   'files': [{'path': x, 'sha256': builder.digest(ROOT / x), 'source_blob_oid': 'c'*40}
                             for x in builder.TOOLING_FILES]}
        receipt = {'schema_version': 'native-build-v1', 'native_git_sha': builder.KRM_PRODUCT_SHA,
            'canonical_repository': builder.URL, 'canonical_branch': KRM['native']['release_ref'][11:],
            'build_configuration': 'Release x64', 'source_tree_state': 'CLEAN', 'tests_result': 'PASS',
            'toolchain': {'version': 'fixture'}, 'built_at': 'fixture', 'source_root': str(native),
            'build_tooling': tooling, 'test_contract': self.contract, 'original_regression': original,
            'build_log': {'path': 'build.log', 'sha256': builder.digest(self.dest / 'build.log')},
            'tests_run': suites, 'artifacts': artifacts, 'binary_sha256': artifacts[2]['sha256'],
            'config_artifacts': [{'source_path': 'conf/persistent_agent_commands.json',
                                 'source_git_sha': builder.KRM_PRODUCT_SHA, 'source_blob_oid': 'c'*40,
                                 'sha256': builder.digest(native / 'conf/persistent_agent_commands.json')}]}
        receipt_file = self.dest / 'build-receipt.json'
        receipt_file.write_text(json.dumps(receipt))
        script = r"""
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
const input=JSON.parse(fs.readFileSync(0,'utf8'));
const {root,base,native,receiptFile,krm}=input;
const text=fs.readFileSync(path.join(root,'ops/ro-stack/krm-successor-contract.mjs'),'utf8');
const code=text.slice(text.indexOf('export function inspectKrmNativeBuild')).replace('export function','function');
const pristine=JSON.parse(fs.readFileSync(receiptFile,'utf8'));
let mode='';
const git=(dir,...args)=>{
  if(args[0]==='remote') return krm.web.repository;
  if(args[0]==='ls-remote') return (mode==='unpushed'?'e':'b').repeat(40)+'\t'+krm.tooling_ref;
  if(args[0]==='merge-base') { if(mode==='unrelated') throw Error('NOT_ANCESTOR'); return ''; }
  if(args[0]==='status') return mode==='dirty'?' M pinned-script':'';
  if(args[0]==='rev-parse') {
    if(args[1]==='HEAD') return 'b'.repeat(40);
    if(mode==='changed-head-blob' && args[1].startsWith('b'.repeat(40)+':')) return 'd'.repeat(40);
    return 'c'.repeat(40);
  }
  throw Error('UNEXPECTED_GIT:'+args.join(' '));
};
const digest=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const boundedPath=(root,p)=>{
  const absolute=path.resolve(root,p), relative=path.relative(root,absolute);
  if(relative.startsWith('..')||path.isAbsolute(relative)) throw Error('PATH_ESCAPE');
  return absolute;
};
const check=(ok,code)=>{if(!ok)throw Error(code)};
const sameHash=(a,b)=>/^[a-f0-9]{64}$/i.test(a||'') && a.toLowerCase()===String(b).toLowerCase();
const inspect=new Function('fs','path','fileURLToPath','git','KRM','digest','boundedPath','readJson','check','sameHash',
  code.replace("new URL('../../',import.meta.url)","'fixture'")+ ';return inspectKrmNativeBuild;')(
  fs,path,()=>root,git,krm,digest,boundedPath,p=>JSON.parse(fs.readFileSync(p,'utf8')),check,sameHash);
const cases=[
 ['published-ancestor',null,null],
 ['original-utf8-bom',null,null],
 ['original-invalid-utf8',null,'encoded data'],
 ['unpushed',null,'NOT_PUSHED'],
 ['unrelated',null,'NOT_ANCESTOR'],
 ['dirty',null,'BYTES_CHANGED'],
 ['changed-head-blob',null,'BYTES_CHANGED'],
 ['wrong-build-hash',b=>b.build_tooling.files[0].sha256='0'.repeat(64),'BYTES_CHANGED'],
 ['missing-pinned-input',b=>b.build_tooling.files.pop(),'BYTES_CHANGED'],
 ['duplicate-pinned-input',b=>b.build_tooling.files[1]=b.build_tooling.files[0],'BYTES_CHANGED'],
 ['wrong-contract',b=>b.test_contract.source_commit='d'.repeat(40),'CONTRACT_CHANGED'],
 ['wrong-contract-hash',b=>b.test_contract.sha256='0'.repeat(64),'CONTRACT_CHANGED'],
 ['wrong-contract-product',b=>b.test_contract.product_sha=b.test_contract.source_commit,'CONTRACT_CHANGED'],
 ['missing-original',b=>delete b.original_regression,'ORIGINAL_REGRESSION_REQUIRED'],
 ['rewritten-original-pass',b=>b.original_regression.result='PASS','ORIGINAL_REGRESSION_REQUIRED'],
 ['original-hash-changed',b=>b.original_regression.receipt.sha256='0'.repeat(64),'ORIGINAL_REGRESSION_CHANGED'],
 ['missing-suite',b=>b.tests_run.pop(),'COVERAGE_INVALID'],
 ['duplicate-suite',b=>b.tests_run[b.tests_run.length-1]=b.tests_run[0],'COVERAGE_INVALID'],
 ['effective-test-fail',b=>b.tests_run[0].result='FAIL','REGRESSION_REQUIRED'],
 ['product-is-test-child',b=>b.native_git_sha=b.test_contract.source_commit,'BUILD_IDENTITY_INVALID'],
 ['binary-changed',b=>b.artifacts[0].sha256='0'.repeat(64),'ARTIFACT_CHANGED'],
 ['config-changed',b=>b.config_artifacts[0].sha256='0'.repeat(64),'COMMAND_CONTRACT_CHANGED'],
];
const originalFile=path.join(base,pristine.original_regression.results.path);
const originalBytes=fs.readFileSync(originalFile);
for(const [name,mutate,expected] of cases){
  mode=name;
  const b=structuredClone(pristine); if(mutate)mutate(b);
  fs.writeFileSync(originalFile,name==='original-utf8-bom'
    ? Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),originalBytes])
    : name==='original-invalid-utf8' ? Buffer.concat([originalBytes,Buffer.from([0xff])]) : originalBytes);
  b.original_regression && (b.original_regression.results.sha256=digest(originalFile));
  fs.writeFileSync(receiptFile,JSON.stringify(b));
  let error=null;
  try {inspect(receiptFile,native)} catch(e){error=e.message}
  if(expected ? !error?.includes(expected) : error) throw Error(name+': '+error+' expected '+expected);
}
console.log(JSON.stringify({passed:cases.length}));
"""
        result = subprocess.run(['node', '--input-type=module', '-e', script],
            input=json.dumps({'root': str(ROOT), 'base': str(self.dest), 'native': str(native),
                              'receiptFile': str(receipt_file), 'krm': KRM}),
            capture_output=True, text=True, cwd=ROOT)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout), {'passed': 22})

class GeneratedHarnessCleanup(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.source = Path(self.temp.name) / 'source'
        self.output = self.source / 'tools/pa-command-contract/out'
        self.output.mkdir(parents=True)
        self.names = ['kafra-source.inc', 'merchant-source.inc', 'refine-options-types.inc',
                      'refine-projection-source.inc', 'refine-source.inc']
        for name in self.names + ['unrecognized.inc']:
            (self.output / name).write_bytes(('generated ' + name).encode())

    def test_exact_krm_outputs_recorded_and_removed_unknown_preserved(self):
        with patch.object(builder, 'run', return_value=''):
            records = builder.remove_generated_test_outputs(self.source, True)
        self.assertEqual(len(records), 5)
        self.assertEqual({Path(r['path']).name for r in records}, set(self.names))
        self.assertTrue(all(len(r['sha256']) == 64 for r in records))
        self.assertTrue((self.output / 'unrecognized.inc').exists())
        self.assertTrue(all(not (self.output / name).exists() for name in self.names))

    def test_legacy_build_does_not_remove_krm_outputs(self):
        with patch.object(builder, 'run', return_value=''):
            self.assertEqual(builder.remove_generated_test_outputs(self.source), [])
        self.assertTrue(all((self.output / name).exists() for name in self.names))

    def test_tracked_source_never_removed(self):
        with patch.object(builder, 'run', return_value='tools/pa-command-contract/out/kafra-source.inc'):
            with self.assertRaisesRegex(ValueError, 'GENERATED_PATH_TRACKED'):
                builder.remove_generated_test_outputs(self.source, True)
        self.assertTrue(all((self.output / name).exists() for name in self.names))


class DirectNativeBuild(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.dest = Path(self.temp.name)
        self.src = self.dest / 'source'
        self.src.mkdir()
        (self.dest / 'tests').mkdir()
        self.krm = successor_contract()
        self.profile = self.krm['native_build']
        self.results = [{'test': x, 'exitCode': 0} for x in builder.OFFLINE_TESTS]
        self.restart = self.dest / 'tests' / builder.suite_log(builder.RESTART_TEST)
        self.restart.write_text('\n'.join(['PASS check'] * 41 + ['PA_RESTART_RESTORE_PASS checks=41']))
        (self.dest / 'tests/results.json').write_text(json.dumps(self.results))
        (self.dest / 'regression.log').write_text('NATIVE_OFFLINE_REGRESSION_PASS programs=13')

    def test_explicit_profiles_preserve_legacy_and_accept_direct(self):
        self.assertIsNone(builder.native_build_profile(KRM))
        self.assertEqual(builder.native_build_profile(self.krm), self.profile)
        legacy = copy.deepcopy(KRM)
        legacy['native_build'] = {'profile': 'LEGACY_838_STALE_TEST'}
        self.assertIsNone(builder.native_build_profile(legacy))

    def test_focused_sql_input_is_source_bound_and_traversal_stays_blocked(self):
        row = self.profile['focused_tests'][0]
        row['inputs'].append('sql-files/upgrades/upgrade_20260928_combat_observation.sql')
        self.assertEqual(builder.native_build_profile(self.krm), self.profile)
        row['inputs'][-1] = 'sql-files/../outside.sql'
        with self.assertRaisesRegex(ValueError, 'TEST_INPUTS_INVALID'):
            builder.native_build_profile(self.krm)

    def test_missing_unknown_cross_product_profiles_fail_closed(self):
        for mutate, error in [
            (lambda k: k.pop('native_build'), 'PROFILE_REQUIRED'),
            (lambda k: k['native_build'].update(profile='UNKNOWN'), 'PROFILE_REQUIRED'),
            (lambda k: k['native_build'].update(source_sha='a'*40), 'PROFILE_REQUIRED'),
            (lambda k: k['native_build'].update(release_ref='refs/heads/other'), 'PROFILE_REQUIRED'),
            (lambda k: k['native_build']['restart_contract'].update(checks=1), 'RESTART_CONTRACT_CHANGED'),
            (lambda k: k['native_build']['restart_contract'].update(sha256='0'*64), 'RESTART_CONTRACT_CHANGED'),
        ]:
            k = copy.deepcopy(self.krm); mutate(k)
            with self.subTest(error=error), self.assertRaisesRegex(ValueError, error):
                builder.native_build_profile(k)
        legacy = copy.deepcopy(KRM); legacy['native_build'] = self.profile
        with self.assertRaisesRegex(ValueError, 'LEGACY_PROFILE_CHANGED'):
            builder.native_build_profile(legacy)

    def test_approach_coverage_cannot_be_removed_or_redirected(self):
        for change in [lambda rows: rows.clear(), lambda rows: rows.append(copy.deepcopy(rows[0])),
                       lambda rows: rows[0].update(test='tools/pa-command-contract/other.py'),
                       lambda rows: rows[0].update(pass_marker='PASS'),
                       lambda rows: rows[0].update(artifacts=['result.json']),
                       lambda rows: rows[0].update(output='../escape')]:
            k = copy.deepcopy(self.krm); change(k['native_build']['focused_tests'])
            with self.subTest(change=change), self.assertRaises(ValueError):
                builder.native_build_profile(k)

    def test_later_sha_requires_explicit_combat_regression(self):
        k = successor_contract('a'*40)
        with self.assertRaisesRegex(ValueError, 'COMBAT_COVERAGE_REQUIRED'):
            builder.native_build_profile(k)
        combat = {'test': 'tools/pa-command-contract/test-combat.py', 'runner': 'python-output',
                  'inputs': ['tools/pa-command-contract/test-combat.py'], 'output': 'combat',
                  'artifacts': ['result.json'], 'pass_marker': 'COMBAT_PASS'}
        k['native_build']['focused_tests'].append(combat)
        k['native_build']['combat_tests'] = [combat['test']]
        self.assertEqual(builder.native_build_profile(k)['combat_tests'], [combat['test']])
        k['native_build']['combat_tests'] = [builder.APPROACH_TEST]
        with self.assertRaisesRegex(ValueError, 'COMBAT_COVERAGE_REQUIRED'):
            builder.native_build_profile(k)

    def test_direct_result_keeps_native_restart_and_original_pass_evidence(self):
        before = self.restart.read_bytes()
        record = builder.direct_regressions(self.dest, self.results, 0, self.profile)
        self.assertEqual(record['classification'], 'CANONICAL_DIRECT_PASS')
        self.assertEqual(record['result'], 'PASS')
        self.assertEqual(record['test_suite'], builder.RESTART_TEST)
        self.assertEqual(self.restart.read_bytes(), before)
        self.assertEqual(len(self.results), 13)

    def test_direct_rejects_nonzero_and_missing_duplicate_false_pass(self):
        for results, code, error in [
            (self.results, 1, 'REGRESSION_FAILED'), (self.results, True, 'REGRESSION_FAILED'),
            (self.results[:-1], 0, 'COVERAGE_INVALID'),
            (self.results[:-1] + [self.results[0]], 0, 'COVERAGE_INVALID'),
            ([dict(x, exitCode=1 if x['test'] == builder.RESTART_TEST else 0) for x in self.results], 0, 'REGRESSION_FAILED')]:
            with self.subTest(code=code, error=error), self.assertRaisesRegex(ValueError, error):
                builder.direct_regressions(self.dest, results, code, self.profile)
        for output in ['', 'PA_RESTART_RESTORE_PASS checks=41',
                       '\n'.join(['PASS x']*41 + ['FAIL x', 'PA_RESTART_RESTORE_PASS checks=41']),
                       '\n'.join(['PASS x']*38 + ['FAIL stopped_farm_clears_target_intent', 'PA_RESTART_RESTORE_FAIL 1/39'])]:
            self.restart.write_text(output)
            with self.subTest(output=output[-45:]), self.assertRaisesRegex(ValueError, 'OUTPUT_INVALID'):
                builder.direct_regressions(self.dest, self.results, 0, self.profile)

    def test_direct_sha_and_profile_checked_before_network(self):
        original = builder.read
        args = SimpleNamespace(sha=builder.APPROACH_SHA, promotion_mode=self.krm['mode'],
                               verify_remote_only=True, output=None)
        with patch.object(builder, 'read', side_effect=lambda p: self.krm if Path(p).name ==
                          'ci824-krm-release-contract.json' else original(p)), \
             patch.object(builder, 'remote_metadata', return_value={'private': True}) as remote:
            self.assertEqual(builder.execute(args), {'private': True})
            remote.reset_mock(); args.sha = 'a'*40
            with self.assertRaisesRegex(ValueError, 'EXACT_NATIVE_SHA_REQUIRED'):
                builder.execute(args)
            remote.assert_not_called()
            args.sha = builder.APPROACH_SHA; self.krm.pop('native_build')
            with self.assertRaisesRegex(ValueError, 'PROFILE_REQUIRED'):
                builder.execute(args)
            remote.assert_not_called()

    def focused_run(self, args, cwd, log):
        self.assertEqual(args[:2], [sys.executable, '-B'])
        self.assertEqual(args[-2], '--output')
        output = Path(args[-1]); output.mkdir()
        row = self.profile['focused_tests'][0]
        for name in row['artifacts']:
            (output / name).write_text('fixture evidence')
        (self.src / 'src/map').mkdir(parents=True, exist_ok=True)
        (self.src / 'src/map/persistent_agent.cpp').write_text('fixture source')
        (output / 'result.json').write_text(json.dumps({'result': 'PASS', 'baseline': False,
            'runtime_started': False, 'source_sha256': builder.digest(self.src / 'src/map/persistent_agent.cpp'),
            'generated_sha256': builder.digest(output / 'service-approach-extracted.cpp')}))
        Path(log).write_text('PASS fixture\n' + row['pass_marker'])

    def test_focused_runner_hash_binds_exact_artifacts_and_uses_python(self):
        with patch.object(builder, 'run', side_effect=self.focused_run):
            results, artifacts = builder.run_focused_tests(self.dest, self.src, self.profile)
        self.assertEqual(results, [{'test': builder.APPROACH_TEST, 'exitCode': 0}])
        self.assertEqual(len(artifacts), 7)
        self.assertTrue(all(builder.digest(self.dest / x['path']) == x['sha256'] for x in artifacts))

    def test_focused_runner_rejects_partial_and_nonzero(self):
        with patch.object(builder, 'run', side_effect=ValueError('COMMAND_FAILED')):
            with self.assertRaisesRegex(ValueError, 'COMMAND_FAILED'):
                builder.run_focused_tests(self.dest, self.src, self.profile)
        with patch.object(builder, 'run', side_effect=lambda args, cwd, log: Path(log).write_text('PASS')):
            with self.assertRaisesRegex(ValueError, 'PASS_MARKER_MISSING'):
                builder.run_focused_tests(self.dest, self.src, self.profile)

    def test_powershell_runner_syntax(self):
        script = str(ROOT / 'scripts/test-krm-native-release.ps1').replace("'", "''")
        command = "$e=$null; [System.Management.Automation.Language.Parser]::ParseFile('" + script + "',[ref]$null,[ref]$e)|Out-Null; if($e.Count){throw 'RUNNER_PARSE_FAILED'}"
        result = subprocess.run(['powershell.exe', '-NoProfile', '-Command', command], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_source_inputs_bind_git_blob_raw_bytes_and_ancestry(self):
        names = {builder.OFFLINE_RUNNER, *builder.KRM_TESTS,
                 *[x for x in builder.OFFLINE_TESTS if x != 'C++ M1 supply policy'],
                 'tools/pa-command-contract/test-m1-supply-policy.cpp',
                 *self.profile['focused_tests'][0]['inputs']}
        restart_bytes = (ROOT / builder.TEST_CONTRACT['tooling_path']).read_bytes().replace(b'\r\n', b'\n')
        for name in names:
            file = self.src / name; file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(restart_bytes if name == builder.RESTART_TEST else b'fixture\n')
        calls = []
        def git(args, cwd):
            calls.append(args)
            if args[1] == 'merge-base': return ''
            if args[-1] == 'HEAD': return builder.APPROACH_SHA
            if args[-1].endswith(':' + builder.RESTART_TEST): return builder.TEST_CONTRACT['source_blob_oid']
            return 'c'*40
        def blob(args, **kwargs):
            return SimpleNamespace(returncode=0, stdout=restart_bytes if args[-1] ==
                                   builder.TEST_CONTRACT['source_blob_oid'] else b'fixture\n')
        with patch.object(builder, 'run', side_effect=git), patch.object(builder.subprocess, 'run', side_effect=blob):
            identity = builder.direct_source_identity(self.src, self.krm, self.profile)
            self.assertEqual({x['path'] for x in identity['inputs']}, names)
            self.assertTrue(any(x[1] == 'merge-base' and builder.APPROACH_SHA in x for x in calls))
            (self.src / builder.APPROACH_TEST).write_bytes(b'changed\n')
            with self.assertRaisesRegex(ValueError, 'INPUT_BYTES_CHANGED'):
                builder.direct_source_identity(self.src, self.krm, self.profile)


class DirectBuildAdmission(unittest.TestCase):
    setUp = DirectNativeBuild.setUp
    # Actual parent verifier or its exact uncommitted proposal; no network/native build.
    def test_direct_verifier_acceptance_and_tamper_matrix(self):
        source = os.environ.get('NATIVE_BUILD_VERIFIER_PROPOSAL')
        verifier = Path(source) if source else ROOT / 'ops/ro-stack/krm-successor-contract.mjs'
        text = verifier.read_text(encoding='utf-8')
        self.assertIn('function inspectKrmDirectNativeBuild(', text,
                      'Parent must integrate the delivered verifier proposal; no admission bypass.')
        begin = text.index('function inspectKrmDirectNativeBuild(')
        code = text[begin:text.index('\n}', begin) + 2]
        helper = text.index('export function assertKrmCombatBuildCoverage(')
        code = text[helper:begin].replace('export function ', 'function ') + code
        row = self.profile['focused_tests'][0]
        out = self.dest / 'tests' / row['output']; out.mkdir()
        input_names = sorted({builder.OFFLINE_RUNNER, *builder.KRM_TESTS,
            *[x for x in builder.OFFLINE_TESTS if x != 'C++ M1 supply policy'],
            'tools/pa-command-contract/test-m1-supply-policy.cpp', *row['inputs']})
        inputs = []
        for name in input_names + ['conf/persistent_agent_commands.json', 'src/map/persistent_agent.cpp']:
            file = self.src / name; file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes((ROOT / builder.TEST_CONTRACT['tooling_path']).read_bytes().replace(b'\r\n', b'\n')
                             if name == builder.RESTART_TEST else b'fixture input')
            if name in input_names:
                inputs.append({'path': name, 'sha256': builder.digest(file), 'source_blob_oid':
                    builder.TEST_CONTRACT['source_blob_oid'] if name == builder.RESTART_TEST else 'c'*40})
        for name in row['artifacts']: (out / name).write_bytes(b'fixture artifact')
        (out / 'result.json').write_text(json.dumps({'result': 'PASS', 'baseline': False, 'runtime_started': False,
            'source_sha256': builder.digest(self.src / 'src/map/persistent_agent.cpp'),
            'generated_sha256': builder.digest(out / 'service-approach-extracted.cpp')}))
        (self.dest / 'build.log').write_text('fixture build')
        (self.dest / 'krm-regression.log').write_text('fixture krm')
        (self.dest / 'tests/krm-results.json').write_text(json.dumps([{'test': x, 'exitCode': 0} for x in builder.KRM_TESTS]))
        suites = builder.OFFLINE_TESTS + builder.KRM_TESTS + [builder.APPROACH_TEST]
        runs = []
        for name in suites:
            log = self.dest / 'tests' / builder.suite_log(name)
            if not log.exists(): log.write_text(row['pass_marker'] if name == builder.APPROACH_TEST else 'fixture PASS')
            runs.append({'test_suite': name, 'result': 'PASS', 'receipt': builder.evidence(self.dest, log)})
        compiled = []
        stderr = []
        for name in builder.KRM_TESTS:
            if name.endswith('.mjs'):
                file = self.dest / 'tests' / (Path(name).name + '.log.stderr'); file.write_text('')
                stderr.append(builder.evidence(self.dest, file))
        for name in ['m1-policy', 'merchant', 'refine', 'kafra']:
            for suffix in ['.exe', '.obj']:
                file = self.dest / 'tests' / (name + suffix); file.write_bytes(b'fixture binary')
                compiled.append(builder.evidence(self.dest, file))
        binaries = []
        for name in ['login', 'char', 'map']:
            file = self.src / (name + '-server.exe'); file.write_bytes(b'fixture ' + name.encode())
            binaries.append({'path': file.name, 'sha256': builder.digest(file)})
        receipt = {'schema_version': 'native-build-v1', 'native_git_sha': builder.APPROACH_SHA,
            'canonical_repository': builder.URL, 'canonical_branch': self.profile['release_ref'][11:],
            'build_configuration': 'Release x64', 'source_tree_state': 'CLEAN', 'tests_result': 'PASS',
            'toolchain': {'version': 'fixture'}, 'built_at': 'fixture', 'source_root': str(self.src),
            'binary_path': 'source/map-server.exe', 'artifacts': binaries, 'binary_sha256': binaries[2]['sha256'],
            'remote': {'repository': builder.REPO, 'private': True, 'branch': 'main'},
            'native_build': self.profile,
            'build_tooling': {'git_sha': 'a'*40, 'pushed_sha': 'a'*40, 'ref': self.krm['tooling_ref'],
                'repository': self.krm['web']['repository'], 'source_tree_state': 'CLEAN',
                'files': [{'path': x, 'sha256': builder.digest(ROOT / x), 'source_blob_oid': 'c'*40} for x in builder.TOOLING_FILES]},
            'source_identity': {'source_sha': builder.APPROACH_SHA, 'release_ref': self.profile['release_ref'],
                                'source_tree_oid': 'd'*40, 'inputs': inputs},
            'test_contract': {'identity': builder.DIRECT_PROFILE, 'repository': builder.URL,
                'ref': self.profile['release_ref'], 'source_commit': builder.APPROACH_SHA, 'product_sha': builder.APPROACH_SHA,
                **self.profile['restart_contract'], 'path': 'source/'+builder.RESTART_TEST, 'provenance': 'CANONICAL_NATIVE_SOURCE'},
            'original_regression': builder.direct_regressions(self.dest, self.results, 0, self.profile),
            'build_log': builder.evidence(self.dest, self.dest/'build.log'), 'tests_run': runs,
            'test_manifest': {'schema_version': 1, 'required_suites': suites,
                'results': [builder.evidence(self.dest, self.dest/'tests'/x) for x in ['results.json','krm-results.json']],
                'runner_logs': [builder.evidence(self.dest,self.dest/x) for x in ['regression.log','krm-regression.log']],
                'focused_results': [{'test': builder.APPROACH_TEST, 'exitCode': 0}],
                'focused_artifacts': [builder.evidence(self.dest,out/x) for x in row['artifacts']],
                'compiled_artifacts': compiled, 'stderr_artifacts': stderr},
            'config_artifacts': [{'source_path': 'conf/persistent_agent_commands.json',
                'candidate_package_path': 'source/conf/persistent_agent_commands.json', 'source_git_sha': builder.APPROACH_SHA,
                'source_blob_oid': 'c'*40, 'sha256': builder.digest(self.src/'conf/persistent_agent_commands.json')}]}
        script = r'''
import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';
const {code,root,base,native,krm,receipt}=JSON.parse(fs.readFileSync(0,'utf8'));
let mode=''; const hash=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const boundedPath=(root,p)=>{const dest=path.resolve(root,p),rel=path.relative(root,dest);check(!rel.startsWith('..')&&!path.isAbsolute(rel),'PATH_ESCAPE');return dest};
const git=(dir,...args)=>{
 const n=path.resolve(dir)===path.resolve(native);
 if(args[0]==='remote')return n?krm.native.repository:krm.web.repository;
 if(args[0]==='ls-remote')return (mode==='ref-moved'&&n?'e'.repeat(40):n?krm.native.accepted_source_sha:'b'.repeat(40))+'\tref';
 if(args[0]==='merge-base'){check(mode!=='bad-ancestry','NOT_ANCESTOR');return '';}
 if(args[0]==='status')return mode==='dirty-source'&&n?' M source':'';
 if(args[0]==='rev-parse'&&args[1]==='HEAD')return n?krm.native.accepted_source_sha:'b'.repeat(40);
 if(args[0]==='rev-parse'&&args[1].endsWith('^{tree}'))return 'd'.repeat(40);
 if(args[0]==='rev-parse'||args[0]==='hash-object'){
   if(mode==='raw-source-changed'&&args[0]==='hash-object')return 'e'.repeat(40);
   return args.at(-1).endsWith('tools/pa-restart-restore/Test-PaRestartRestore.ps1')?'3d7bfc8faa2afaf640891734a6727294594eed25':'c'.repeat(40);
 }throw Error('UNEXPECTED_GIT');};
const sameHash=(a,b)=>/^[a-f0-9]{64}$/i.test(a||'')&&a.toLowerCase()===String(b).toLowerCase();
const inspect=new Function('fs','path','fileURLToPath','git','KRM','readJson','digest','boundedPath','check','sameHash',
 code.replace("new URL('../../',import.meta.url)","'fixture'")+';return inspectKrmDirectNativeBuild;')(
 fs,path,()=>root,git,krm,p=>JSON.parse(fs.readFileSync(p,'utf8')),hash,boundedPath,check,sameHash);
const cases=[
 ['direct-pass',null,null],['ref-moved',null,'SOURCE_CHANGED'],['bad-ancestry',null,'NOT_ANCESTOR'],
 ['dirty-source',null,'SOURCE_CHANGED'],['raw-source-changed',null,'INPUTS_CHANGED'],
 ['wrong-sha',b=>b.native_git_sha='e'.repeat(40),'IDENTITY_INVALID'],
 ['wrong-profile',b=>b.native_build.profile='LEGACY_838_STALE_TEST','PROFILE_CHANGED'],
 ['legacy-test',b=>b.test_contract.identity='krm-restart-restore-2b2c6c7','CONTRACT_CHANGED'],
 ['legacy-regression',b=>b.original_regression.result='FAIL','REGRESSION_REQUIRED'],
 ['runner-nonzero',b=>b.original_regression.exit_code=1,'REGRESSION_REQUIRED'],
 ['missing-suite',b=>b.tests_run.pop(),'COVERAGE_INVALID'],
 ['duplicate-suite',b=>b.tests_run[1]=b.tests_run[0],'COVERAGE_INVALID'],
 ['suite-fail',b=>b.tests_run[0].result='FAIL','COVERAGE_INVALID'],
 ['missing-approach-result',b=>b.test_manifest.focused_results=[],'MANIFEST_INVALID'],
 ['failed-approach-result',b=>b.test_manifest.focused_results[0].exitCode=1,'MANIFEST_INVALID'],
 ['missing-input',b=>b.source_identity.inputs.pop(),'INPUTS_CHANGED'],
 ['input-hash',b=>b.source_identity.inputs[0].sha256='0'.repeat(64),'INPUTS_CHANGED'],
 ['source-tree',b=>b.source_identity.source_tree_oid='0'.repeat(40),'INPUTS_CHANGED'],
 ['tooling-hash',b=>b.build_tooling.files[0].sha256='0'.repeat(64),'BYTES_CHANGED'],
 ['missing-tooling',b=>b.build_tooling.files.pop(),'BYTES_CHANGED'],
 ['restart-hash',b=>b.test_contract.sha256='0'.repeat(64),'CONTRACT_CHANGED'],
 ['build-log',b=>b.build_log.sha256='0'.repeat(64),'EVIDENCE_CHANGED'],
 ['test-log',b=>b.tests_run[0].receipt.sha256='0'.repeat(64),'EVIDENCE_CHANGED'],
 ['test-path',b=>b.tests_run[0].receipt.path='../other','EVIDENCE_CHANGED'],
 ['missing-compiled',b=>b.test_manifest.compiled_artifacts.pop(),'ARTIFACT_COVERAGE_INVALID'],
 ['missing-stderr',b=>b.test_manifest.stderr_artifacts.pop(),'ARTIFACT_COVERAGE_INVALID'],
 ['missing-focused-artifact',b=>b.test_manifest.focused_artifacts.pop(),'ARTIFACT_COVERAGE_INVALID'],
 ['focused-artifact-hash',b=>b.test_manifest.focused_artifacts[0].sha256='0'.repeat(64),'EVIDENCE_CHANGED'],
 ['binary-hash',b=>b.artifacts[0].sha256='0'.repeat(64),'ARTIFACT_CHANGED'],
 ['duplicate-binary',b=>b.artifacts[1]=b.artifacts[0],'ARTIFACT_CHANGED'],
 ['config-hash',b=>b.config_artifacts[0].sha256='0'.repeat(64),'CONTRACT_CHANGED'],
 ['config-identity',b=>b.config_artifacts[0].source_git_sha='0'.repeat(40),'CONTRACT_CHANGED']];
const file=path.join(base,'build-receipt.json');
for(const [name,mutate,expected] of cases){mode=name;const b=structuredClone(receipt);mutate?.(b);fs.writeFileSync(file,JSON.stringify(b));
 let error=null;try{inspect(file,native)}catch(e){error=e.message}
 if(expected?!error?.includes(expected):error)throw Error(name+': '+error+' expected '+expected);}
console.log(JSON.stringify({passed:cases.length}));
'''
        result = subprocess.run(['node', '--input-type=module', '-e', script],
            input=json.dumps({'code': code, 'root': str(ROOT), 'base': str(self.dest), 'native': str(self.src),
                             'krm': self.krm, 'receipt': receipt}), capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout), {'passed': 32})


if __name__ == '__main__':
    unittest.main()
