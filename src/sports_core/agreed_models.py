"""Notices when the models a project searches, or their settings, were changed by accident.

In plain words: each project keeps a list of its agreed models in ``agreed_models.json``, beside
its ``searches.py``. A test compares the code with that list and names every difference. If you
meant the change, one command accepts it; nothing has to be copied by hand::

    python -m sports_core.run_models NBA --accept

``searches.py`` says what is compared: every model of its ``SEARCHES`` with every setting, and the
project's ``CHOICES`` (such as the random seed).
"""

from __future__ import annotations

import json
import shlex
import sys
from pathlib import Path
from types import ModuleType

from sports_core.model_lists import ModelSpec

type Record = dict[str, str | Record]
"""Names and values, in groups: search, then model, then setting."""


class ModelsChangedError(AssertionError):
    """The models in the code are not the agreed ones."""


def record_path(searches: ModuleType) -> Path:
    """Where a project keeps its agreed models."""
    return Path(str(searches.__file__)).with_name("agreed_models.json")


def _shown(value: object) -> str:
    """A setting as text. A model inside a model is only named: its settings are listed too."""
    if hasattr(value, "get_params"):
        return type(value).__name__
    if isinstance(value, list | tuple):
        inside = ", ".join(_shown(item) for item in value)
        return f"[{inside}]" if isinstance(value, list) else f"({inside})"
    return repr(value)


def _model_record(spec: ModelSpec) -> Record:
    """One model: its kind, its fixed settings, the values to try, and how many tries it gets."""
    fixed: dict[str, object] = spec.estimator.get_params()  # type: ignore[attr-defined]  # untyped
    grids = spec.parameter_space
    grids = grids if isinstance(grids, list) else [grids]
    return {
        "kind": type(spec.estimator).__name__,
        "tries": str(spec.search_iterations or "every combination"),
        **{name: _shown(value) for name, value in sorted(fixed.items()) if value is not None},
        **{
            f"{name} to try" + (f" (group {number})" if len(grids) > 1 else ""): repr(values)
            for number, grid in enumerate(grids, start=1)
            for name, values in grid.items()
        },
    }


def current_models(searches: ModuleType) -> Record:
    """The models and settings in the code now."""
    return {
        "every search": {name: repr(value) for name, value in searches.CHOICES.items()},
        **{
            search: {name: _model_record(spec) for name, spec in job.models().items()}
            for search, job in searches.SEARCHES.items()
        },
    }


def agreed_models(searches: ModuleType) -> Record:
    """The models last accepted; empty when there is no readable list yet."""
    try:
        agreed: Record = json.loads(record_path(searches).read_text())
    except (FileNotFoundError, ValueError):  # ValueError: a file left broken by a merge
        return {}
    return agreed


def differences(agreed: Record, now: Record, where: str = "") -> list[str]:
    """One line for each thing added, removed, changed or moved."""
    lines: list[str] = []
    for name in {**agreed, **now}:
        before, after = agreed.get(name), now.get(name)
        if isinstance(before, dict) and isinstance(after, dict):
            lines += differences(before, after, f"{where}{name}, ")
        elif isinstance(before or after, dict):
            lines.append(f"{where}{name}: {'removed' if after is None else 'added'}")
        elif before != after:
            lines.append(f"{where}{name}: was {before or 'not set'}, now {after or 'not set'}")
    if not lines and list(agreed) != list(now):
        lines.append(f"{where}in a new order: {', '.join(now)}")
    return lines


def require_agreed_models(searches: ModuleType) -> None:
    """Check that the models in the code are the agreed ones (for a project's tests).

    Raises:
        ModelsChangedError: If they are not. It names each change and the command to accept them.
    """
    __tracebackhide__ = True  # pytest then shows the message only
    changes = differences(agreed_models(searches), current_models(searches))
    if changes:
        project = Path(str(searches.__file__)).parents[2]
        command = f"{shlex.quote(sys.executable)} -m sports_core.run_models --here --accept"
        raise ModelsChangedError(
            "the models or their settings changed:\n  "
            + "\n  ".join(changes)
            + "\nIf you did not mean this, undo it. If you did, accept it with:\n  "
            + f"cd {shlex.quote(str(project))} && {command}"
        )


def accept_models(searches: ModuleType) -> str:
    """Make the models in the code the agreed ones; say what changed."""
    now = current_models(searches)
    changes = differences(agreed_models(searches), now)
    if not changes:
        return "nothing to accept: the models and settings are the agreed ones"
    record_path(searches).write_text(json.dumps(now, indent=1, ensure_ascii=False) + "\n")
    return "accepted:\n  " + "\n  ".join(changes)
