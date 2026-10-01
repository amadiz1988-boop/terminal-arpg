import copy
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("final", Path(__file__).with_name("project-slimming-final.py"))
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)


class ClosureTests(unittest.TestCase):
    def test_accepted_scope(self):
        rows = m.selected_files(m.read(m.ROOT / "docs/project-control/project-slimming-targeted-summary.json"))
        self.assertEqual(len(rows), 17)

    def test_eighteenth_rejected(self):
        data = m.read(m.ROOT / "docs/project-control/project-slimming-targeted-summary.json")
        data["shortlist"].append(dict(data["shortlist"][0], path="components/ui/extra.tsx"))
        with self.assertRaises(ValueError): m.selected_files(data)

    def test_optional_peer_does_not_prove_use(self):
        self.assertEqual(m.classify_dependency("optional_peer", True), "UNKNOWN")

    def test_each_dependency_role_requires_evidence(self):
        for role, result in m.ROLES.items():
            self.assertEqual(m.classify_dependency(role, True), result)
            self.assertEqual(m.classify_dependency(role, False), "UNKNOWN")

    def test_partial_negative_never_high(self):
        for missing in m.NEGATIVE:
            negative = dict.fromkeys(m.NEGATIVE, True)
            negative.pop(missing)
            self.assertEqual(m.classify_file(False, False, negative), "UNKNOWN")
            self.assertEqual(m.classify_dependency(None, False, negative), "UNKNOWN")

    def test_compile_include_alone_insufficient(self):
        self.assertEqual(m.classify_file(False, False, {"compile_included": True}), "UNKNOWN")

    def test_keep_overrides_negative_claim(self):
        negative = dict.fromkeys(m.NEGATIVE, True)
        self.assertEqual(m.classify_file(False, True, negative), "KEEP_GENERATOR_CONTRACT")
        self.assertEqual(m.classify_file(True, True, negative), "PROTECTED")
        self.assertEqual(m.classify_file(None, False, negative), "PROTECTED")

    def test_exact_generator_paths(self):
        cfg = m.read(m.ROOT / "components.json"); ts = m.read(m.ROOT / "tsconfig.json")
        entry = {"name": "sidebar", "type": "registry:ui", "files": [{"type": "registry:ui", "path": "registry/base-nova/ui/sidebar.tsx", "target": None}]}
        self.assertTrue(m.generator_matches("components/ui/sidebar.tsx", entry, cfg, ts))
        for field, value in (("path", "registry/base-nova/ui/other.tsx"), ("target", "elsewhere.tsx"), ("type", "registry:lib")):
            bad = copy.deepcopy(entry); bad["files"][0][field] = value
            self.assertFalse(m.generator_matches("components/ui/sidebar.tsx", bad, cfg, ts))
        self.assertFalse(m.generator_matches("../sidebar.tsx", entry, cfg, ts))

    def proposals(self, count):
        return [{"id": str(i), "class": "HIGH_UNUSED_CANDIDATE", "protected": False,
                 "negative": dict.fromkeys(m.NEGATIVE, True)} for i in range(count)]

    def test_file_batch_limit(self):
        self.assertTrue(m.simulation_guard("file", self.proposals(5), set(map(str, range(6)))))
        self.assertFalse(m.simulation_guard("file", self.proposals(6), set(map(str, range(6)))))

    def test_dependency_batch_limit(self):
        self.assertTrue(m.simulation_guard("dependency", self.proposals(1), {"0"}))
        self.assertFalse(m.simulation_guard("dependency", self.proposals(2), {"0", "1"}))

    def test_simulation_rejects_unknown_protected_and_out_of_scope(self):
        for field, value in (("class", "UNKNOWN"), ("class", "KEEP_GENERATOR_CONTRACT"), ("protected", True), ("id", "outside"), ("negative", {})):
            row = self.proposals(1)[0]; row[field] = value
            self.assertFalse(m.simulation_guard("file", [row], {"0"}))
        self.assertFalse(m.simulation_guard("file", [], {"0"}))
        self.assertFalse(m.simulation_guard("file", self.proposals(1) * 2, {"0"}))

    def test_portable_summary(self):
        counts = m.validate(m.read(m.ROOT / "docs/project-control/project-slimming-final-summary.json"))
        self.assertEqual(counts["files_keep"], 17)
        self.assertEqual(counts["dependencies_keep"], 5)

    def test_false_completion_and_scope_drift_rejected(self):
        summary = m.read(m.ROOT / "docs/project-control/project-slimming-final-summary.json")
        for field, value in (("simulation_batches", 1), ("safe_review_bytes", 1), ("source", "wrong"), ("done", "YES")):
            bad = copy.deepcopy(summary); bad[field] = value
            with self.assertRaises(ValueError): m.validate(bad)


if __name__ == "__main__":
    unittest.main()
