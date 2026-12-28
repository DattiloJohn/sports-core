"""How a database's columns become files that a dashboard page can read.

In plain words: a dashboard copies each table into a file for the browser. A few kinds of database column do
not exist in a browser, so these helpers say what each one becomes, and how the page offers it.
"""

from __future__ import annotations

import re
import shutil
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Final, Literal, TypeAlias

Role: TypeAlias = Literal["numeric", "date", "category"]
"""How the page offers a column."""
NUMERIC_PREFIXES: Final[tuple[str, ...]] = (
    "TINYINT", "SMALLINT", "INTEGER", "BIGINT", "HUGEINT", "UTINYINT", "USMALLINT",
    "UINTEGER", "UBIGINT", "UHUGEINT", "FLOAT", "DOUBLE", "REAL", "DECIMAL",
)  # fmt: skip


def quoted(name: str) -> str:
    """``name`` as SQL writes it, safe with spaces and capitals."""
    return '"' + name.replace('"', '""') + '"'


def column_role(column_type: str) -> Role:
    """How the page offers a column: as a number, a date, or a category (words).

    Give it the type in the file (:func:`export_type`): a list of numbers is text there.
    """
    if column_type.startswith(("DATE", "TIMESTAMP")):
        return "date"
    return "numeric" if column_type.startswith(NUMERIC_PREFIXES) else "category"


def is_nested(column_type: str) -> bool:
    """Whether a column holds a list or a record, which the page shows as text."""
    return column_type.startswith(("STRUCT", "MAP", "UNION")) or column_type.endswith(("]", "JSON"))


def export_type(column_type: str) -> str:
    """The type a column has in its file: a few database types do not exist in a browser."""
    if column_type in ("HUGEINT", "UHUGEINT", "UBIGINT"):
        return "DOUBLE"
    if re.match(r"(TIME|TIME_NS|INTERVAL|ENUM|BIT|BIGNUM)\b", column_type):
        return "VARCHAR"
    return "VARCHAR" if is_nested(column_type) else column_type


@contextmanager
def staged_folder(target: Path) -> Iterator[Path]:
    """An empty folder that takes ``target``'s place only when everything in it is finished."""
    staging = target.with_name(f"{target.name}.staging")
    shutil.rmtree(staging, ignore_errors=True)
    staging.mkdir()
    try:
        yield staging
        shutil.rmtree(target, ignore_errors=True)
        staging.rename(target)
    finally:
        shutil.rmtree(staging, ignore_errors=True)
