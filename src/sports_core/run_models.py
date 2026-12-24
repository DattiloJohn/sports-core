"""One command that runs the model searches of every project.

In plain words: pick a project, or ``all``, and this tries every model with every setting on its
list, saves the best one and prints how each did::

    python -m sports_core.run_models --list                 # what can be run, and how big it is
    python -m sports_core.run_models all                    # everything, one after another
    python -m sports_core.run_models NBA                    # one project
    python -m sports_core.run_models BaseballModel:totals   # one search
    python -m sports_core.run_models all --check            # a short test run that saves nothing
    python -m sports_core.run_models NBA --accept           # agree to a changed list of models

A search already saved for exactly the same data and list of models is shown, not run again;
``--again`` runs it anyway. If one search fails, the others still run. A full list takes hours, and
all of them together more than a day, so look at the ``--list`` first.

``--accept`` runs nothing: see :mod:`sports_core.agreed_models`.

Each project lists its searches as ``SEARCHES`` in ``src/modeling/searches.py`` (a name for each
:class:`SearchJob`). Every project calls its code ``src``, so each runs in a process of its own,
started from the project's folder.
"""

from __future__ import annotations

import argparse
import contextlib
import hashlib
import importlib
import logging
import os
import signal
import subprocess
import sys
import time
from abc import ABC, abstractmethod
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any, ClassVar, Final, Protocol

import pandas as pd

from sports_core.agreed_models import accept_models
from sports_core.model_lists import ModelSpec, quick_models, specs_fingerprint
from sports_core.model_search import search_fit_count

PROJECTS: Final[tuple[str, ...]] = ("BaseballModel", "NBA", "NFL")
PROJECTS_FOLDER_VARIABLE: Final[str] = "SPORTS_PROJECTS_FOLDER"
"""Where the project folders are, when that is not the home folder."""
SEARCHES_MODULE: Final[str] = "src.modeling.searches"
UNFINISHED: Final[str] = "unfinished "
"""Starts the note beside a search whose save has not finished."""

logger = logging.getLogger(__name__)


class SearchResult(Protocol):
    """What every search's result has."""

    @property
    def best_model_name(self) -> str:
        """The winner, chosen without looking at the test games."""


class SearchJob[Data, Result: SearchResult](ABC):
    """One search a project can run: where its data comes from and where its result goes."""

    question: ClassVar[str]
    """What the models answer, in a few plain words."""

    @abstractmethod
    def models(self) -> dict[str, ModelSpec]:
        """The full list of models and settings."""

    @abstractmethod
    def load(self) -> Data:
        """The games to learn from and the games kept aside for testing."""

    @abstractmethod
    def path(self, data: Data) -> Path:
        """Where a search of this data is, or would be, saved."""

    @abstractmethod
    def saved(self, data: Data) -> Result | None:
        """The search already saved for exactly this data, if there is one."""

    @abstractmethod
    def search(self, data: Data, models: Mapping[str, ModelSpec]) -> Result:
        """Try every model in ``models``."""

    @abstractmethod
    def save(self, data: Data, result: Result) -> None:
        """Save a full search at :meth:`path` (never called for a check run)."""

    @abstractmethod
    def scores(self, data: Data, result: Result) -> pd.DataFrame:
        """One row per model, best first."""

    def report(self, data: Data, result: Result) -> str:
        """The winner and the table of scores."""
        winner = f"winner, picked without looking at the test games: {result.best_model_name}"
        return f"{winner}\n{self.scores(data, result).to_string()}"


def list_note(path: Path) -> Path:
    """The small file beside a saved search that says which list of models it tried."""
    return path.with_name(f"{path.name}.models")


def list_tried(models: Mapping[str, ModelSpec]) -> str:
    """Identifies a list of models by every setting of every model, fixed ones included."""
    fixed = {
        name: sorted(spec.estimator.get_params().items())  # type: ignore[attr-defined]  # untyped
        for name, spec in models.items()
    }
    return specs_fingerprint(models, salt=repr(fixed))


def checksum(path: Path) -> str | None:
    """Identifies exactly what a file holds; None when there is no file."""
    if not path.exists():
        return None
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def recorded_list(path: Path) -> str | None:
    """Which list the search saved at ``path`` tried; None when that was not written down.

    A note older than its search does not count: something else saved a newer search there. A note
    about a save that stopped (see :func:`keep`) starts with ``UNFINISHED`` and names its file's
    checksum, so it counts for that file only.
    """
    note = list_note(path)
    if not (path.exists() and note.exists()):
        return None
    text = note.read_text()
    if text.startswith(UNFINISHED):
        text, _, written = text.rpartition(" ")
        return text if written == checksum(path) else None
    return text if path.stat().st_mtime <= note.stat().st_mtime else None


def keep[Data, Result: SearchResult](
    job: SearchJob[Data, Result], data: Data, result: Result, tried: str
) -> None:
    """Save a search and note the list it tried.

    A project may save its search first and its winner after that, in the warehouse, which fails
    when a notebook has the warehouse open. The note then says so, and the next run finishes the
    save instead of searching again.
    """
    path = job.path(data)
    before = checksum(path)
    try:
        job.save(data, result)
    except BaseException:  # stopping the command (Ctrl-C) counts too
        with contextlib.suppress(Exception):  # whatever stopped the save must still stop the run
            if checksum(path) != before and job.saved(data) is not None:
                list_note(path).write_text(f"{UNFINISHED}{tried} {checksum(path)}")
            if recorded_list(path) == UNFINISHED + tried:
                logger.warning(
                    "A finished search is saved, but not its winner. "
                    "Run the same command again, without --again, to finish."
                )
        raise
    list_note(path).write_text(tried)


def run_job[Data, Result: SearchResult](
    job: SearchJob[Data, Result], *, check: bool, again: bool
) -> str:
    """Run one search and return the text to show.

    A check run uses two random settings per model and is never saved: a saved search is found by
    its data alone, so a partial one would later pass for the full one.
    """
    data, models = job.load(), job.models()
    if check:
        result = job.search(data, quick_models(models))
        return f"check run, nothing saved\n{job.report(data, result)}"
    path, tried = job.path(data), list_tried(models)
    found = None if again else job.saved(data)
    recorded = recorded_list(path) if found is not None else None
    if found is not None and recorded == UNFINISHED + tried:
        keep(job, data, found, tried)
        return f"finished saving {path}, searched earlier\n{job.report(data, found)}"
    if found is not None and recorded in (None, tried):
        note = f"already saved as {path} (--again runs it once more)"
        if recorded is None:
            note += "\nit has no record of which models and settings were tried; --again makes sure"
        return f"{note}\n{job.report(data, found)}"
    result = job.search(data, models)
    keep(job, data, result, tried)
    return f"saved {path}\n{job.report(data, result)}"


def describe(name: str, job: SearchJob[Any, Any]) -> str:
    """One line on a search: its name, its question, and how many models it trains."""
    specs = job.models()
    fits = sum(search_fit_count(spec) for spec in specs.values())
    return f"  {name:16s} {job.question:44s} {len(specs):2d} kinds of model, {fits:,} fits"


def run_here(names: Sequence[str], *, listing: bool, check: bool, again: bool) -> int:
    """Run (or list) the searches of the project in the current folder; count the failures.

    Raises:
        SystemExit: If a name is not one of the project's searches.
    """
    jobs: dict[str, SearchJob[Any, Any]] = importlib.import_module(SEARCHES_MODULE).SEARCHES
    unknown = sorted(set(names) - set(jobs))
    if unknown:
        raise SystemExit(f"no search called {', '.join(unknown)}; there is {', '.join(jobs)}")
    failures = 0
    for name in names or list(jobs):
        if listing:
            print(describe(name, jobs[name]), flush=True)
            continue
        print(f"\n=== {Path.cwd().name} {name}: {jobs[name].question}", flush=True)
        started = time.time()
        try:
            print(run_job(jobs[name], check=check, again=again), flush=True)
        except Exception:  # one failed search must not lose the ones after it
            logger.exception("%s failed", name)
            failures += 1
        print(f"=== {name}: {(time.time() - started) / 60:.1f} minutes", flush=True)
    return failures


def accept_here(names: Sequence[str]) -> None:
    """Agree to the models now in the code of the project in the current folder.

    Raises:
        SystemExit: If a single search is named, because the list covers the whole project.
    """
    if names:
        raise SystemExit("--accept covers a whole project, so leave out the search's name")
    print(f"{Path.cwd().name}: {accept_models(importlib.import_module(SEARCHES_MODULE))}")


def requested(targets: Sequence[str]) -> dict[str, list[str]]:
    """The searches asked for, by project; an empty list means all of that project's.

    Raises:
        SystemExit: If a target does not start with a project's name.
    """
    if "all" in targets:
        return {project: [] for project in PROJECTS}
    whole = {target for target in targets if ":" not in target}
    chosen: dict[str, list[str]] = {}
    for target in targets:
        project, _, name = target.partition(":")
        if project not in PROJECTS:
            raise SystemExit(f"unknown project {project!r}; use all, {', '.join(PROJECTS)}")
        names = chosen.setdefault(project, [])
        if project not in whole and name not in names:
            names.append(name)
    return chosen


def run_project(folder: Path, command: Sequence[str]) -> bool:
    """Run ``command`` in a project's folder; whether it worked.

    If this command is stopped, the project's search and its helper processes stop too.
    """
    if not folder.is_dir():
        print(f"there is no folder {folder}", file=sys.stderr)
        return False
    process = subprocess.Popen(command, cwd=folder, start_new_session=True)
    try:
        return process.wait() == 0
    except BaseException:  # Ctrl-C, or a signal turned into an exit by stop_when_told
        os.killpg(process.pid, signal.SIGTERM)
        process.wait()
        raise


def stop_when_told() -> None:
    """Turn a request to stop, or a closed terminal, into a normal exit so searches stop too."""

    def leave(number: int, _: object) -> None:
        raise SystemExit(128 + number)

    for number in (signal.SIGTERM, signal.SIGHUP):
        if signal.getsignal(number) is not signal.SIG_IGN:  # nohup asks to ignore SIGHUP
            signal.signal(number, leave)


def main(argv: Sequence[str] | None = None) -> int:
    """Run the searches asked for, each project in its own process; 1 if any failed."""
    parser = argparse.ArgumentParser(
        prog="python -m sports_core.run_models",
        description="Try every model and setting of a project, and save the best.",
    )
    parser.add_argument("targets", nargs="*", help="all, a project, or project:search")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--list", action="store_true", help="show what can be run, and stop")
    mode.add_argument("--check", action="store_true", help="a short test run; saves nothing")
    mode.add_argument("--again", action="store_true", help="run even if already saved")
    mode.add_argument("--accept", action="store_true", help="agree to changed models; runs none")
    parser.add_argument("--here", action="store_true", help=argparse.SUPPRESS)
    arguments = parser.parse_args(argv)
    if arguments.here and arguments.accept:
        accept_here(arguments.targets)
        return 0
    if arguments.here:
        failures = run_here(
            arguments.targets,
            listing=arguments.list, check=arguments.check, again=arguments.again,
        )  # fmt: skip
        return int(failures > 0)
    if not arguments.targets and not arguments.list:
        parser.error("name a project or a search, or use all (--list shows them)")

    folder = Path(os.environ.get(PROJECTS_FOLDER_VARIABLE, Path.home()))
    modes = ("list", "check", "again", "accept")
    flags = [f"--{name}" for name in modes if getattr(arguments, name)]
    failed = []
    for project, names in requested(arguments.targets or ["all"]).items():
        if arguments.list:
            print(project, flush=True)
        command = [sys.executable, "-m", "sports_core.run_models", "--here", *flags, *names]
        if not run_project(folder / project, command):
            failed.append(project)
    if failed:
        print(f"\nnot everything worked: {', '.join(failed)} (see above)", file=sys.stderr)
    return int(bool(failed))


if __name__ == "__main__":
    # Run main from the importable module, not __main__, so SearchJob is one class everywhere.
    from sports_core import run_models

    stop_when_told()
    try:
        sys.exit(run_models.main())
    except KeyboardInterrupt:
        sys.exit("\nstopped")
