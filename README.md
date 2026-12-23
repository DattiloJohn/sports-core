# sports-core

Code that BaseballModel, NBA and NFL all need, kept in one place. Before this package each project
had its own copy, so a fix in one did not reach the others.

## What is inside

| File | In plain words |
|---|---|
| `downloads.py` | Websites sometimes fail for a moment. This waits a little and tries again. |
| `database.py` | Asks a project's database simple questions: does this table exist, how many rows does it have? |
| `settings.py` | Reads a project's settings (how much of the computer to use) and prints its progress messages. |
| `calibration.py` | Checks whether a "60% chance" really happens about 60% of the time, and whether one model really beats another. |
| `run_records.py` | Writes down which code and data produced a result, so it can be repeated. |

Nothing here is about one sport. Anything that is stays in that sport's project.

## Use it in a project

```python
import os

from sports_core.downloads import RetryPolicy, with_retries
from sports_core.settings import get_logger, read_runtime_settings

settings = read_runtime_settings(os.environ, prefix="NBA")  # reads NBA_N_JOBS, NBA_DUCKDB_THREADS
```

## Install, and after every change

The projects use an installed copy, not this folder, so a half-finished edit cannot break their
scheduled jobs. Use the full paths below: plain `python3` can be a different Python on this Mac, and the
jobs would keep the old copy. **After a change here, raise `version` in `pyproject.toml`, run the checks, and install again:**

```bash
/Library/Frameworks/Python.framework/Versions/3.12/bin/python3 -m pip install --no-deps ~/sports-core
```

NBA's notebooks use their own Python, which needs the same install:

```bash
~/NBA/.venv/bin/python -m pip install --no-deps ~/sports-core
```

## Checks

```bash
cd ~/sports-core && PY=/Library/Frameworks/Python.framework/Versions/3.12/bin/python3 && $PY -m pytest -q && $PY -m mypy && $PY -m ruff check . && $PY -m ruff format --check .
```

## Before adding something

- At least two projects need it, and their versions give the same results.
- The warehouses decide whether a table is out of date from the files that built it, and they do
  not watch this package. Do not move code here that decides what goes into a table.
