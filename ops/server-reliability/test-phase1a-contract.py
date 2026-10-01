"""Bounded fail-closed contract regressions; no SCM or network mutations."""
import importlib.util,pathlib,subprocess,sys,unittest
ROOT=pathlib.Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('runtime',ROOT/'test-phase1a-runtime.py')
runtime=importlib.util.module_from_spec(spec);spec.loader.exec_module(runtime)
class Contract(unittest.TestCase):
    def test_empty_descriptor_is_allowed(self):
        self.assertEqual(runtime.cmdline_values('windows_process_info{cmdline="",process="map-server"} 1'),[''])
    def test_nonempty_and_escaped_values_fail(self):
        for value in ['secret',' ',r'\"',r'\\',r'\n']:
            with self.subTest(value=value):
                self.assertTrue(any(runtime.cmdline_values('windows_process_info{process="map-server",cmdline="'+value+'"} 1')))
    def test_mixed_samples_do_not_hide_leak(self):
        body='m{cmdline=""} 1\nm{cmdline="secret"} 1'
        self.assertEqual(sum(bool(v) for v in runtime.cmdline_values(body)),1)
    def test_empty_readback_never_passes(self):
        self.assertFalse(runtime.stored_labeldrop_pass([]))
    def test_stored_empty_label_still_fails(self):
        self.assertFalse(runtime.stored_labeldrop_pass([{'metric':{'cmdline':''}}]))
    def test_populated_clean_readback_passes(self):
        self.assertTrue(runtime.stored_labeldrop_pass([{'metric':{'process':'map-server'}}]))
    def test_admin_disabled_response_is_exact(self):
        self.assertTrue(runtime.disabled_api_pass('/api/v1/admin/tsdb/snapshot',500,'{"status":"error","errorType":"unavailable","error":"admin APIs disabled"}'))
        self.assertFalse(runtime.disabled_api_pass('/api/v1/admin/tsdb/snapshot',500,'{"status":"error","errorType":"internal","error":"disk failure"}'))
    def test_default_has_no_side_effects(self):
        p=subprocess.run([sys.executable,'-B',str(ROOT/'test-phase1a-runtime.py')],capture_output=True,text=True,timeout=10)
        self.assertEqual(p.returncode,0);self.assertIn('DRY_RUN',p.stdout)
if __name__=='__main__':unittest.main()
