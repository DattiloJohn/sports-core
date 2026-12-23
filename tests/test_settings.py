"""Settings read under a project's own prefix, and the console logger."""

from __future__ import annotations

import logging
import unittest

from sports_core.settings import (
    DEFAULT_N_JOBS,
    SettingsError,
    get_logger,
    read_runtime_settings,
)


class TestRuntimeSettings(unittest.TestCase):
    def test_defaults_apply_when_nothing_is_set(self) -> None:
        settings = read_runtime_settings({"NBA_N_JOBS": " "}, "NBA")
        self.assertEqual((settings.n_jobs, settings.duckdb_threads), (DEFAULT_N_JOBS, None))

    def test_only_the_projects_own_prefix_is_read(self) -> None:
        variables = {"NBA_N_JOBS": "2", "NFL_N_JOBS": "8", "NBA_DUCKDB_THREADS": "1"}
        settings = read_runtime_settings(variables, "NBA")
        self.assertEqual((settings.n_jobs, settings.duckdb_threads), (2, 1))

    def test_unusable_values_are_refused_by_name(self) -> None:
        with self.assertRaisesRegex(SettingsError, "NBA_N_JOBS"):
            read_runtime_settings({"NBA_N_JOBS": "many"}, "NBA")
        for variables in ({"NBA_N_JOBS": "0"}, {"NBA_DUCKDB_THREADS": "-1"}):
            with self.assertRaises(SettingsError):
                read_runtime_settings(variables, "NBA")


class TestLogger(unittest.TestCase):
    def test_asking_twice_adds_one_handler(self) -> None:
        self.addCleanup(logging.getLogger("sports_core_test").handlers.clear)
        first = get_logger("sports_core_test")
        self.assertIs(get_logger("sports_core_test", timestamped=True), first)
        self.assertEqual(len(first.handlers), 1)


if __name__ == "__main__":
    unittest.main()
