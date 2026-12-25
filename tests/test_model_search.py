"""Tests for sports_core.model_lists and sports_core.model_search on small made-up data."""

from __future__ import annotations

import logging
import warnings
from typing import Any, ClassVar

import numpy as np
import pandas as pd
import pytest
from joblib import Parallel, delayed
from pydantic import ValidationError
from scipy.optimize import OptimizeResult
from sklearn.base import clone
from sklearn.calibration import CalibratedClassifierCV
from sklearn.dummy import DummyClassifier, DummyRegressor
from sklearn.exceptions import FitFailedWarning
from sklearn.frozen import FrozenEstimator
from sklearn.linear_model import LogisticRegression, Ridge
from sklearn.model_selection import GridSearchCV, TimeSeriesSplit
from sklearn.utils._openmp_helpers import _openmp_effective_n_threads as openmp_threads

from sports_core import model_lists, model_search
from sports_core.model_lists import ModelSpec
from sports_core.model_search import FloatArray, MeanTypes, SearchSettings
from sports_core.settings import read_runtime_settings

SETTINGS = SearchSettings(seed=7, n_jobs=1)
LISTS = {
    "classifier": model_lists.classifier_models,
    "count": model_lists.count_models,
    "total": model_lists.total_models,
    "margin": model_lists.margin_models,
}


def games(rows: int = 600, seed: int = 3) -> tuple[pd.DataFrame, pd.Series[int]]:
    """Made-up games where ``signal`` says something about who wins."""
    rng = np.random.default_rng(seed)
    features = pd.DataFrame({"signal": rng.normal(size=rows), "noise": rng.normal(size=rows)})
    chance = 1 / (1 + np.exp(-0.8 * features["signal"]))
    return features, pd.Series((rng.uniform(size=rows) < chance).astype(int))


def counts(rows: int = 600) -> tuple[pd.DataFrame, pd.Series[int]]:
    """Made-up counts around 5 that rise with ``signal``."""
    features, _ = games(rows)
    rng = np.random.default_rng(5)
    return features, pd.Series(rng.poisson(np.exp(1.6 + 0.2 * features["signal"])))


class FixedChance:
    """A 'model' that gives every game the same home-win chance."""

    def __init__(self, home: float) -> None:
        self.home = home

    def predict_proba(self, features: pd.DataFrame) -> FloatArray:
        home = np.full(len(features), self.home)
        return np.column_stack([1 - home, home])


class FixedNumber:
    """A 'model' that predicts the same number for every row."""

    def __init__(self, value: float) -> None:
        self.value = value

    def predict(self, features: pd.DataFrame) -> FloatArray:
        return np.full(len(features), self.value)


class CountingLogistic(LogisticRegression):  # type: ignore[misc]  # sklearn is untyped
    """A logistic regression that counts its fits, to prove a model is not refit."""

    fits: ClassVar[int] = 0

    def fit(self, *args: Any, **kwargs: Any) -> CountingLogistic:
        CountingLogistic.fits += 1
        fitted: CountingLogistic = super().fit(*args, **kwargs)
        return fitted


class Remembering(Ridge):  # type: ignore[misc]  # sklearn is untyped
    """A ridge that writes down which rows each fit learned from."""

    rows: ClassVar[list[list[int]]] = []

    def fit(self, features: pd.DataFrame, *args: Any, **kwargs: Any) -> Remembering:
        Remembering.rows.append(features.index.tolist())
        fitted: Remembering = super().fit(features, *args, **kwargs)
        return fitted


class TestLists:
    @pytest.mark.parametrize(
        ("name", "size"), [("classifier", 10), ("count", 8), ("total", 8), ("margin", 8)]
    )
    def test_every_setting_is_one_the_model_has(self, name: str, size: int) -> None:
        specs = LISTS[name](1)
        assert len(specs) == size
        assert set(model_search.ENSEMBLE_MEMBERS) <= set(specs)
        for spec in specs.values():
            spaces = spec.parameter_space
            for space in spaces if isinstance(spaces, list) else [spaces]:
                for parameter, values in space.items():
                    # set_params raises ValueError on a name the estimator lacks
                    clone(spec.estimator).set_params(**{parameter: values[0]})

    @pytest.mark.parametrize("name", list(LISTS))
    def test_the_seed_reaches_every_model_that_takes_one(self, name: str) -> None:
        for spec in LISTS[name](41).values():
            settings: dict[str, object] = spec.estimator.get_params()  # type: ignore[attr-defined]  # untyped estimator
            seeds = [
                value
                for key, value in settings.items()
                if key.split("__")[-1] in ("random_state", "random_seed")
            ]
            assert set(seeds) <= {41, None}
            if name != "classifier" and any("MLP" in repr(v) for v in settings.values()):
                assert 41 in seeds

    @pytest.mark.parametrize("name", list(LISTS))
    def test_no_training_files_and_no_early_stopping(self, name: str) -> None:
        specs = LISTS[name](1)
        catboost = specs["CatBoost"].estimator.get_params()  # type: ignore[attr-defined]  # untyped estimator
        histogram = specs["HistGradientBoosting"].estimator.get_params()  # type: ignore[attr-defined]  # untyped estimator
        assert catboost["allow_writing_files"] is False
        assert histogram["early_stopping"] is False

    def test_fingerprint_changes_with_any_edit(self) -> None:
        specs = model_lists.count_models(1)
        original = model_lists.specs_fingerprint(specs)
        assert original == model_lists.specs_fingerprint(model_lists.count_models(1))
        fewer = {**specs, "XGBoost": specs["XGBoost"].model_copy(update={"search_iterations": 3})}
        changed = [
            model_lists.specs_fingerprint(model_lists.count_models(2)),
            model_lists.specs_fingerprint(specs, "strikeouts|"),
            model_lists.specs_fingerprint(dict(reversed(specs.items()))),
            model_lists.specs_fingerprint(fewer),
        ]
        assert original not in changed

    def test_at_least_one_try(self) -> None:
        with pytest.raises(ValidationError):
            ModelSpec(
                estimator=LogisticRegression(), parameter_space={"C": [1.0]}, search_iterations=0
            )


class TestSteps:
    def test_slices_are_in_time_order(self) -> None:
        features, labels = games(100)
        splits = model_search.split_for_selection(features, labels)
        assert (len(splits.x_fit), len(splits.x_cal), len(splits.x_sel)) == (60, 20, 20)
        assert splits.x_sel.index[0] == 80
        with pytest.raises(ValueError, match="too few"):
            model_search.split_for_selection(features[:2], labels[:2])

    def test_fit_count_is_settings_times_folds(self) -> None:
        grid = ModelSpec(
            estimator=LogisticRegression(),
            parameter_space=[{"C": [0.1, 1.0]}, {"C": [10.0], "fit_intercept": [True, False]}],
            search_iterations=None,
        )
        assert model_search.search_fit_count(grid) == 4 * 5
        drawn = grid.model_copy(update={"search_iterations": 7})
        assert model_search.search_fit_count(drawn) == 7 * 5

    def test_a_setting_that_cannot_be_fit_is_skipped_and_logged(
        self, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(model_search.logger, "propagate", True)
        features, labels = games()
        spec = ModelSpec(
            estimator=LogisticRegression(solver="lbfgs"),
            parameter_space={"penalty": ["l2", "l1"]},  # lbfgs cannot use l1
            search_iterations=None,
        )
        with caplog.at_level(logging.INFO), warnings.catch_warnings():
            warnings.simplefilter("error", category=UserWarning)
            warnings.simplefilter("error", category=FitFailedWarning)
            found = model_search.run_searches(
                {"Logistic": spec}, features, labels, "neg_brier_score", SETTINGS
            )
        assert found["Logistic"].best_params_ == {"penalty": "l2"}
        assert "1 setting(s) could not be fit" in caplog.text

    def test_learns_from_the_past_only(self) -> None:
        # every fit uses the first games up to some point, and none past the slice it was given
        Remembering.rows.clear()
        features, actual = counts()
        spec = ModelSpec(
            estimator=Remembering(), parameter_space={"alpha": [1.0, 2.0]}, search_iterations=None
        )
        model_search.search_means(
            features, actual, {"Ridge": spec}, SETTINGS, MeanTypes(), show_progress=False
        )
        assert len(Remembering.rows) == 2 * 5 + 1
        assert all(rows == list(range(len(rows))) for rows in Remembering.rows)
        assert max(len(rows) for rows in Remembering.rows) == 360  # 60% of the games

    @pytest.mark.parametrize("tries", [None, 2])
    def test_the_projects_seed_and_processors_reach_the_search(self, tries: int | None) -> None:
        spec = ModelSpec(
            estimator=Ridge(), parameter_space={"alpha": [1.0, 2.0, 3.0]}, search_iterations=tries
        )
        search = model_search.make_search(
            spec, TimeSeriesSplit(n_splits=5), model_search.MEAN_SCORING, SETTINGS
        )
        assert (search.n_jobs, search.scoring) == (SETTINGS.n_jobs, "neg_mean_squared_error")
        assert tries is None or search.random_state == SETTINGS.seed
        assert model_search.CLASSIFIER_SCORING == "neg_brier_score"

    def test_weights_prefer_the_better_member(self) -> None:
        labels = pd.Series([1, 0, 1, 1, 0, 0, 1, 0])
        good = np.where(labels == 1, 0.7, 0.3)
        weights = model_search.optimize_ensemble_weights([good, np.full(8, 0.5)], labels)
        assert weights.sum() == pytest.approx(1.0)
        assert weights[0] > weights[1]

    def test_weights_fall_back_to_equal(
        self, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        failure = OptimizeResult(x=np.array([1.0, 0.0]), success=False, message="forced")
        monkeypatch.setattr(model_search, "minimize", lambda *args, **kwargs: failure)
        monkeypatch.setattr(model_search.logger, "propagate", True)
        weights = model_search.optimize_ensemble_weights(
            [np.full(4, 0.6), np.full(4, 0.4)], pd.Series([1, 0, 1, 0])
        )
        assert weights.tolist() == [0.5, 0.5]
        assert "did not converge" in caplog.text

    def test_an_overconfident_model_is_pulled_to_the_average(self) -> None:
        labels = pd.Series([1, 0] * 50)
        assert model_search.optimize_shrinkage(np.full(100, 0.9), labels, 0.5) < 0.1


class TestChances:
    @pytest.fixture
    def splits(self) -> model_search.SelectionSplits:
        return model_search.split_for_selection(*games(900))

    @pytest.fixture
    def search(self, splits: model_search.SelectionSplits) -> GridSearchCV:
        return GridSearchCV(
            CountingLogistic(), {"C": [0.1, 1.0]}, scoring="neg_brier_score",
            cv=TimeSeriesSplit(n_splits=3),
        ).fit(splits.x_fit, splits.y_fit)  # fmt: skip

    def test_calibration_does_not_refit_and_keeps_the_better_method(
        self, splits: model_search.SelectionSplits, search: GridSearchCV
    ) -> None:
        before = CountingLogistic.fits
        chosen = model_search.calibrate_best_estimators({"lr": search}, splits)["lr"]
        assert CountingLogistic.fits == before
        assert chosen.estimator is search.best_estimator_
        briers = {}
        for method in model_search.CALIBRATION_METHODS:
            model = model_search.calibrate_prefit(
                search.best_estimator_, method, splits.x_cal, splits.y_cal
            )
            chances = model_search.home_win_probability(model, splits.x_sel)
            briers[method] = float(np.mean((chances - splits.y_sel) ** 2))
        assert chosen.method == min(briers, key=lambda method: briers[method])

    def test_calibration_is_quiet(
        self, splits: model_search.SelectionSplits, search: GridSearchCV
    ) -> None:
        with warnings.catch_warnings():
            warnings.simplefilter("error")
            model_search.calibrate_prefit(
                search.best_estimator_, "sigmoid", splits.x_cal, splits.y_cal
            )

    @pytest.mark.parametrize("method", model_search.CALIBRATION_METHODS)
    def test_the_replacement_for_prefit_is_nearly_identical(
        self, splits: model_search.SelectionSplits, search: GridSearchCV, method: str
    ) -> None:
        # the scikit-learn 1.8 migration path stays within float tolerance
        estimator = search.best_estimator_
        frozen = CalibratedClassifierCV(FrozenEstimator(estimator), method=method).fit(
            splits.x_cal, splits.y_cal
        )
        current = model_search.calibrate_prefit(estimator, method, splits.x_cal, splits.y_cal)
        np.testing.assert_allclose(
            frozen.predict_proba(splits.x_sel), current.predict_proba(splits.x_sel), atol=1e-6
        )

    def test_blend_and_shrinkage_arithmetic(self, splits: model_search.SelectionSplits) -> None:
        rows = splits.x_sel
        blend = model_search.ProbabilityEnsemble([FixedChance(0.4), FixedChance(0.6)])
        np.testing.assert_allclose(model_search.home_win_probability(blend, rows), 0.5)
        weighted = model_search.ProbabilityEnsemble(
            [FixedChance(0.4), FixedChance(0.6)], np.array([0.25, 0.75])
        )
        np.testing.assert_allclose(model_search.home_win_probability(weighted, rows), 0.55)
        shrunk = model_search.ShrinkageWrapper(FixedChance(0.9), 0.5, 0.5)
        np.testing.assert_allclose(model_search.home_win_probability(shrunk, rows), 0.7)
        with pytest.raises(ValueError, match="no members"):
            model_search.ProbabilityEnsemble([]).predict_proba(rows)
        with pytest.raises(ValueError, match="no model"):
            model_search.ShrinkageWrapper().predict_proba(rows)

    def test_a_project_sets_its_own_threshold(self, splits: model_search.SelectionSplits) -> None:
        class Strict(model_search.ProbabilityEnsemble):
            decision_threshold = 0.534

        members = [FixedChance(0.52)]
        assert model_search.ProbabilityEnsemble(members).predict(splits.x_sel).all()
        assert not Strict(members).predict(splits.x_sel).any()

    def test_only_overconfident_models_are_wrapped(
        self, splits: model_search.SelectionSplits
    ) -> None:
        models = {"overconfident": FixedChance(0.95), "exact": FixedChance(0.5)}
        shrinkage = model_search.fit_shrinkage(models, splits, 0.5)
        shrinkage["exact"] = model_search.ShrinkageFit(weight=1.0, selection_brier=0.25)
        deployed = model_search.deploy_with_shrinkage(models, shrinkage, 0.5, splits)
        assert isinstance(deployed["overconfident"], model_search.ShrinkageWrapper)
        assert deployed["exact"] is models["exact"]

    def test_no_blend_of_one_booster(self, splits: model_search.SelectionSplits) -> None:
        models = {"XGBoost": FixedChance(0.6), "LDA": FixedChance(0.5)}
        assert model_search.weighted_booster_ensemble(models, splits) is None


class TestClassifierSearch:
    REGISTRY: ClassVar[dict[str, ModelSpec]] = {
        "Strong": ModelSpec(
            estimator=LogisticRegression(), parameter_space={"C": [1.0]}, search_iterations=None
        ),
        "Crushed": ModelSpec(
            estimator=DummyClassifier(strategy="prior"),
            parameter_space={"strategy": ["prior"]},
            search_iterations=None,
        ),
    }

    def run(
        self, *, flip_test: bool = False, progress: bool = False
    ) -> model_search.ModelSearchResult:
        features, labels = games(900)
        y_test = 1 - labels[600:] if flip_test else labels[600:]
        return model_search.run_classifier_search(
            features[:600], features[600:], labels[:600], y_test, self.REGISTRY, SETTINGS, progress
        )

    def test_the_winner_comes_from_the_selection_slice(self) -> None:
        result = self.run()
        selection = {name: fit.selection_brier for name, fit in result.shrinkage.items()}
        assert result.best_model_name == min(selection, key=lambda name: selection[name])
        assert result.best_model_name == "Strong"
        assert set(result.test_brier) == {"Strong", "Crushed"}

    def test_the_projects_own_classes_are_deployed(self) -> None:
        class Blend(model_search.ProbabilityEnsemble):
            decision_threshold = 0.6

        class Shrunk(model_search.ShrinkageWrapper):
            decision_threshold = 0.6

        features, labels = games(900)
        strong = self.REGISTRY["Strong"]
        result = model_search.run_classifier_search(
            features[:600], features[600:], labels[:600], labels[600:],
            {"XGBoost": strong, "CatBoost": strong, "Crushed": self.REGISTRY["Crushed"]},
            SETTINGS, False, Blend, Shrunk,
        )  # fmt: skip
        assert type(result.models[model_search.ENSEMBLE_NAME]) is Blend
        assert type(result.deployed_models["Crushed"]) is Shrunk
        assert result.best_estimator is result.deployed_models[result.best_model_name]

    def test_the_test_labels_never_change_the_choice(self) -> None:
        flipped = self.run(flip_test=True)
        assert flipped.test_brier["Crushed"] < flipped.test_brier["Strong"]
        assert flipped.best_model_name == "Strong"
        assert flipped.shrinkage == self.run().shrinkage

    def test_progress_bar(self, capsys: pytest.CaptureFixture[str]) -> None:
        self.run(progress=True)
        shown = capsys.readouterr().err
        assert "2/2" in shown
        assert "searching Strong (" in shown and "searching Crushed (" in shown
        self.run()
        assert "searching" not in capsys.readouterr().err


class TestMeanSearch:
    def test_wrappers_respect_the_projects_minimum(self) -> None:
        class Counted(model_search.RecalibratedMean):
            minimum = 0.5

        rows = pd.DataFrame({"x": [0.0, 1.0]})
        below = FixedNumber(-3.0)
        shared = model_search.RecalibratedMean(below, 0.5, 2.0)
        assert shared.predict(rows).tolist() == [-5.5, -5.5]
        assert Counted(below, 0.5, 2.0).predict(rows).tolist() == [0.5, 0.5]
        assert Counted(below).estimator is below
        blend = model_search.MeanEnsemble([below, FixedNumber(1.0)], np.array([0.5, 0.5]))
        assert blend.predict(rows).tolist() == [-1.0, -1.0]
        assert model_search.ShrunkMean(below, 0.5, 1.0).predict(rows).tolist() == [-1.0, -1.0]

    def test_recalibration_is_a_straight_line(self) -> None:
        class Raw:
            def predict(self, features: pd.DataFrame) -> FloatArray:
                return features["x"].to_numpy(dtype=np.float64)

        rows = pd.DataFrame({"x": [-2.0, 0.0, 2.0, 4.0]})
        kind = model_search.RecalibratedMean
        line = model_search.recalibrate(Raw(), rows, [0, 1, 2, 3], kind)
        np.testing.assert_allclose([line.slope, line.intercept], [0.5, 1.0])
        flat = model_search.recalibrate(FixedNumber(2.0), rows, [0, 1, 2, 3], kind)
        assert (flat.slope, flat.intercept) == (1.0, 0.0)

    def test_the_whole_search(self) -> None:
        features, actual = counts()
        ridge = ModelSpec(
            estimator=Ridge(), parameter_space={"alpha": [1.0, 10.0]}, search_iterations=None
        )
        average = ModelSpec(
            estimator=DummyRegressor(), parameter_space={"strategy": ["mean"]},
            search_iterations=None,
        )  # fmt: skip
        registry = {"Ridge": ridge, "XGBoost": ridge, "CatBoost": average}
        found = model_search.search_means(
            features, actual, registry, SETTINGS, MeanTypes(), show_progress=False
        )
        assert list(found.models) == [*registry, model_search.ENSEMBLE_NAME]
        assert found.recalibration[model_search.ENSEMBLE_NAME] == "weighted blend"
        assert found.training_mean == pytest.approx(actual.mean())
        held_out, results = found.held_out()
        assert held_out.index.tolist() == list(range(360, 600))
        assert results.tolist() == actual[360:].tolist()
        # the blend's weights come from the calibration slice, not the one that picks the winner
        blend = found.models[model_search.ENSEMBLE_NAME]
        assert isinstance(blend, model_search.MeanEnsemble)
        expected = model_search.optimize_ensemble_weights(
            [member.predict(found.splits.x_cal) for member in blend.members], found.splits.y_cal
        )
        np.testing.assert_allclose(blend.weights, expected)

    def test_the_projects_wrappers_and_minimum_reach_every_model(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        class Line(model_search.RecalibratedMean):
            minimum = 40.0

        class Blend(model_search.MeanEnsemble):
            minimum = 50.0

        class Shrunk(model_search.ShrunkMean):
            minimum = 60.0

        monkeypatch.setattr(model_search, "optimize_shrinkage", lambda *_: 0.5)
        features, actual = counts()
        timid = ModelSpec(
            estimator=Ridge(), parameter_space={"alpha": [5000.0]}, search_iterations=None
        )
        types = MeanTypes(Line, Blend, Shrunk)
        found = model_search.search_means(
            features, actual, {"XGBoost": timid, "CatBoost": timid}, SETTINGS, types, False
        )
        blend = model_search.ENSEMBLE_NAME
        assert [type(model) for model in found.models.values()] == [Line, Line, Blend]
        assert np.unique(found.models["XGBoost"].predict(features)).tolist() == [40.0]
        assert np.unique(found.models[blend].predict(features)).tolist() == [50.0]
        for fit in found.shrunk.values():
            assert type(fit.model) is Shrunk
            assert set(fit.model.predict(features)) == {60.0}

    def test_corrections_are_fitted_on_the_calibration_games(self) -> None:
        features, _ = games()
        actual = (10 * features["signal"]).round().astype(int)
        # so timid that it needs the straight line
        timid = ModelSpec(
            estimator=Ridge(), parameter_space={"alpha": [5000.0]}, search_iterations=None
        )
        found = model_search.search_means(
            features, actual, {"Ridge": timid}, SETTINGS, MeanTypes(), show_progress=False
        )
        corrected, splits = found.models["Ridge"], found.splits
        assert found.recalibration == {"Ridge": "linear"}
        assert isinstance(corrected, model_search.RecalibratedMean)
        raw = found.searches["Ridge"].best_estimator_.predict(splits.x_cal)
        slope, intercept = np.polyfit(raw, splits.y_cal, 1)
        np.testing.assert_allclose([corrected.slope, corrected.intercept], [slope, intercept])

    def test_shrinkage_only_when_it_helps(self) -> None:
        features, actual = counts()
        splits = model_search.split_for_selection(features, actual)
        kind = model_search.ShrunkMean
        wild = model_search.shrink_mean(FixedNumber(50.0), float(actual.mean()), splits, kind)
        assert isinstance(wild.model, model_search.ShrunkMean)
        exact = FixedNumber(float(splits.y_sel.mean()))
        assert model_search.shrink_mean(exact, 50.0, splits, kind).model is exact


@pytest.mark.parametrize("n_jobs", [1, 4, -1])
def test_the_search_accepts_what_the_projects_settings_accept(n_jobs: int) -> None:
    allowed = read_runtime_settings({"NBA_N_JOBS": str(n_jobs)}, "NBA").n_jobs
    assert SearchSettings(seed=1, n_jobs=allowed).n_jobs == n_jobs


@pytest.mark.parametrize("n_jobs", [0, -2])
def test_a_senseless_number_of_processors_is_refused(n_jobs: int) -> None:
    with pytest.raises(ValueError, match="all cores"):
        SearchSettings(seed=1, n_jobs=n_jobs)


def test_a_search_on_every_processor_gives_the_same_result() -> None:
    features = pd.DataFrame({"skill": np.linspace(-1, 1, 60)})
    actual = pd.Series(np.arange(60) % 7)
    spec = ModelSpec(
        estimator=Ridge(), parameter_space={"alpha": [0.1, 1.0, 10.0]}, search_iterations=2
    )
    found = [
        model_search.make_search(
            spec, TimeSeriesSplit(n_splits=5), model_search.MEAN_SCORING,
            SearchSettings(seed=7, n_jobs=n_jobs),
        ).fit(features, actual)
        for n_jobs in (1, -1)
    ]  # fmt: skip
    scores = [search.cv_results_["mean_test_score"].tolist() for search in found]
    assert found[0].best_params_ == found[1].best_params_ and scores[0] == scores[1]
    assert [search.n_jobs for search in found] == [1, -1]


class ThreadCountingMean(DummyRegressor):  # type: ignore[misc]  # sklearn is untyped
    """Notes how many OpenMP threads a fit in this process may use."""

    seen: ClassVar[list[int]] = []

    def fit(self, features: Any, actual: Any, sample_weight: Any = None) -> Any:
        self.seen.append(openmp_threads())
        return super().fit(features, actual, sample_weight)


def test_a_worker_gets_one_thread_and_this_process_no_more_than_the_cap() -> None:
    before = openmp_threads()
    with model_search.cpu_cap(2):
        assert openmp_threads() == min(2, before)
        assert Parallel(n_jobs=2)(delayed(openmp_threads)() for _ in range(4)) == [1] * 4
    with model_search.cpu_cap(-1):
        assert openmp_threads() == before
    assert openmp_threads() == before


def test_every_fit_of_a_search_is_within_the_cap() -> None:
    ThreadCountingMean.seen.clear()
    features, actual = counts()
    spec = ModelSpec(
        estimator=ThreadCountingMean(),
        parameter_space={"strategy": ["mean", "median"]},
        search_iterations=None,
    )
    model_search.run_searches({"mean": spec}, features, actual, model_search.MEAN_SCORING, SETTINGS)
    assert ThreadCountingMean.seen == [1] * 11  # two settings on five folds, then the refit
