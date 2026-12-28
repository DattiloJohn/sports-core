"""Column types, names and the staged folder of a dashboard's files."""

from __future__ import annotations

from pathlib import Path

import pytest

from sports_core.dashboard_export import (
    Role,
    column_role,
    export_type,
    is_nested,
    quoted,
    staged_folder,
)


@pytest.mark.parametrize(
    ("column_type", "file_type", "role"),
    [
        ("INTEGER", "INTEGER", "numeric"),
        ("DECIMAL(18,3)", "DECIMAL(18,3)", "numeric"),
        ("HUGEINT", "DOUBLE", "numeric"),
        ("UBIGINT", "DOUBLE", "numeric"),
        ("DATE", "DATE", "date"),
        ("TIMESTAMP WITH TIME ZONE", "TIMESTAMP WITH TIME ZONE", "date"),
        ("TIMESTAMP_NS", "TIMESTAMP_NS", "date"),
        ("TIME", "VARCHAR", "category"),
        ("TIME WITH TIME ZONE", "VARCHAR", "category"),
        ("TIME_NS", "VARCHAR", "category"),
        ("INTERVAL", "VARCHAR", "category"),
        ("ENUM('a', 'b')", "VARCHAR", "category"),
        ("BIT", "VARCHAR", "category"),
        ("BIGNUM", "VARCHAR", "category"),
        ("BOOLEAN", "BOOLEAN", "category"),
        ("INTEGER[]", "VARCHAR", "category"),
        ("STRUCT(a INTEGER)", "VARCHAR", "category"),
        ("JSON", "VARCHAR", "category"),
    ],
)
def test_each_type_gets_a_file_type_and_a_role(
    column_type: str, file_type: str, role: Role
) -> None:
    assert export_type(column_type) == file_type
    assert column_role(export_type(column_type)) == role


def test_nested_types_and_names_with_quotes() -> None:
    assert is_nested("MAP(VARCHAR, INTEGER)")
    assert not is_nested("VARCHAR")
    assert quoted('odd"name') == '"odd""name"'


def test_the_old_folder_stays_until_the_new_one_is_finished(tmp_path: Path) -> None:
    target = tmp_path / "files"
    target.mkdir()
    (target / "old.txt").write_text("old")
    with pytest.raises(RuntimeError), staged_folder(target) as folder:
        (folder / "new.txt").write_text("new")
        raise RuntimeError("stopped halfway")
    assert [path.name for path in tmp_path.iterdir()] == ["files"]
    assert [path.name for path in target.iterdir()] == ["old.txt"]
    with staged_folder(target) as folder:
        (folder / "new.txt").write_text("new")
    assert [path.name for path in target.iterdir()] == ["new.txt"]
