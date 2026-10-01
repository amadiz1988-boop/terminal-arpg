import importlib.util, unittest, tempfile, os, json, sys
sys.dont_write_bytecode=True
from pathlib import Path
from unittest.mock import patch, MagicMock
spec=importlib.util.spec_from_file_location("audit",Path(__file__).with_name("capacity-audit.py"))
audit=importlib.util.module_from_spec(spec);spec.loader.exec_module(audit)
class CapacityTests(unittest.TestCase):
    def fixture(self):
        base=audit.ROOT/".local"/"observability";base.mkdir(parents=True,exist_ok=True)
        return Path(tempfile.mkdtemp(prefix="g8l31-capacity-test-",dir=base))
    def test_exact_totals_no_content_read(self):
        p=self.fixture();(p/"sub").mkdir();(p/"a").write_bytes(b"a"*17);(p/"sub"/"b").write_bytes(b"b"*31)
        with patch("builtins.open",side_effect=AssertionError("content read")):r=audit.scan(str(p))
        self.assertEqual(r["logical_bytes"],48);self.assertEqual(r["file_count"],2)
        self.assertEqual(sum(x["SIZE"] for x in r["categories"]),48)
        self.assertFalse(r["mutation"])
        self.assertEqual([x["PATH"] for x in r["root_directories"]],[str(p/"sub")])
        self.assertNotIn("MIN_MTIME",r["root_directories"][0])
    def test_bounded_limit_never_claims_complete(self):
        p=self.fixture();(p/"a").write_bytes(b"a")
        r=audit.scan(str(p),max_entries=1)
        self.assertEqual(r["traversal"],"BOUNDED_PARTIAL")
    def test_keep_critical_ownership(self):
        for kind in ["GIT_OBJECTS","KRM_DEPLOYMENT_EVIDENCE","CRASH_EVIDENCE","MARIADB","PRIVATE_ASSETS","PRODUCTION_OTHER","CODEX_OR_LEGACY_WORKTREES"]:
            self.assertTrue(audit.policy(kind)["MUST_KEEP"])
            self.assertEqual(audit.policy(kind)["CAN_DELETE"],"NO_AUTHORIZATION")
    def test_classification_priority(self):
        self.assertEqual(audit.category("C:/repo/.git/objects/aa/object"),"GIT_OBJECTS")
        self.assertEqual(audit.category("C:/ghost-island-production/ro-stack/krm-transactions/a/log.json"),"KRM_DEPLOYMENT_EVIDENCE")
        self.assertEqual(audit.category("C:/Program Files/MariaDB 12.3/data/ragnarok/a.ibd"),"MARIADB")
    def test_permission_denied_is_explicit(self):
        p=self.fixture()
        with patch.object(audit.os,"scandir",side_effect=PermissionError()):
            r=audit.scan(str(p))
        self.assertEqual(r["errors"][0]["error"],"PermissionError");self.assertEqual(r["logical_bytes"],0)
    def test_reparse_directory_is_not_traversed(self):
        p=self.fixture();entry=MagicMock();entry.path=str(p/"junction")
        entry.is_symlink.return_value=False
        entry.stat.return_value.st_file_attributes=0x400
        listing=MagicMock();listing.__enter__.return_value=iter([entry])
        with patch.object(audit.os,"scandir",return_value=listing) as scandir:
            r=audit.scan(str(p))
        self.assertEqual(scandir.call_count,1)
        self.assertEqual(r["skipped_reparse_paths"],[entry.path])
        self.assertEqual(r["file_count"],0)
        entry.stat.assert_called_once_with(follow_symlinks=False)
    def test_hardlink_avoids_unique_byte_double_count(self):
        p=self.fixture();(p/"a").write_bytes(b"1234567");os.link(p/"a",p/"b")
        r=audit.scan(str(p));self.assertEqual(r["logical_bytes"],14)
        if r["hardlink_identity_unavailable_count"]:
            self.assertEqual(r["physical_allocation"],"NOT_MEASURED")
        else:self.assertEqual(r["logical_after_known_duplicate_links"],7)
if __name__=="__main__":unittest.main()
