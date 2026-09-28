import importlib.util
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
import unittest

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


if __name__ == '__main__':
    unittest.main()
