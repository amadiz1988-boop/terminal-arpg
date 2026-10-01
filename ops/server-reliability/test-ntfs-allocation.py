import importlib.util,unittest,tempfile,os,sys
from pathlib import Path
sys.dont_write_bytecode=True
spec=importlib.util.spec_from_file_location("ntfs",Path(__file__).with_name("ntfs-allocation.py"))
ntfs=importlib.util.module_from_spec(spec);spec.loader.exec_module(ntfs)
class AllocationTests(unittest.TestCase):
    def fixture(self):
        base=Path(__file__).resolve().parents[2]/".local"/"observability";base.mkdir(exist_ok=True,parents=True)
        return Path(tempfile.mkdtemp(prefix="g8l31-allocation-test-",dir=base))
    def test_actual_windows_allocation(self):
        p=self.fixture();(p/"small").write_bytes(b"x"*8193)
        r=ntfs.scan_allocated(p)
        self.assertEqual(r["logical_bytes"],8193)
        self.assertGreaterEqual(r["allocated_unique_bytes"],8193)
        self.assertEqual(r["compressed_size_api_unique_bytes"],8193)
        self.assertEqual(r["external_hardlink_file_ids"],[])
    def test_external_hardlink_not_reclaimable(self):
        p=self.fixture();(p/"inside").mkdir();(p/"inside"/"a").write_bytes(b"x"*8193)
        os.link(p/"inside"/"a",p/"outside")
        r=ntfs.scan_allocated(p/"inside")
        self.assertEqual(len(r["external_hardlink_file_ids"]),1)
        self.assertEqual(r["eligible_all_links_removed_allocation_ceiling_bytes"],0)
    def test_internal_hardlink_counted_once(self):
        p=self.fixture();(p/"a").write_bytes(b"x"*8193);os.link(p/"a",p/"b")
        r=ntfs.scan_allocated(p)
        self.assertEqual(r["file_count"],2)
        self.assertEqual(r["allocated_path_sum_bytes"],2*r["allocated_unique_bytes"])
        self.assertEqual(r["eligible_all_links_removed_allocation_ceiling_bytes"],r["allocated_unique_bytes"])
    def test_limit_is_partial(self):
        p=self.fixture();(p/"a").write_bytes(b"x");(p/"b").write_bytes(b"x")
        self.assertEqual(ntfs.scan_allocated(p,max_files=1)["traversal"],"BOUNDED_PARTIAL")
    def test_pending_or_unstable_not_eligible(self):
        p=self.fixture();(p/"a").write_bytes(b"x"*8193);r=ntfs.file_metadata(str(p/"a"))
        self.assertEqual(ntfs.summarize([{**r,"delete_pending":True}])["eligible_all_links_removed_allocation_ceiling_bytes"],0)
        changed={**r,"allocated_bytes":r["allocated_bytes"]+4096}
        self.assertEqual(ntfs.summarize([r,changed])["eligible_all_links_removed_allocation_ceiling_bytes"],0)
    def test_permission_error_not_empty_success(self):
        p=self.fixture();(p/"a").write_bytes(b"x")
        def denied(path):raise PermissionError("fixture")
        r=ntfs.scan_allocated(p,metadata=denied)
        self.assertEqual(len(r["errors"]),1)
        self.assertEqual(r["eligible_all_links_removed_allocation_ceiling_bytes"],0)
if __name__=="__main__":unittest.main()
