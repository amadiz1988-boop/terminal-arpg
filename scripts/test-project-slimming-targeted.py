import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('targeted', Path(__file__).with_name('project-slimming-targeted.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class TargetedTests(unittest.TestCase):
    def test_shortlist_bounded_and_protected(self):
        rows = [{'id':str(i), 'size':i, 'knip_findings':[{'finding':'files'}], 'protected':i == 50, 'static_refs':0, 'dynamic_refs':0} for i in range(51)]
        result = module.shortlist(rows)
        self.assertEqual(len(result), 20)
        self.assertEqual(result[0]['id'], '49')

    def test_positive_reference_excludes_shortlist(self):
        self.assertEqual(module.shortlist([{'id':'a', 'size':1, 'knip_findings':[{'finding':'files'}], 'protected':False, 'static_refs':0, 'dynamic_refs':1}]), [])

    def test_optional_peer_does_not_prove_required(self):
        lock={'packages':{'node_modules/vinext':{'peerDependencies':{'@vitejs/plugin-rsc':'1'}, 'peerDependenciesMeta':{'@vitejs/plugin-rsc':{'optional':True}}}}}
        users=module.required_users(lock,'@vitejs/plugin-rsc')
        self.assertTrue(users[0]['optional'])
        self.assertEqual(module.decide_dependency('@vitejs/plugin-rsc',users,{})[0], 'UNKNOWN')

    def test_mandatory_dependency_has_separate_proof(self):
        users=[{'package':'node_modules/react-day-picker','optional':False}]
        self.assertEqual(module.decide_dependency('date-fns',users,{})[0], 'USED_RUNTIME')
        self.assertEqual(module.decide_dependency('date-fns',[],{})[0], 'UNKNOWN')

    def test_explicit_type_request(self):
        configs={'tsconfig.json':{'compilerOptions':{'types':['node']}}}
        self.assertEqual(module.decide_dependency('@types/node',[],configs)[0], 'USED_TYPES')

    def test_native_and_active_authority(self):
        self.assertTrue(module.protected_now({'id':'WEB:ops/ro-stack/dashboard.mjs','protected':False}))
        self.assertTrue(module.protected_now({'id':'NATIVE:src/map/x.cpp','protected':True}))

    def test_same_basename_different_repo_is_not_reference(self):
        self.assertFalse(module.reference_scope('ASSET:README.md','WEB:scripts/test-active-web-entrypoint.mjs'))
        self.assertTrue(module.reference_scope('WEB:public/a.png','ASSET:krm/v1/manifest/manifest.json'))

    def test_package_size_is_not_asset_size(self):
        self.assertEqual(module.asset_category('ASSET:krm/v1/build.py'), 'OTHER')
        self.assertEqual(module.asset_category('WEB:public/audio.wav'), 'AUDIO')


if __name__ == '__main__':
    unittest.main()
