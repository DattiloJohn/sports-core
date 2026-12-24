"""Tests for sports_core.run_models, with made-up projects in a temporary folder."""

from __future__ import annotations

import os
import signal
import subprocess
import sys
import time
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import NamedTuple

import pandas as pd
import pytest
from sklearn.linear_model import Ridge

from sports_core import run_models
from sports_core.model_lists import ModelSpec, classifier_models

PROJECT = """
from pathlib import Path
from types import SimpleNamespace
import pandas as pd
from sklearn.linear_model import Ridge
from sports_core.model_lists import ModelSpec
from sports_core.run_models import SearchJob

class Job(SearchJob):
    question = "made up"
    def __init__(self, works): self.works = works
    def models(self): return {"Ridge": ModelSpec(estimator=Ridge(), parameter_space={"alpha": [1.0]}, search_iterations=None)}
    def load(self):
        if not self.works: raise ValueError("no data today")
        return 1
    def path(self, data): return Path("saved.txt")
    def saved(self, data): return self.search(data, {}) if self.path(data).exists() else None
    def search(self, data, models): return SimpleNamespace(best_model_name="Ridge")
    def save(self, data, result): self.path(data).write_text("found")
    def scores(self, data, result): return pd.DataFrame({"model": ["Ridge"]})

SEARCHES = {"broken": Job(False), "good": Job(True)}
"""  # noqa: E501


class Found(NamedTuple):
    """A result: each model with the number of settings tried."""

    tries: dict[str, int | None]
    best_model_name: str = "Ridge"


class Job(run_models.SearchJob[str, Found]):
    """A search that only writes down what it was asked to do."""

    question = "made up"

    def __init__(self, folder: Path, already: bool = False) -> None:
        self.folder = folder
        self.already = already
        self.alphas: list[object] = [1.0, 2.0, 3.0]
        self.searched: list[dict[str, int | None]] = []
        self.kept = 0

    def models(self) -> dict[str, ModelSpec]:
        return {
            "Ridge": ModelSpec(
                estimator=Ridge(),
                parameter_space={"alpha": self.alphas},
                search_iterations=None,
            )
        }

    def load(self) -> str:
        return "games"

    def path(self, data: str) -> Path:
        return self.folder / "search.joblib"

    def saved(self, data: str) -> Found | None:
        return Found({"Ridge": None}) if self.already else None

    def search(self, data: str, models: Mapping[str, ModelSpec]) -> Found:
        self.searched.append({name: spec.search_iterations for name, spec in models.items()})
        return Found(self.searched[-1])

    def save(self, data: str, result: Found) -> None:
        self.kept += 1
        self.already = True
        self.path(data).write_text("search")

    def scores(self, data: str, result: Found) -> pd.DataFrame:
        return pd.DataFrame({"model": list(result.tries)})


def test_a_full_run_is_saved_with_the_list_it_tried(tmp_path: Path) -> None:
    job = Job(tmp_path)
    assert f"saved {tmp_path}" in run_models.run_job(job, check=False, again=False)
    assert job.searched == [{"Ridge": None}] and job.kept == 1
    shown = run_models.run_job(job, check=False, again=False)
    assert "already saved" in shown and "no record" not in shown
    assert "test games: Ridge" in shown
    assert job.kept == 1
    job.alphas = [5.0]  # a changed list is a new search
    assert "already saved" not in run_models.run_job(job, check=False, again=False)
    assert job.kept == 2


@pytest.mark.parametrize("already", [False, True])
def test_a_check_run_is_short_and_never_saved(tmp_path: Path, already: bool) -> None:
    job = Job(tmp_path, already)
    assert "nothing saved" in run_models.run_job(job, check=True, again=False)
    assert job.searched == [{"Ridge": 2}] and job.kept == 0
    assert list(tmp_path.iterdir()) == []


def test_a_saved_search_is_shown_unless_asked_again(tmp_path: Path) -> None:
    job = Job(tmp_path, already=True)  # saved before lists were noted
    shown = run_models.run_job(job, check=False, again=False)
    assert "already saved" in shown and "no record of which models" in shown
    assert job.searched == []
    run_models.run_job(job, check=False, again=True)
    assert job.searched == [{"Ridge": None}] and job.kept == 1


def test_description_counts_the_fits(tmp_path: Path) -> None:
    assert "1 kinds of model, 15 fits" in run_models.describe("win", Job(tmp_path))


def test_which_searches_were_asked_for() -> None:
    assert run_models.requested(["all"]) == {name: [] for name in run_models.PROJECTS}
    assert run_models.requested(["NBA:win", "NBA:points", "NBA:win", "NFL"]) == {
        "NBA": ["win", "points"],
        "NFL": [],
    }
    assert run_models.requested(["NBA:win", "NBA"]) == {"NBA": []}
    with pytest.raises(SystemExit, match="unknown project"):
        run_models.requested(["NHL"])


def test_a_note_older_than_the_search_does_not_count(tmp_path: Path) -> None:
    job = Job(tmp_path)
    run_models.run_job(job, check=False, again=False)
    saved, note = job.path(""), run_models.list_note(job.path(""))
    assert run_models.recorded_list(saved) == run_models.list_tried(job.models())
    os.utime(note, (1, 1))  # the project's own command has saved a newer search since
    assert run_models.recorded_list(saved) is None
    assert "no record of which models" in run_models.run_job(job, check=False, again=False)
    assert job.kept == 1


def test_a_change_to_any_fixed_setting_is_noticed() -> None:
    seen = {run_models.list_tried(classifier_models(1))}
    for setting in ({"random_state": 2}, {"objective": "binary:hinge"}, {"reg_lambda": 9.0}):
        models = classifier_models(1)
        models["XGBoost"].estimator.set_params(**setting)  # type: ignore[attr-defined]  # untyped
        seen.add(run_models.list_tried(models))
    assert len(seen) == 4
    assert run_models.list_tried(classifier_models(1)) in seen


@pytest.fixture
def projects(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """One made-up project, called NFL, whose first search fails."""
    folder = tmp_path / "NFL" / "src" / "modeling"
    folder.mkdir(parents=True)
    (folder / "searches.py").write_text(PROJECT)
    monkeypatch.setenv(run_models.PROJECTS_FOLDER_VARIABLE, str(tmp_path))
    monkeypatch.setenv("PYTHONPATH", str(Path(run_models.__file__).parents[1]))
    monkeypatch.setattr(run_models, "PROJECTS", ("NFL",))
    return tmp_path


def test_a_failed_search_does_not_stop_the_next(
    projects: Path, capfd: pytest.CaptureFixture[str]
) -> None:
    assert run_models.main(["all"]) == 1
    shown = capfd.readouterr()
    assert "no data today" in shown.err and "not everything worked: NFL" in shown.err
    assert "saved saved.txt" in shown.out
    assert (projects / "NFL" / "saved.txt").read_text() == "found"


def test_a_check_reaches_the_project(projects: Path, capfd: pytest.CaptureFixture[str]) -> None:
    assert run_models.main(["NFL:good", "--check"]) == 0
    assert "check run, nothing saved" in capfd.readouterr().out
    assert not (projects / "NFL" / "saved.txt").exists()


def test_again_reaches_the_project(projects: Path, capfd: pytest.CaptureFixture[str]) -> None:
    for flags, shown in (([], "saved saved.txt"), ([], "already saved"), (["--again"], "saved s")):
        assert run_models.main(["NFL:good", *flags]) == 0
        assert f"\n{shown}" in capfd.readouterr().out


def test_a_missing_project_does_not_stop_the_others(
    projects: Path, monkeypatch: pytest.MonkeyPatch, capfd: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setattr(run_models, "PROJECTS", ("NBA", "NFL"))
    assert run_models.main(["NBA", "NFL:good"]) == 1
    shown = capfd.readouterr()
    assert "there is no folder" in shown.err and "not everything worked: NBA" in shown.err
    assert (projects / "NFL" / "saved.txt").exists()


@pytest.mark.parametrize("how", [signal.SIGTERM, signal.SIGHUP, signal.SIGINT])
def test_stopping_the_command_stops_the_search(projects: Path, how: signal.Signals) -> None:
    # the made-up search starts a helper of its own, as the real ones do, then waits
    waiting = """
import os, subprocess, sys, time
from pathlib import Path
helper = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
Path("running.tmp").write_text(f"{os.getpid()} {helper.pid}")
os.rename("running.tmp", "running")
time.sleep(60)
"""
    (projects / "NFL" / "src" / "modeling" / "searches.py").write_text(waiting)
    command = subprocess.Popen(
        [sys.executable, "-m", "sports_core.run_models", "NFL"],
        # tests started in the background ignore Ctrl-C, and would pass that on
        preexec_fn=lambda: signal.signal(signal.SIGINT, signal.default_int_handler),
    )
    running = projects / "NFL" / "running"
    wait_until(running.exists)
    started = [int(number) for number in running.read_text().split()]
    command.send_signal(how)
    try:
        assert command.wait(timeout=20) != 0
    finally:
        command.terminate()
    wait_until(lambda: not any(is_running(number) for number in started))


def wait_until(done: Callable[[], bool]) -> None:
    """Wait up to 20 seconds."""
    end = time.monotonic() + 20
    while not done():
        assert time.monotonic() < end, "waited too long"
        time.sleep(0.05)


def is_running(number: int) -> bool:
    """Whether a process with this number exists."""
    try:
        os.kill(number, 0)
    except ProcessLookupError:
        return False
    return True


def test_listing_and_a_wrong_name(projects: Path, capfd: pytest.CaptureFixture[str]) -> None:
    assert run_models.main(["--list"]) == 0
    assert "good" in capfd.readouterr().out
    assert run_models.main(["NFL:nothing"]) == 1
    assert "no search called nothing; there is broken, good" in capfd.readouterr().err
    with pytest.raises(SystemExit):
        run_models.main([])


def test_light_modules_do_not_load_the_boosters() -> None:
    code = (
        "import sys, sports_core, sports_core.settings, sports_core.calibration, "
        "sports_core.run_records, sports_core.downloads, sports_core.database; "
        "print(sorted({'xgboost', 'lightgbm', 'catboost'} & set(sys.modules)))"
    )
    folder = str(Path(run_models.__file__).parents[1])
    done = subprocess.run(
        [sys.executable, "-c", code], capture_output=True, text=True, check=True,
        env={"PYTHONPATH": folder},
    )  # fmt: skip
    assert done.stdout.strip() == "[]"
