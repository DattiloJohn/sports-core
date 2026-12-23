"""Reliability tables, the calibration line and the paired comparison of two models."""

from __future__ import annotations

import unittest

import numpy as np
import pandas as pd

from sports_core import calibration as cal

RNG = np.random.default_rng(0)
CHANCES = RNG.uniform(0.05, 0.95, 20_000)
OUTCOMES = (RNG.uniform(size=20_000) < CHANCES).astype(int)
DAYS = pd.date_range("2024-01-01", periods=200)[np.arange(20_000) // 100]
SEASONS = np.repeat([2023, 2024], 10_000)


class TestReliability(unittest.TestCase):
    def test_each_bin_reports_its_count_and_gap(self) -> None:
        table = cal.calibration_table([0, 1, 1, 1], {"m": [0.2, 0.2, 0.8, 0.8]}, 2, "uniform")
        self.assertEqual(table["n"].tolist(), [2, 2])
        np.testing.assert_allclose(table["gap"], [0.3, 0.2])

    def test_one_repeated_probability_is_one_bin(self) -> None:
        table = cal.calibration_table([0, 1], {"flat": [0.5, 0.5]})
        self.assertEqual((len(table), table["n"].sum()), (1, 2))

    def test_the_brier_parts_add_up(self) -> None:
        # Two probabilities, one per bin: with no spread inside a bin the parts are exact.
        summary = cal.calibration_summary([0, 1, 1, 1], {"m": [0.2, 0.2, 0.8, 0.8]}).iloc[0]
        parts = summary["reliability"] - summary["resolution"] + summary["uncertainty"]
        self.assertAlmostEqual(summary["brier"], parts)

    def test_mismatched_lengths_are_refused(self) -> None:
        with self.assertRaisesRegex(ValueError, "1 probabilities vs 2 labels"):
            cal.calibration_table([0, 1], {"m": [0.5]})

    def test_a_missing_probability_is_refused(self) -> None:
        with self.assertRaisesRegex(ValueError, "1 probabilities are missing"):
            cal.calibration_summary([0, 1], {"m": [0.5, np.nan]})

    def test_honest_chances_have_slope_one_and_intercept_zero(self) -> None:
        line = cal.calibration_slope_intercept(OUTCOMES, CHANCES)
        self.assertAlmostEqual(line.slope, 1.0, delta=0.05)
        self.assertAlmostEqual(line.intercept, 0.0, delta=0.05)


class TestPairedComparison(unittest.TestCase):
    def test_the_better_model_wins_in_every_season(self) -> None:
        flat = np.full(len(OUTCOMES), 0.5)
        result = cal.paired_brier_difference(OUTCOMES, flat, CHANCES, DAYS, SEASONS)
        self.assertLess(result.ci_high, 0)
        self.assertEqual((result.games, result.seasons_improved), (20_000, 2))
        self.assertTrue(result.meets_adoption_rule())
        self.assertLess(result.z_score(), -2)

    def test_a_model_against_itself_is_a_tie(self) -> None:
        result = cal.paired_brier_difference(OUTCOMES, CHANCES, CHANCES, DAYS, SEASONS)
        self.assertEqual((result.mean_difference, result.z_score()), (0.0, 0.0))
        self.assertFalse(result.meets_adoption_rule())

    def test_an_evening_game_belongs_to_its_eastern_day(self) -> None:
        stamps = pd.to_datetime(["2024-07-02 01:00Z", "2024-07-01 17:00Z", "2024-07-02 17:00Z"])
        self.assertEqual(cal.calendar_day_codes(stamps).tolist(), [0, 0, 1])


if __name__ == "__main__":
    unittest.main()
