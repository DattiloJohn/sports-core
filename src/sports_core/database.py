"""Questions to a DuckDB database, with answers in a predictable form.

In plain words: each project keeps its data in one database file. These helpers ask it simple
questions ("does this table exist?", "how many rows does it have?") and make sure an empty answer
never slips through unnoticed.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from typing import Any, TypeAlias

import duckdb
import pandas as pd

SqlText: TypeAlias = str
"""A SQL statement or fragment."""

QualifiedTableName: TypeAlias = str
"""A ``schema.table`` name such as ``gold.team_strength``."""

QueryParameters: TypeAlias = Sequence[object] | None
"""Values for the query's ``?`` placeholders, in order."""


def sql_string_literal(value: str) -> SqlText:
    """Quote ``value`` as a SQL string literal, escaping embedded quotes."""
    escaped = value.replace("'", "''")
    return f"'{escaped}'"


def sql_in_list(values: Iterable[str]) -> SqlText:
    """Render strings as a parenthesised SQL ``IN`` list, e.g. ``('BOS', 'NYK')``."""
    return "(" + ", ".join(sql_string_literal(value) for value in values) + ")"


def table_exists(
    connection: duckdb.DuckDBPyConnection, schema: str, table: str, catalog: str | None = None
) -> bool:
    """Return whether ``schema.table`` (a table or view) exists.

    Args:
        connection: Open DuckDB connection.
        schema: Schema name, e.g. ``gold``.
        table: Table or view name.
        catalog: Restrict to an attached database (e.g. ``wh``); ``None`` searches all.
    """
    sql = "SELECT count(*) FROM information_schema.tables WHERE table_schema = ? AND table_name = ?"
    parameters: list[str] = [schema, table]
    if catalog is not None:
        sql += " AND table_catalog = ?"
        parameters.append(catalog)
    return fetch_count(connection, sql, parameters) > 0


def fetch_count(
    connection: duckdb.DuckDBPyConnection, sql: SqlText, parameters: Sequence[object] | None = None
) -> int:
    """Run a query whose first column of the first row is an integer and return it."""
    if parameters:
        row = connection.execute(sql, parameters).fetchone()
    else:
        row = connection.execute(sql).fetchone()
    if row is None or row[0] is None:
        return 0
    return int(row[0])


def fetch_optional_float(connection: duckdb.DuckDBPyConnection, sql: SqlText) -> float | None:
    """Run a query returning a single number (or NULL) and return it as ``float | None``."""
    row = connection.execute(sql).fetchone()
    if row is None or row[0] is None:
        return None
    return float(row[0])


def count_rows(connection: duckdb.DuckDBPyConnection, table: QualifiedTableName) -> int:
    """Return the number of rows in ``table``."""
    return fetch_count(connection, f"SELECT count(*) FROM {table}")


def query_row(
    connection: duckdb.DuckDBPyConnection, sql: str, parameters: QueryParameters = None
) -> tuple[Any, ...]:
    """The first row ``sql`` returns.

    Raises:
        LookupError: If the query returns no row (an aggregate query always returns one).
    """
    row = connection.execute(sql, parameters).fetchone()
    if row is None:
        raise LookupError(f"query returned no row: {sql}")
    return row


def qualified_table_exists(connection: duckdb.DuckDBPyConnection, qualified_name: str) -> bool:
    """Whether the table or view named ``schema.table`` (e.g. ``meta.model_runs``) exists."""
    schema, table = qualified_name.split(".")
    return table_exists(connection, schema, table)


def insert_frame(connection: duckdb.DuckDBPyConnection, table: str, rows: pd.DataFrame) -> None:
    """Append ``rows`` to ``table``, matching columns by name."""
    connection.register("_new_rows", rows)
    try:
        connection.execute(f"INSERT INTO {table} BY NAME SELECT * FROM _new_rows")
    finally:
        connection.unregister("_new_rows")


def create_meta_tables(connection: duckdb.DuckDBPyConnection, ddl: Sequence[str]) -> None:
    """Create the ``meta`` schema and run each ``CREATE TABLE IF NOT EXISTS`` statement in ``ddl``."""
    connection.execute("CREATE SCHEMA IF NOT EXISTS meta")
    for statement in ddl:
        connection.execute(statement)
