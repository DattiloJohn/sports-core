"""Settings read from the computer's environment, and the progress messages a program prints.

In plain words: a project can be told how much of the computer to use without changing its code,
through named settings such as ``NBA_N_JOBS``. A setting that makes no sense stops the program
with a clear message.
"""

from __future__ import annotations

import logging
import sys
from collections.abc import Mapping
from typing import Annotated, Final

from pydantic import AfterValidator, BaseModel, ConfigDict, field_validator

DEFAULT_N_JOBS: Final[int] = 4


class SettingsError(ValueError):
    """Raised when an environment variable holds a value the pipeline cannot use."""


def _positive_or_all_cores(value: int) -> int:
    if value == -1 or value >= 1:
        return value
    raise ValueError("n_jobs must be -1 (all cores) or a positive integer")


JobCount = Annotated[int, AfterValidator(_positive_or_all_cores)]
"""How many processors to use: a positive number, or -1 for all of them."""


class RuntimeSettings(BaseModel):
    """Resource limits applied to model training and DuckDB."""

    model_config = ConfigDict(strict=True, frozen=True, extra="forbid")

    n_jobs: JobCount = DEFAULT_N_JOBS
    duckdb_threads: int | None = None

    @field_validator("duckdb_threads")
    @classmethod
    def _duckdb_threads_is_positive(cls, value: int | None) -> int | None:
        if value is None or value >= 1:
            return value
        raise ValueError("duckdb_threads must be a positive integer")


def read_runtime_settings(variables: Mapping[str, str], prefix: str) -> RuntimeSettings:
    """Read ``<prefix>_N_JOBS`` and ``<prefix>_DUCKDB_THREADS``.

    Args:
        variables: The environment variables (``os.environ``).
        prefix: The project's prefix, e.g. ``"NBA"``.

    Raises:
        SettingsError: If a variable is set to an unusable value.
    """
    n_jobs = _read_integer(variables, f"{prefix}_N_JOBS")
    duckdb_threads = _read_integer(variables, f"{prefix}_DUCKDB_THREADS")
    try:
        return RuntimeSettings(
            n_jobs=DEFAULT_N_JOBS if n_jobs is None else n_jobs, duckdb_threads=duckdb_threads
        )
    except ValueError as error:
        raise SettingsError(str(error)) from error


def _read_integer(variables: Mapping[str, str], name: str) -> int | None:
    raw_value = variables.get(name)
    if raw_value is None or raw_value.strip() == "":
        return None
    try:
        return int(raw_value)
    except ValueError as error:
        raise SettingsError(f"{name} must be an integer, got {raw_value!r}") from error


def get_logger(name: str, *, timestamped: bool = False) -> logging.Logger:
    """Return a logger that writes to the console.

    Pipeline progress lines use a bare message format on stdout so they read like the
    rest of the command output; long restartable jobs can ask for the timestamped
    format on stderr instead.

    Args:
        name: Logger name, conventionally the module name.
        timestamped: Use the ``time | level | name | message`` format on stderr.

    Returns:
        A configured logger (handlers are attached only once per name).
    """
    logger = logging.getLogger(name)
    if logger.handlers:
        return logger
    if timestamped:
        handler = logging.StreamHandler()
        handler.setFormatter(
            logging.Formatter(
                "%(asctime)s | %(levelname)-7s | %(name)s | %(message)s",
                datefmt="%Y-%m-%d %H:%M:%S",
            )
        )
    else:
        handler = logging.StreamHandler(sys.stdout)
        handler.setFormatter(logging.Formatter("%(message)s"))
    logger.addHandler(handler)
    logger.setLevel(logging.INFO)
    logger.propagate = False
    return logger
