import importlib.util
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
import unittest
import json
import subprocess
import sys
import tempfile

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('native_builder', ROOT / 'scripts/build-native-candidate.py')
builder = importlib.util.module_from_spec(spec)
spec.loader.exec_module(builder)
KRM = builder.read(ROOT / 'docs/project-control/ci824-krm-release-contract.json')


class NativeReleaseSelection(unittest.TestCase):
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


if __name__ == '__main__':
    unittest.main()
