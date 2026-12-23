"""The code version, the input fingerprint and the tool versions behind a result."""

from __future__ import annotations

import subprocess
import tempfile
import unittest
from pathlib import Path

import pandas as pd

from sports_core.run_records import CodeState, code_state, environment, input_hash, to_json


def _git(root: Path, *args: str) -> None:
    identity = ("-c", "user.name=test", "-c", "user.email=test@example.com")
    subprocess.run(["git", *identity, *args], cwd=root, check=True, capture_output=True)


class TestCodeState(unittest.TestCase):
    def test_every_different_edit_has_its_own_version(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            _git(root, "init")
            (root / "a.py").write_text("x = 1\n")
            _git(root, "add", ".")
            _git(root, "commit", "-m", "first")
            clean = code_state(root)
            self.assertFalse(clean.dirty)
            (root / "a.py").write_text("x = 2\n")
            edited = code_state(root)
            (root / "b.py").write_text("y = 1\n")
            added = code_state(root)
            self.assertTrue(edited.dirty and added.dirty)
            self.assertEqual(len({clean.version, edited.version, added.version}), 3)

    def test_a_folder_without_git_is_unknown(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            self.assertEqual(code_state(Path(folder)), CodeState("unknown", dirty=True))


class TestInputs(unittest.TestCase):
    def test_the_fingerprint_sees_values_labels_and_row_order(self) -> None:
        features, labels = pd.DataFrame({"x": [1.0, 2.0]}), pd.Series([0, 1])
        same = input_hash(features, labels)
        self.assertEqual(same, input_hash(features.copy(), labels.copy()))
        self.assertNotEqual(same, input_hash(features + 1e-9, labels))
        self.assertNotEqual(same, input_hash(features, 1 - labels))
        self.assertNotEqual(same, input_hash(features.iloc[::-1], labels.iloc[::-1]))

    def test_a_tool_that_is_not_installed_is_missing(self) -> None:
        versions = environment(["pandas", "no-such-package"])
        self.assertEqual(versions["pandas"], pd.__version__)
        self.assertEqual(versions["no-such-package"], "missing")

    def test_json_does_not_depend_on_key_order(self) -> None:
        self.assertEqual(to_json({"b": 1, "a": 2}), to_json({"a": 2, "b": 1}))


if __name__ == "__main__":
    unittest.main()
