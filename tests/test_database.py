"""Questions to a DuckDB database: counts, single values, first rows and table checks."""

from __future__ import annotations

import unittest

import duckdb
import pandas as pd

from sports_core import database as db


class TestDatabase(unittest.TestCase):
    def setUp(self) -> None:
        self.connection = duckdb.connect()
        self.addCleanup(self.connection.close)
        db.create_meta_tables(
            self.connection, ["CREATE TABLE IF NOT EXISTS meta.runs (name VARCHAR, score DOUBLE)"]
        )

    def test_text_is_quoted_safely(self) -> None:
        self.assertEqual(db.sql_in_list(["NYK", "O'Neal"]), "('NYK', 'O''Neal')")

    def test_table_checks_find_only_what_exists(self) -> None:
        self.assertTrue(db.table_exists(self.connection, "meta", "runs"))
        self.assertTrue(db.qualified_table_exists(self.connection, "meta.runs"))
        self.assertFalse(db.qualified_table_exists(self.connection, "meta.missing"))
        self.assertFalse(db.table_exists(self.connection, "meta", "runs", catalog="elsewhere"))

    def test_rows_are_added_by_column_name(self) -> None:
        rows = pd.DataFrame({"score": [0.24], "name": ["first"]})
        db.insert_frame(self.connection, "meta.runs", rows)
        self.assertEqual(db.count_rows(self.connection, "meta.runs"), 1)
        self.assertEqual(
            db.query_row(self.connection, "SELECT name, score FROM meta.runs"), ("first", 0.24)
        )

    def test_empty_answers_are_explicit(self) -> None:
        self.assertEqual(db.fetch_count(self.connection, "SELECT NULL"), 0)
        self.assertIsNone(
            db.fetch_optional_float(self.connection, "SELECT max(score) FROM meta.runs")
        )
        with self.assertRaises(LookupError):
            db.query_row(self.connection, "SELECT * FROM meta.runs")


if __name__ == "__main__":
    unittest.main()
