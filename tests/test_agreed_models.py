"""Tests for sports_core.agreed_models, with a made-up project."""

from __future__ import annotations

import json
from collections.abc import Callable
from pathlib import Path
from types import ModuleType, SimpleNamespace

import pytest
from sklearn.ensemble import AdaBoostClassifier
from sklearn.linear_model import LogisticRegression, Ridge
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.tree import DecisionTreeClassifier

from sports_core import agreed_models, model_lists
from sports_core.agreed_models import (
    ModelsChangedError,
    accept_models,
    current_models,
    differences,
    require_agreed_models,
)
from sports_core.model_lists import ModelSpec
from sports_core.run_models import list_tried

Models = dict[str, ModelSpec]


def made_up_models() -> Models:
    pipeline = Pipeline([("scaler", StandardScaler()), ("lr", LogisticRegression(C=2.0))])
    boost = AdaBoostClassifier(estimator=DecisionTreeClassifier(max_depth=1), random_state=5)
    return {
        "Ridge": ModelSpec(
            estimator=Ridge(alpha=1.0), parameter_space={"alpha": [1.0, 2.0]}, search_iterations=9
        ),
        "Logistic": ModelSpec(
            estimator=pipeline,
            parameter_space=[{"lr__C": [0.1]}, {"lr__C": [1.0], "lr__tol": [0.01]}],
            search_iterations=None,
        ),
        "Boost": ModelSpec(
            estimator=boost, parameter_space={"n_estimators": [50]}, search_iterations=None
        ),
    }


@pytest.fixture
def searches(tmp_path: Path) -> ModuleType:
    """A project's searches.py whose models are already agreed."""
    folder = tmp_path / "My NBA" / "src" / "modeling"
    folder.mkdir(parents=True)
    module = ModuleType("searches")
    module.__file__ = str(folder / "searches.py")
    use(module, made_up_models())
    vars(module)["CHOICES"] = {"seed": 7}
    accept_models(module)
    return module


def use(searches: ModuleType, models: Models) -> None:
    vars(searches)["SEARCHES"] = {"win": SimpleNamespace(models=lambda: models)}


def change(models: Models, name: str, **new: object) -> Models:
    return {**models, name: models[name].model_copy(update=new)}


CHANGES: dict[str, tuple[Callable[[Models], Models], str]] = {
    "a value to try": (
        lambda m: change(m, "Ridge", parameter_space={"alpha": [1.0, 2.0, 3.0]}),
        "win, Ridge, alpha to try: was [1.0, 2.0], now [1.0, 2.0, 3.0]",
    ),
    "a value in the second group": (
        lambda m: change(
            m, "Logistic", parameter_space=[{"lr__C": [0.1]}, {"lr__C": [5.0], "lr__tol": [0.01]}]
        ),
        "win, Logistic, lr__C to try (group 2): was [1.0], now [5.0]",
    ),
    "how many tries": (
        lambda m: change(m, "Ridge", search_iterations=None),
        "win, Ridge, tries: was 9, now every combination",
    ),
    "a fixed setting": (
        lambda m: change(m, "Ridge", estimator=Ridge(alpha=1.0, positive=True)),
        "win, Ridge, positive: was False, now True",
    ),
    "a setting that was not set": (
        lambda m: change(m, "Ridge", estimator=Ridge(alpha=1.0, random_state=3)),
        "win, Ridge, random_state: was not set, now 3",
    ),
    "a setting of a model inside a model": (
        lambda m: change(
            m,
            "Boost",
            estimator=AdaBoostClassifier(DecisionTreeClassifier(max_depth=2), random_state=5),
        ),
        "win, Boost, estimator__max_depth: was 1, now 2",
    ),
    "a model removed": (
        lambda m: {name: spec for name, spec in m.items() if name != "Boost"},
        "win, Boost: removed",
    ),
    "a model added": (lambda m: {**m, "Ridge 2": m["Ridge"]}, "win, Ridge 2: added"),
    "the order": (
        lambda m: dict(reversed(m.items())),
        "win, in a new order: Boost, Logistic, Ridge",
    ),
}


@pytest.mark.parametrize("name", CHANGES)
def test_each_change_is_named_and_can_be_accepted(searches: ModuleType, name: str) -> None:
    require_agreed_models(searches)
    edit, expected = CHANGES[name]
    models = made_up_models()
    use(searches, edit(models))
    assert list_tried(edit(models)) != list_tried(models)  # the command would search again
    with pytest.raises(ModelsChangedError) as changed:
        require_agreed_models(searches)
    assert f"changed:\n  {expected}\nIf you" in str(changed.value)  # this and nothing else
    assert accept_models(searches) == f"accepted:\n  {expected}"
    require_agreed_models(searches)
    assert accept_models(searches).startswith("nothing to accept")


def test_the_seed_is_checked(searches: ModuleType) -> None:
    vars(searches)["CHOICES"] = {"seed": 8}
    with pytest.raises(ModelsChangedError, match="every search, seed: was 7, now 8"):
        require_agreed_models(searches)


def test_the_message_has_a_command_that_can_be_pasted(searches: ModuleType) -> None:
    use(searches, {})
    with pytest.raises(ModelsChangedError) as changed:
        require_agreed_models(searches)
    command = str(changed.value).splitlines()[-1]
    assert "/My NBA' && " in command and command.endswith("run_models --here --accept")


@pytest.mark.parametrize("broken", [None, "", "<<<<<<< HEAD"])
def test_a_missing_or_broken_list_fails_until_accepted(
    searches: ModuleType, broken: str | None
) -> None:
    path = agreed_models.record_path(searches)
    path.unlink()
    if broken is not None:
        path.write_text(broken)
    with pytest.raises(ModelsChangedError, match="win: added"):
        require_agreed_models(searches)
    assert "win: added" in accept_models(searches)
    require_agreed_models(searches)


@pytest.mark.parametrize("kind", ["classifier", "count", "total", "margin"])
def test_every_setting_of_the_shared_lists_can_be_kept(searches: ModuleType, kind: str) -> None:
    build: Callable[[int], Models] = getattr(model_lists, f"{kind}_models")
    use(searches, build(1))
    first = current_models(searches)
    assert json.loads(json.dumps(first)) == first and " at 0x" not in json.dumps(first)
    use(searches, build(1))
    assert differences(first, current_models(searches)) == []
    use(searches, build(2))
    changed = differences(first, current_models(searches))
    assert changed and all("random" in line and "was 1, now 2" in line for line in changed)
