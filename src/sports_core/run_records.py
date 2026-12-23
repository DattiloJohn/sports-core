"""What produced a result: the version of the code, the inputs and the installed tools.

In plain words: when a model gets a score, these helpers write down exactly which code and data it
came from, so the score can be explained or repeated months later.
"""

from __future__ import annotations

import hashlib
import json
import platform
import subprocess
from collections.abc import Iterable
from importlib import metadata
from pathlib import Path
from typing import NamedTuple

import numpy as np
import pandas as pd


class CodeState(NamedTuple):
    """The git state of the checkout a run came from."""

    version: str
    dirty: bool


def _git(root: Path, *args: str) -> bytes:
    return subprocess.run(["git", *args], cwd=root, capture_output=True, check=True).stdout


def code_state(root: Path) -> CodeState:
    """The commit of ``root``, and whether it has uncommitted changes.

    A dirty tree is versioned as ``<commit>+<digest>``. The digest covers the diff against
    HEAD and the contents of untracked files, so two dirty runs with different edits never
    share a version. Without git the version is ``unknown`` and the run counts as dirty.
    """
    try:
        commit = _git(root, "rev-parse", "--short", "HEAD").decode().strip()
        if not _git(root, "status", "--porcelain").strip():
            return CodeState(commit, dirty=False)
        digest = hashlib.sha256(_git(root, "diff", "HEAD", "--binary"))
        untracked = _git(root, "ls-files", "--others", "--exclude-standard").decode().splitlines()
        for name in untracked:
            digest.update(name.encode())
            if (root / name).is_file():  # a link to a directory is listed as one entry
                digest.update((root / name).read_bytes())
    except (OSError, subprocess.CalledProcessError):
        return CodeState("unknown", dirty=True)
    return CodeState(f"{commit}+{digest.hexdigest()[:12]}", dirty=True)


def input_hash(features: pd.DataFrame, labels: pd.Series[int]) -> str:
    """SHA-256 of the training matrix: column names, then each row's features and label.

    Row order is part of the hash, since walk-forward training depends on it.
    """
    table = features.reset_index(drop=True).assign(__label__=np.asarray(labels))
    digest = hashlib.sha256(",".join(table.columns).encode())
    digest.update(pd.util.hash_pandas_object(table, index=False).to_numpy().tobytes())
    return digest.hexdigest()


def environment(packages: Iterable[str]) -> dict[str, str]:
    """The version of Python and of each of ``packages`` (``missing`` when not installed)."""
    versions = {"python": platform.python_version()}
    for package in packages:
        try:
            versions[package] = metadata.version(package)
        except metadata.PackageNotFoundError:
            versions[package] = "missing"
    return versions


def to_json(value: object) -> str:
    """Canonical JSON text (sorted keys), for the JSON columns of the ``meta`` tables."""
    return json.dumps(value, sort_keys=True, default=str)
