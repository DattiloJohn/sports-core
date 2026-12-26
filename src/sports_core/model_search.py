"""Tries every model and setting on a list, and builds the best one.

In plain words, for a list from :mod:`sports_core.model_lists`:

1. the training games are cut, in time order, into three parts: 60% to learn from, 20% to
   correct with, 20% to choose with;
2. every kind of model tries its settings on the first part, always learning from earlier games
   and being scored on later ones;
3. each best version is corrected on the second part, so its numbers can be taken at face value;
4. the three "booster" models are also combined into one blend;
5. a model that is too sure of itself is pulled toward the average;
6. the winner is the one with the smallest error on the third part.

Games kept aside for testing are never used here, so a test score is an honest one.

:func:`run_classifier_search` does all of this for a chance (who wins?) and
:func:`search_means` for a number (how many runs?). A project adds what is particular to its
sport, such as the spread of results around the expected number. Rows must be in time order.
"""

from __future__ import annotations

import time
import warnings
from collections.abc import Iterator, Mapping, Sequence
from contextlib import contextmanager
from typing import Any, ClassVar, Final, NamedTuple, Protocol, Self, TypeAlias, runtime_checkable

import numpy as np
import pandas as pd
from joblib import parallel_config
from numpy.typing import ArrayLike, NDArray
from pydantic import BaseModel, ConfigDict
from scipy.optimize import minimize, minimize_scalar
from sklearn.base import BaseEstimator, ClassifierMixin
from sklearn.calibration import CalibratedClassifierCV
from sklearn.exceptions import ConvergenceWarning, FitFailedWarning
from sklearn.metrics import brier_score_loss
from sklearn.model_selection import GridSearchCV, ParameterGrid, RandomizedSearchCV, TimeSeriesSplit
from threadpoolctl import threadpool_limits
from tqdm import tqdm

from sports_core.model_lists import ModelSpec
from sports_core.settings import JobCount, get_logger

logger = get_logger(__name__)

CV_SPLITS: Final[int] = 5
"""How many times each setting is scored, each time on later games than it learned from."""
CLASSIFIER_SCORING: Final[str] = "neg_brier_score"
MEAN_SCORING: Final[str] = "neg_mean_squared_error"
CALIBRATION_SLICE_FRACTION: Final[float] = 0.2
"""Share of the training rows (after the fit slice) used to correct the models."""
SELECTION_SLICE_FRACTION: Final[float] = 0.2
"""Final share of the training rows, used to choose."""
CALIBRATION_METHODS: Final[tuple[str, ...]] = ("sigmoid", "isotonic")
RECALIBRATION_METHODS: Final[tuple[str, ...]] = ("identity", "linear")
"""The corrections a predicted number can get; on a tie the first (no correction) wins."""
SHRINKAGE_IDENTITY_THRESHOLD: Final[float] = 0.999
"""Shrinkage weights at or above this are treated as no shrinkage."""
ENSEMBLE_NAME: Final[str] = "Ensemble (XGB+LGBM+Cat)"
ENSEMBLE_MEMBERS: Final[tuple[str, ...]] = ("XGBoost", "LightGBM", "CatBoost")

Features: TypeAlias = pd.DataFrame
Labels: TypeAlias = "pd.Series[int]"
FloatArray: TypeAlias = NDArray[np.float64]
Search: TypeAlias = GridSearchCV | RandomizedSearchCV


class SearchSettings(BaseModel):
    """A project's own choices: its random seed and how many processors it may use."""

    model_config = ConfigDict(strict=True, frozen=True, extra="forbid")

    seed: int
    n_jobs: JobCount


# ---------------------------------------------------------------------------
# Trying the settings
# ---------------------------------------------------------------------------
class SelectionSplits(NamedTuple):
    """The training rows cut, in time order, into fit, calibration and selection slices."""

    x_fit: Features
    y_fit: Labels
    x_cal: Features
    y_cal: Labels
    x_sel: Features
    y_sel: Labels


def split_for_selection(x_train: Features, y_train: Labels) -> SelectionSplits:
    """Cut the training rows by position into fit / calibration / selection slices.

    Raises:
        ValueError: If a slice would be empty (too few training rows).
    """
    row_count = len(x_train)
    fit_end = int(row_count * (1 - CALIBRATION_SLICE_FRACTION - SELECTION_SLICE_FRACTION))
    calibration_end = int(row_count * (1 - SELECTION_SLICE_FRACTION))
    if not 0 < fit_end < calibration_end < row_count:
        raise ValueError(
            f"{row_count} training rows are too few for non-empty fit / calibration / "
            "selection slices"
        )
    return SelectionSplits(
        x_fit=x_train.iloc[:fit_end],
        y_fit=y_train.iloc[:fit_end],
        x_cal=x_train.iloc[fit_end:calibration_end],
        y_cal=y_train.iloc[fit_end:calibration_end],
        x_sel=x_train.iloc[calibration_end:],
        y_sel=y_train.iloc[calibration_end:],
    )


def make_search(
    spec: ModelSpec, cv: TimeSeriesSplit, scoring: str, settings: SearchSettings
) -> Search:
    """The full grid when ``spec`` sets no ``search_iterations``, otherwise seeded random draws."""
    if spec.search_iterations is None:
        return GridSearchCV(
            spec.estimator, spec.parameter_space, scoring=scoring, cv=cv, n_jobs=settings.n_jobs
        )
    return RandomizedSearchCV(
        spec.estimator,
        spec.parameter_space,
        n_iter=spec.search_iterations,
        scoring=scoring,
        cv=cv,
        n_jobs=settings.n_jobs,
        random_state=settings.seed,
    )


@contextmanager
def cpu_cap(n_jobs: int) -> Iterator[None]:
    """Keep a search within ``n_jobs`` processors.

    HistGradientBoosting has no ``n_jobs``: it starts an OpenMP thread per core here and, by
    joblib's default, several in each worker process. On these small tables the extra threads
    mostly wait for each other. A worker now gets one, and this process at most ``n_jobs``; the
    fitted models do not depend on the number of threads.
    """
    limit = None if n_jobs == -1 else n_jobs
    with (
        threadpool_limits(limits=limit, user_api="openmp"),
        parallel_config("loky", inner_max_num_threads=1),
    ):
        yield


def search_fit_count(spec: ModelSpec, cv_splits: int = CV_SPLITS) -> int:
    """Model fits one family's search runs: its candidate settings times the folds."""
    return (spec.search_iterations or len(ParameterGrid(spec.parameter_space))) * cv_splits


def run_searches(
    registry: Mapping[str, ModelSpec],
    x_fit: Features,
    y_fit: Labels,
    scoring: str,
    settings: SearchSettings,
    show_progress: bool = False,
) -> dict[str, Search]:
    """Try every family's settings on the fit slice.

    Two expected warnings are silenced here only. The MLP's stopping rule usually ends training
    before ``max_iter`` (``ConvergenceWarning``). A setting that cannot be fit on a fold scores
    NaN and is never chosen (``FitFailedWarning`` and the search's "non-finite" warning), for
    example LDA's eigen solver when a column is constant in the earliest fold; those are logged.

    The progress bar moves once per family, because a family's own fits run in parallel.
    """
    cv = TimeSeriesSplit(n_splits=CV_SPLITS)
    searches: dict[str, Search] = {}
    progress = tqdm(registry.items(), total=len(registry), unit="model", disable=not show_progress)
    for name, spec in progress:
        progress.set_postfix_str(f"searching {name} ({search_fit_count(spec)} fits)")
        started = time.time()
        search = make_search(spec, cv, scoring, settings)
        with cpu_cap(settings.n_jobs), warnings.catch_warnings():
            warnings.simplefilter("ignore", category=ConvergenceWarning)
            warnings.simplefilter("ignore", category=FitFailedWarning)
            warnings.filterwarnings(
                "ignore", message="One or more of the test scores are non-finite"
            )
            search.fit(x_fit, y_fit)
        failed = int(np.isnan(np.asarray(search.cv_results_["mean_test_score"], dtype=float)).sum())
        if failed:
            logger.info("  %s: %d setting(s) could not be fit on every fold; skipped", name, failed)
        logger.info(
            "  %s: cross-validated error %.5f in %.0fs",
            name,
            -search.best_score_,
            time.time() - started,
        )
        searches[name] = search
    return searches


# ---------------------------------------------------------------------------
# Blending and pulling toward the average (chances and numbers alike)
# ---------------------------------------------------------------------------
def optimize_ensemble_weights(predictions: Sequence[ArrayLike], actual: ArrayLike) -> FloatArray:
    """Weights (none negative, adding up to 1) with the smallest squared error of the blend.

    For chances that error is the Brier score. Falls back to equal weights, with a warning, if the
    optimiser does not converge.
    """
    matrix = np.column_stack([np.asarray(member) for member in predictions])
    outcomes = np.asarray(actual, dtype=float)
    member_count = matrix.shape[1]
    equal_weights = np.full(member_count, 1 / member_count)
    solution = minimize(
        lambda weights: np.mean((matrix @ weights - outcomes) ** 2),
        equal_weights,
        method="SLSQP",
        bounds=[(0.0, 1.0)] * member_count,
        constraints={"type": "eq", "fun": lambda weights: weights.sum() - 1.0},
    )
    if not solution.success:
        logger.warning(
            "ensemble weights did not converge (%s); using equal weights", solution.message
        )
        return equal_weights
    weights: FloatArray = solution.x
    return weights


def optimize_shrinkage(predictions: ArrayLike, actual: ArrayLike, average: float) -> float:
    """The weight ``w`` in [0, 1] with the smallest squared error of ``w*p + (1-w)*average``."""
    predicted = np.asarray(predictions, dtype=float)
    outcomes = np.asarray(actual, dtype=float)
    solution = minimize_scalar(
        lambda weight: np.mean((weight * predicted + (1 - weight) * average - outcomes) ** 2),
        bounds=(0.0, 1.0),
        method="bounded",
    )
    return float(solution.x)


# ---------------------------------------------------------------------------
# Who wins? Models of a chance
# ---------------------------------------------------------------------------
@runtime_checkable
class ProbabilityModel(Protocol):
    """Anything that returns ``(n, 2)`` class probabilities."""

    def predict_proba(self, features: Features) -> FloatArray:
        """Probabilities of (away win, home win) for each row."""
        ...


def home_win_probability(model: ProbabilityModel, features: Features) -> FloatArray:
    """The model's home-win probability for each row."""
    probabilities: FloatArray = model.predict_proba(features)[:, 1]
    return probabilities


class _FittedClassifier(ClassifierMixin, BaseEstimator):  # type: ignore[misc]  # sklearn is untyped
    """What the two wrappers below share: nothing left to fit, and a yes/no call."""

    decision_threshold: ClassVar[float] = 0.5
    """A home win is called at or above this chance; a project can set its own in a subclass."""

    def fit(self, features: Features, labels: Labels | None = None) -> Self:
        """Mark the wrapper fitted; the models inside already are."""
        self.classes_ = np.array([0, 1])
        return self

    def predict_proba(self, features: Features) -> FloatArray:
        """Probabilities of (away win, home win) for each row."""
        raise NotImplementedError

    def predict(self, features: Features) -> NDArray[np.int64]:
        """Home win (1) when its probability reaches ``decision_threshold``."""
        calls: NDArray[np.int64] = (
            self.predict_proba(features)[:, 1] >= self.decision_threshold
        ).astype(int)
        return calls


class ProbabilityEnsemble(_FittedClassifier):
    """Weighted average of already-fitted models' chances (``weights=None``: a plain average).

    Every member is calibrated, so the blend stays calibrated while its variance shrinks.
    """

    def __init__(
        self,
        members: Sequence[ProbabilityModel] | None = None,
        weights: FloatArray | None = None,
    ) -> None:
        """Store the fitted members and their weights."""
        self.members = members
        self.weights = weights

    def predict_proba(self, features: Features) -> FloatArray:
        """Weighted average of the members' class probabilities.

        Raises:
            ValueError: If the ensemble has no members.
        """
        members = list(self.members or [])
        if not members:
            raise ValueError("ProbabilityEnsemble has no members")
        stacked = np.stack([member.predict_proba(features) for member in members])  # (M, n, 2)
        weights = (
            np.full(len(members), 1 / len(members), dtype=np.float64)
            if self.weights is None
            else np.asarray(self.weights, dtype=np.float64)
        )
        return np.asarray(np.tensordot(weights, stacked, axes=(0, 0)), dtype=np.float64)


class ShrinkageWrapper(_FittedClassifier):
    """Pulls a model's home-win chance toward how often home teams win.

    ``p' = weight * p + (1 - weight) * base_rate``. A slightly overconfident model (common when
    results are hard to predict) scores better this way; ``weight = 1`` changes nothing.
    """

    def __init__(
        self, model: ProbabilityModel | None = None, weight: float = 1.0, base_rate: float = 0.5
    ) -> None:
        """Store the fitted model, the blend weight and the base rate to shrink toward."""
        self.model = model
        self.weight = weight
        self.base_rate = base_rate

    def predict_proba(self, features: Features) -> FloatArray:
        """Class probabilities after shrinkage.

        Raises:
            ValueError: If there is no model to wrap.
        """
        if self.model is None:
            raise ValueError("ShrinkageWrapper has no model to wrap")
        home = home_win_probability(self.model, features)
        home = self.weight * home + (1 - self.weight) * self.base_rate
        shrunk: FloatArray = np.column_stack([1 - home, home])
        return shrunk


class ModelSearchScore(BaseModel):
    """The best hyper-parameters found for a family and their cross-validated score."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    best_params: dict[str, object]
    best_cv_negative_brier: float


class ShrinkageFit(BaseModel):
    """Shrinkage weight fitted on the selection slice and the resulting Brier score."""

    model_config = ConfigDict(strict=True, frozen=True, extra="forbid")

    weight: float
    selection_brier: float


class ModelSearchResult(BaseModel):
    """Everything :func:`run_classifier_search` produces."""

    model_config = ConfigDict(frozen=True, extra="forbid", arbitrary_types_allowed=True)

    best_model_name: str
    """The model with the lowest deployed-form Brier on the selection slice."""
    best_estimator: object
    """The deployed winner: calibrated model or ensemble, shrunk when that helped."""
    search_scores: dict[str, ModelSearchScore]
    models: dict[str, object]
    """Calibrated models plus the ensemble, unshrunk (``model.estimator`` stays reachable)."""
    deployed_models: dict[str, object]
    shrinkage: dict[str, ShrinkageFit]
    test_brier: dict[str, float]
    """Deployed-form test Brier per model: an honest holdout score, never used to choose."""
    base_rate: float
    training_seconds: float


def calibrate_prefit(
    estimator: object, method: str, x_cal: Features, y_cal: Labels
) -> CalibratedClassifierCV:
    """Calibrate an already-fitted estimator on ``(x_cal, y_cal)`` without refitting it.

    The single place calibration is built. It still uses ``cv="prefit"``, deprecated in
    scikit-learn 1.6 and removed in 1.8 (the warning is silenced here only). Its
    replacement, ``CalibratedClassifierCV(FrozenEstimator(estimator))``, fits the sigmoid
    to a marginally different optimum (XGBoost's calibrated probabilities move by up to 7e-8,
    checked 2026-09-27), so it is not adopted yet to keep every recorded result reproducible;
    switch here before upgrading to 1.8.
    """
    with warnings.catch_warnings():
        warnings.filterwarnings("ignore", message=".*cv='prefit'.*deprecated", category=UserWarning)
        calibrated: CalibratedClassifierCV = CalibratedClassifierCV(
            estimator, method=method, cv="prefit"
        ).fit(x_cal, y_cal)
    return calibrated


def calibrate_best_estimators(
    searches: Mapping[str, Search], splits: SelectionSplits
) -> dict[str, CalibratedClassifierCV]:
    """Keep each best estimator's better calibration (sigmoid or isotonic).

    The searches' ``best_estimator_`` is already refitted on the whole fit slice, so it is
    calibrated as it is. Calibrators are fit on the calibration slice and compared on the
    selection slice.

    Raises:
        ValueError: If no calibration of a model scores a finite selection Brier.
    """
    models: dict[str, CalibratedClassifierCV] = {}
    for name, search in searches.items():
        best_calibrated, best_brier = None, np.inf
        for method in CALIBRATION_METHODS:
            calibrated = calibrate_prefit(
                search.best_estimator_, method, splits.x_cal, splits.y_cal
            )
            brier = brier_score_loss(splits.y_sel, home_win_probability(calibrated, splits.x_sel))
            if brier < best_brier:
                best_calibrated, best_brier = calibrated, brier
        if best_calibrated is None:
            raise ValueError(f"no calibration of {name} gave a finite selection Brier")
        models[name] = best_calibrated
    return models


def weighted_booster_ensemble(
    models: Mapping[str, ProbabilityModel],
    splits: SelectionSplits,
    ensemble_type: type[ProbabilityEnsemble] = ProbabilityEnsemble,
) -> ProbabilityEnsemble | None:
    """Brier-weighted blend of the calibrated boosters (``None`` if fewer than two)."""
    members = [models[name] for name in ENSEMBLE_MEMBERS if name in models]
    if len(members) < 2:
        return None
    weights = optimize_ensemble_weights(
        [home_win_probability(member, splits.x_sel) for member in members], splits.y_sel
    )
    return ensemble_type(members, weights).fit(splits.x_sel, splits.y_sel)


def fit_shrinkage(
    models: Mapping[str, ProbabilityModel], splits: SelectionSplits, base_rate: float
) -> dict[str, ShrinkageFit]:
    """Per-model shrinkage weight fitted on the selection slice (never the test set)."""
    fits: dict[str, ShrinkageFit] = {}
    for name, model in models.items():
        probabilities = home_win_probability(model, splits.x_sel)
        weight = optimize_shrinkage(probabilities, splits.y_sel, base_rate)
        shrunk = weight * probabilities + (1 - weight) * base_rate
        fits[name] = ShrinkageFit(
            weight=weight, selection_brier=float(brier_score_loss(splits.y_sel, shrunk))
        )
    return fits


def deploy_with_shrinkage(
    models: Mapping[str, ProbabilityModel],
    shrinkage: Mapping[str, ShrinkageFit],
    base_rate: float,
    splits: SelectionSplits,
    shrunk_type: type[ShrinkageWrapper] = ShrinkageWrapper,
) -> dict[str, ProbabilityModel]:
    """Wrap each model in its shrinkage unless the fitted weight is effectively 1."""
    return {
        name: (
            shrunk_type(model, shrinkage[name].weight, base_rate).fit(splits.x_sel, splits.y_sel)
            if shrinkage[name].weight < SHRINKAGE_IDENTITY_THRESHOLD
            else model
        )
        for name, model in models.items()
    }


def run_classifier_search(
    x_train: Features,
    x_test: Features,
    y_train: Labels,
    y_test: Labels,
    registry: Mapping[str, ModelSpec],
    settings: SearchSettings,
    show_progress: bool = True,
    ensemble_type: type[ProbabilityEnsemble] = ProbabilityEnsemble,
    shrunk_type: type[ShrinkageWrapper] = ShrinkageWrapper,
) -> ModelSearchResult:
    """Search, calibrate, blend and shrink every model; pick the best on the selection slice.

    The selection slice also chose each model's calibration and shrinkage, so the test set never
    influences any choice and every ``test_brier`` is an honest holdout score. The slice is small
    (~20% of the training rows), so close runners-up can swap places on different data.

    Args:
        x_train: Training features, in time order, with no missing values.
        x_test: Holdout features.
        y_train: Training labels (1 = home win) aligned to ``x_train``.
        y_test: Holdout labels aligned to ``x_test``.
        registry: Model families to search.
        settings: The project's seed and processor cap.
        show_progress: Show a bar counting the model families searched so far.
        ensemble_type: The project's blend class (its own decision threshold).
        shrunk_type: The project's shrinkage class (its own decision threshold).
    """
    started_at = time.time()
    base_rate = float(np.asarray(y_train).mean())
    splits = split_for_selection(x_train, y_train)
    searches = run_searches(
        registry, splits.x_fit, splits.y_fit, CLASSIFIER_SCORING, settings, show_progress
    )
    models: dict[str, ProbabilityModel] = dict(calibrate_best_estimators(searches, splits))
    ensemble = weighted_booster_ensemble(models, splits, ensemble_type)
    if ensemble is not None:
        models[ENSEMBLE_NAME] = ensemble
    shrinkage = fit_shrinkage(models, splits, base_rate)
    deployed = deploy_with_shrinkage(models, shrinkage, base_rate, splits, shrunk_type)
    best_model_name = min(shrinkage, key=lambda name: shrinkage[name].selection_brier)
    return ModelSearchResult(
        best_model_name=best_model_name,
        best_estimator=deployed[best_model_name],
        search_scores={
            name: ModelSearchScore(
                best_params=dict(search.best_params_),
                best_cv_negative_brier=float(search.best_score_),
            )
            for name, search in searches.items()
        },
        models=dict(models),
        deployed_models=dict(deployed),
        shrinkage=shrinkage,
        test_brier={
            name: float(brier_score_loss(y_test, home_win_probability(model, x_test)))
            for name, model in deployed.items()
        },
        base_rate=base_rate,
        training_seconds=time.time() - started_at,
    )


# ---------------------------------------------------------------------------
# How many? Models of a number
# ---------------------------------------------------------------------------
@runtime_checkable
class MeanModel(Protocol):
    """Anything fitted that predicts an expected number per row (a regressor or a wrapper)."""

    def predict(self, features: Features) -> ArrayLike:
        """The expected number for each row."""
        ...


class _FittedMean:
    """What the three wrappers below share: nothing left to fit, and a lowest allowed value."""

    minimum: ClassVar[float] = -np.inf
    """The lowest number predicted. A project that counts something sets its own in a subclass."""

    def fit(self, features: Features, actual: ArrayLike | None = None) -> Self:
        """Nothing to fit: the models inside already are."""
        return self

    def _at_least_minimum(self, means: ArrayLike) -> FloatArray:
        return np.maximum(np.asarray(means, dtype=np.float64), self.minimum)


class RecalibratedMean(_FittedMean):
    """``intercept + slope * model.predict(x)``; unchanged when slope is 1 and intercept 0."""

    def __init__(self, model: MeanModel, intercept: float = 0.0, slope: float = 1.0) -> None:
        """Wrap a fitted regressor with a straight-line correction of its predictions."""
        self.model = model
        self.intercept = intercept
        self.slope = slope

    @property
    def estimator(self) -> MeanModel:
        """The wrapped fitted regressor (for its feature importances)."""
        return self.model

    def predict(self, features: Features) -> FloatArray:
        """Each row's expected number after the straight-line correction."""
        raw = np.asarray(self.model.predict(features), dtype=np.float64)
        return self._at_least_minimum(self.intercept + self.slope * raw)


class MeanEnsemble(_FittedMean):
    """Weighted average of already-fitted models' numbers."""

    def __init__(self, members: Sequence[MeanModel], weights: FloatArray) -> None:
        """Store the fitted members and their weights."""
        self.members = list(members)
        self.weights = np.asarray(weights, dtype=np.float64)

    def predict(self, features: Features) -> FloatArray:
        """The members' numbers, weighted by ``weights``."""
        stacked = np.column_stack(
            [np.asarray(member.predict(features), dtype=np.float64) for member in self.members]
        )
        return self._at_least_minimum(stacked @ self.weights)


class ShrunkMean(_FittedMean):
    """``weight * prediction + (1 - weight) * training_mean``: pulled toward the average."""

    def __init__(self, model: MeanModel, weight: float, training_mean: float) -> None:
        """Wrap a fitted model with its blend weight toward the training mean."""
        self.model = model
        self.weight = weight
        self.training_mean = training_mean

    def predict(self, features: Features) -> FloatArray:
        """Each row's expected number pulled toward ``training_mean``."""
        raw = np.asarray(self.model.predict(features), dtype=np.float64)
        return self._at_least_minimum(self.weight * raw + (1 - self.weight) * self.training_mean)


class MeanTypes(NamedTuple):
    """The three wrappers a search builds; a project passes its own to set a lowest value."""

    recalibrated: type[RecalibratedMean] = RecalibratedMean
    ensemble: type[MeanEnsemble] = MeanEnsemble
    shrunk: type[ShrunkMean] = ShrunkMean


def squared_error(actual: ArrayLike, means: ArrayLike) -> float:
    """Mean squared error of ``means`` as predictions of ``actual``."""
    difference = np.asarray(means, dtype=np.float64) - np.asarray(actual, dtype=np.float64)
    return float(np.mean(difference**2))


def recalibrate[Mean: RecalibratedMean](
    model: MeanModel, x_cal: Features, y_cal: ArrayLike, kind: type[Mean]
) -> Mean:
    """The least-squares straight line from the model's predictions to what really happened.

    No correction when every prediction is the same, because there is no line to fit.
    """
    raw = np.asarray(model.predict(x_cal), dtype=np.float64)
    if np.ptp(raw) == 0:
        return kind(model)
    slope, intercept = np.polyfit(raw, np.asarray(y_cal, dtype=np.float64), 1)
    return kind(model, float(intercept), float(slope))


def choose_recalibration[Mean: RecalibratedMean](
    searches: Mapping[str, Search], splits: SelectionSplits, kind: type[Mean]
) -> tuple[dict[str, Mean], dict[str, str]]:
    """Keep each best estimator's better correction (none or a line) on the selection slice.

    Returns:
        Each family's chosen model, and the name of the correction it got.
    """
    models: dict[str, Mean] = {}
    methods: dict[str, str] = {}
    for name, search in searches.items():
        candidates = {
            "identity": kind(search.best_estimator_),
            "linear": recalibrate(search.best_estimator_, splits.x_cal, splits.y_cal, kind),
        }
        errors = {
            method: squared_error(splits.y_sel, model.predict(splits.x_sel))
            for method, model in candidates.items()
        }
        methods[name] = min(RECALIBRATION_METHODS, key=lambda method: errors[method])
        models[name] = candidates[methods[name]]
    return models, methods


def weighted_booster_mean[Blend: MeanEnsemble](
    models: Mapping[str, MeanModel], x_cal: Features, y_cal: ArrayLike, kind: type[Blend]
) -> Blend | None:
    """Squared-error-weighted blend of the boosters (``None`` if fewer than two).

    The weights are fitted on the calibration slice, so the selection slice that picks the winner
    never sees a fitted weight (unlike :func:`weighted_booster_ensemble`, which fits them on the
    selection slice).
    """
    members = [models[name] for name in ENSEMBLE_MEMBERS if name in models]
    if len(members) < 2:
        return None
    return kind(
        members, optimize_ensemble_weights([member.predict(x_cal) for member in members], y_cal)
    )


class ShrunkFit(NamedTuple):
    """A model of a number, pulled toward the average when that helped."""

    model: MeanModel
    weight: float


def shrink_mean(
    model: MeanModel, training_mean: float, splits: SelectionSplits, kind: type[ShrunkMean]
) -> ShrunkFit:
    """Pull ``model`` toward the training mean when that lowers the selection slice's error."""
    weight = optimize_shrinkage(model.predict(splits.x_sel), splits.y_sel, training_mean)
    if weight >= SHRINKAGE_IDENTITY_THRESHOLD:
        return ShrunkFit(model, weight)
    return ShrunkFit(kind(model, weight, training_mean), weight)


class MeanSearch(NamedTuple):
    """Everything :func:`search_means` produces; a project adds its distribution to it."""

    searches: dict[str, Search]
    models: dict[str, MeanModel]
    """Each family's corrected model, and the blend, before shrinkage."""
    recalibration: dict[str, str]
    """The correction each model got (``weighted blend`` for the blend)."""
    shrunk: dict[str, ShrunkFit]
    training_mean: float
    splits: SelectionSplits

    def held_out(self) -> tuple[Features, NDArray[Any]]:
        """The calibration and selection rows and results, which no family learned from."""
        splits = self.splits
        return (
            pd.concat([splits.x_cal, splits.x_sel]),
            np.concatenate([np.asarray(splits.y_cal), np.asarray(splits.y_sel)]),
        )


def search_means(
    x_train: Features,
    y_train: Labels,
    registry: Mapping[str, ModelSpec],
    settings: SearchSettings,
    types: MeanTypes,
    show_progress: bool = True,
) -> MeanSearch:
    """Search, correct, blend and shrink every model of a number.

    Args:
        x_train: Training features, in time order, with no missing values.
        y_train: The numbers to predict, aligned to ``x_train``.
        registry: Model families to search.
        settings: The project's seed and processor cap.
        types: The project's wrappers (its lowest allowed value).
        show_progress: Show a bar counting the model families searched so far.
    """
    training_mean = float(np.asarray(y_train, dtype=np.float64).mean())
    splits = split_for_selection(x_train, y_train)
    searches = run_searches(
        registry, splits.x_fit, splits.y_fit, MEAN_SCORING, settings, show_progress
    )
    corrected, methods = choose_recalibration(searches, splits, types.recalibrated)
    models: dict[str, MeanModel] = dict(corrected)
    blend = weighted_booster_mean(corrected, splits.x_cal, splits.y_cal, types.ensemble)
    if blend is not None:
        models[ENSEMBLE_NAME], methods[ENSEMBLE_NAME] = blend, "weighted blend"
    shrunk = {
        name: shrink_mean(model, training_mean, splits, types.shrunk)
        for name, model in models.items()
    }
    return MeanSearch(searches, models, methods, shrunk, training_mean, splits)
