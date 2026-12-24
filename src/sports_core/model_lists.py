"""Every model the projects search, with the settings (hyper-parameters) tried for each.

In plain words: the menu. Each entry names a kind of model, the settings worth trying, and how
many combinations to try. Change a list here and every project that uses it changes with it.

Four lists, one per kind of question:

* :func:`classifier_models`: who wins? A chance between 0 and 1 (MLB and NBA home wins).
* :func:`count_models`: how many? A count per player or pitcher (MLB strikeouts, NBA props).
* :func:`total_models`: how many runs in the game? A count, searched more widely (MLB totals).
* :func:`margin_models`: by how much? A number that can be negative (MLB spread).

``seed`` fixes the random choices, so the same data always gives the same models. A saved search
is tied to its list by :func:`specs_fingerprint`: any edit to a list, even a reordering, means
the searches saved with that list no longer match and run again.
"""

from __future__ import annotations

import hashlib
from collections.abc import Mapping
from typing import TypeAlias

from catboost import CatBoostClassifier, CatBoostRegressor
from lightgbm import LGBMClassifier, LGBMRegressor
from pydantic import BaseModel, ConfigDict, PositiveInt
from sklearn.discriminant_analysis import LinearDiscriminantAnalysis
from sklearn.ensemble import (
    AdaBoostClassifier,
    GradientBoostingClassifier,
    HistGradientBoostingClassifier,
    HistGradientBoostingRegressor,
    RandomForestClassifier,
    RandomForestRegressor,
)
from sklearn.linear_model import ElasticNet, LogisticRegression, PoissonRegressor, Ridge
from sklearn.neural_network import MLPClassifier, MLPRegressor
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.tree import DecisionTreeClassifier
from xgboost import XGBClassifier, XGBRegressor

ParameterGrid: TypeAlias = dict[str, list[object]]


class ModelSpec(BaseModel):
    """One model family: an unfitted estimator, its search space and search budget."""

    model_config = ConfigDict(frozen=True, extra="forbid", arbitrary_types_allowed=True)

    estimator: object
    parameter_space: ParameterGrid | list[ParameterGrid]
    search_iterations: PositiveInt | None
    """Randomised-search samples; ``None`` searches the full grid."""


def specs_fingerprint(specs: Mapping[str, ModelSpec], salt: str = "") -> str:
    """SHA-256 of the families, their estimators, search spaces and budgets.

    A saved search is reused only under the same fingerprint, so widening a search space or a
    budget runs the search again instead of quietly loading the old one. ``salt`` keeps two
    model kinds with the same list apart. Python prints an XGBoost model without its last few
    fixed settings, so a change to only those goes unnoticed here. The formula stays as it is
    because earlier saved searches hold its result; the shared command checks every setting.
    """
    text = "|".join(
        f"{name}:{spec.estimator!r}:{spec.parameter_space!r}:{spec.search_iterations}"
        for name, spec in specs.items()
    )
    return hashlib.sha256(f"{salt}{text}".encode()).hexdigest()


def quick_models(specs: Mapping[str, ModelSpec], draws: int = 2) -> dict[str, ModelSpec]:
    """The same families with ``draws`` random settings each, to check that a search runs.

    Its results mean nothing and must never be saved as a real search.
    """
    return {
        name: spec.model_copy(update={"search_iterations": draws}) for name, spec in specs.items()
    }


# ---------------------------------------------------------------------------
# Who wins? (MLB and NBA home wins)
# ---------------------------------------------------------------------------
def _linear_classifiers(seed: int) -> dict[str, ModelSpec]:
    return {
        "LDA": ModelSpec(
            estimator=Pipeline(
                [("scaler", StandardScaler()), ("lda", LinearDiscriminantAnalysis())]
            ),
            parameter_space=[
                # the svd solver cannot shrink; only lsqr/eigen can
                {"lda__solver": ["svd"], "lda__shrinkage": [None]},
                # shrinkage is this family's only capacity control, and LDA generalises
                # best in the registry — give it room to shrink hard
                {
                    "lda__solver": ["lsqr", "eigen"],
                    "lda__shrinkage": [None, "auto", 0.1, 0.25, 0.5, 0.75],
                },
            ],
            search_iterations=None,
        ),
        # LDA winning says the surface is near-linear, but its only knob is shrinkage;
        # this gives the linear family a real L2 path and an L1 path that can drop
        # features. saga (elastic net) is far slower here for no measured gain.
        "Logistic": ModelSpec(
            estimator=Pipeline(
                [
                    ("scaler", StandardScaler()),
                    ("lr", LogisticRegression(max_iter=2000, random_state=seed)),
                ]
            ),
            parameter_space=[
                {
                    "lr__penalty": ["l2"],
                    "lr__solver": ["lbfgs"],
                    "lr__C": [0.0003, 0.001, 0.003, 0.01, 0.03, 0.1, 1.0],
                },
                {
                    "lr__penalty": ["l1"],
                    "lr__solver": ["liblinear"],
                    "lr__C": [0.003, 0.01, 0.03, 0.1, 1.0],
                },
            ],
            search_iterations=None,
        ),
    }


def _boosted_classifiers(seed: int) -> dict[str, ModelSpec]:
    return {
        "XGBoost": ModelSpec(
            estimator=XGBClassifier(
                objective="binary:logistic", eval_metric="logloss",
                random_state=seed, n_jobs=1, verbosity=0,
            ),
            parameter_space={
                "n_estimators": [200, 400, 800, 2000],
                "max_depth": [1, 2, 3, None],  # depth 1 = additive stumps
                "learning_rate": [0.001, 0.005, 0.01, 0.02, 0.03],
                "subsample": [0.5, 0.6, 0.7],
                "colsample_bytree": [0.3, 0.4, 0.5],
                "colsample_bylevel": [0.5, 0.7, 1.0],
                # ~13.5k rows: a leaf holding <100 games is fitting individual games
                "min_child_weight": [100, 200, 400],
                "reg_lambda": [50, 150, 400, 1000],
                "reg_alpha": [0, 1, 10],
                # minimum loss reduction to split: refuses marginal splits outright
                "gamma": [0, 0.5, 2.0],
            },
            search_iterations=60,
        ),
        "LightGBM": ModelSpec(
            estimator=LGBMClassifier(
                objective="binary", random_state=seed, verbose=-1, n_jobs=1, subsample_freq=1
            ),
            parameter_space={
                "n_estimators": [200, 400, 800, 2000],
                "num_leaves": [3, 5, 7, 15],  # 63 leaves on this little signal memorises
                "max_depth": [2, 3, -1],
                "learning_rate": [0.005, 0.01, 0.02],
                "subsample": [0.5, 0.6, 0.7],
                "colsample_bytree": [0.3, 0.4, 0.5],
                "min_child_samples": [200, 400, 800],
                "reg_lambda": [50, 150, 400, 1000],
                "reg_alpha": [0, 1, 10],
                "min_split_gain": [0.0, 0.5, 2.0],  # LightGBM's gamma
                # pulls leaf values toward their parent: shrinks exactly the
                # small-sample leaves early-season features produce
                "path_smoothing": [0.0, 1.0, 10.0],
                "extra_trees": [False, True],
            },
            search_iterations=60,
        ),
        "CatBoost": ModelSpec(
            estimator=CatBoostClassifier(
                loss_function="Logloss", eval_metric="Logloss", verbose=False,
                random_seed=seed, thread_count=1, bootstrap_type="Bernoulli",
                allow_writing_files=False,
            ),
            parameter_space={
                "iterations": [200, 400, 800],
                "depth": [1, 2, 3, 4],
                "learning_rate": [0.005, 0.01, 0.02],
                "l2_leaf_reg": [10, 30, 100, 300],
                "random_strength": [1.0, 5.0, 20.0],  # split-score noise
                "rsm": [0.3, 0.4, 0.5],
                "subsample": [0.5, 0.7],  # needs the Bernoulli bootstrap
                "border_count": [32, 64, 128],  # feature discretisation
                "leaf_estimation_iterations": [1, 5],
            },
            search_iterations=50,
        ),
    }  # fmt: skip


def _tree_classifiers(seed: int) -> dict[str, ModelSpec]:
    return {
        "Random Forest": ModelSpec(
            estimator=RandomForestClassifier(random_state=seed, n_jobs=1),
            parameter_space={
                "n_estimators": [300, 500, 1000, 2000],
                # unlimited depth grew pure leaves: train Brier 0.2253, worst test Brier
                "max_depth": [3, 4, 6, 8, 10, 20],
                "min_samples_leaf": [50, 100, 200, 400],
                "min_samples_split": [20, 50, 100],
                "max_features": ["sqrt", 0.2, 0.3, 0.5],
                "max_samples": [0.5, 0.7, 0.9],
                "ccp_alpha": [0.0, 1e-5, 1e-4],
                "criterion": ["gini", "log_loss"],  # log_loss splits on the scored metric
            },
            search_iterations=40,
        ),
        "Gradient Boosting": ModelSpec(
            estimator=GradientBoostingClassifier(random_state=seed),
            parameter_space={
                "n_estimators": [200, 400, 800, 2000],
                "learning_rate": [0.001, 0.005, 0.01, 0.02],
                "max_depth": [1, 2, 5, 10, 20, 40],
                "subsample": [0.5, 0.6, 0.8],
                "min_samples_leaf": [50, 100, 200, 400],
                "min_samples_split": [20, 50, 100],
                "max_features": ["sqrt", 0.3, 0.5],
                "ccp_alpha": [0.0, 1e-5, 1e-4],
            },
            search_iterations=40,
        ),
        "HistGradientBoosting": ModelSpec(
            # early_stopping='auto' would switch on above 10,000 rows with a random
            # validation slice; the other boosters have no internal stopping either
            estimator=HistGradientBoostingClassifier(random_state=seed, early_stopping=False),
            parameter_space={
                "learning_rate": [0.001, 0.005, 0.01, 0.02],
                "max_iter": [200, 400, 800, 2000],
                "max_leaf_nodes": [3, 7, 15, 20],
                "max_depth": [2, 3, None],
                "l2_regularization": [10.0, 50.0, 150.0, 500.0],
                "min_samples_leaf": [100, 200, 400, 800],
                "max_features": [0.3, 0.5, 1.0],
                "max_bins": [32, 64, 255],  # coarser bins = fewer candidate splits
            },
            search_iterations=40,
        ),
        # AdaBoost (SAMME) reweights the games it gets wrong, and on a near coin-flip
        # target most of those are noise; small learning rates and shallow trees with
        # large leaves keep it from chasing them. Its raw probabilities are weighted vote
        # shares, not calibrated probabilities (on the V2 features they are too extreme:
        # test Brier 0.2450 raw vs 0.2439 calibrated), which calibration corrects.
        "AdaBoost": ModelSpec(
            # AdaBoost seeds every tree from its own random_state, so the tree needs none
            estimator=AdaBoostClassifier(
                estimator=DecisionTreeClassifier(max_depth=1), random_state=seed
            ),
            parameter_space={
                "n_estimators": [50, 100, 200, 400, 800],
                "learning_rate": [0.01, 0.03, 0.1, 0.3, 1.0],
                "estimator__max_depth": [1, 2, 3],  # depth 1 = additive stumps
                "estimator__min_samples_leaf": [50, 100, 200, 400],
            },
            search_iterations=30,
        ),
    }


def _neural_classifiers(seed: int) -> dict[str, ModelSpec]:
    # A small MLP ties the linear models (0.2431 vs Logistic's 0.2430 on the temporal
    # holdout) at ~30x the fit cost: a check on "this target is basically linear".
    #   * Architectures stay small — a 100-unit layer has more parameters than the
    #     problem has signal; 32 units is the ceiling.
    #   * alpha tops out at 5: 0.1 -> 0.2441, 1 -> 0.2433, 10 -> 0.2482, >=100 -> the
    #     base rate (the penalty crushes the net to a constant).
    #   * early_stopping=True: training stops once validation *accuracy* has not
    #     improved by tol=1e-6 for 10 or 20 epochs (searched). The validation slice is a
    #     random 10% or 20% (searched) of each CV training fold — never the fold being
    #     scored, so nothing leaks into the CV score — but it mixes seasons and monitors
    #     accuracy rather than Brier, the metric everything else here optimises. max_iter
    #     is a ceiling the stopping rule reaches first (the ConvergenceWarning it could
    #     raise is silenced in :func:`sports_core.model_search.run_searches`).
    #   * Scaled inputs, so high-variance columns do not dominate.
    return {
        "MLP": ModelSpec(
            estimator=Pipeline(
                [
                    ("scaler", StandardScaler()),
                    (
                        "mlp",
                        MLPClassifier(
                            solver="adam", random_state=seed, early_stopping=True,
                            n_iter_no_change=10, tol=1e-6, max_iter=20000,
                        ),
                    ),
                ]
            ),
            parameter_space={
                "mlp__hidden_layer_sizes": [
                    (1,), (2,), (4,), (8,), (16,), (32,), (4, 2), (8, 4), (16, 8), (32, 16),
                ],
                "mlp__alpha": [0.03, 0.1, 0.3, 1.0, 2.0, 3.0, 5.0],
                "mlp__learning_rate_init": [0.0001, 0.0003, 0.001, 0.003, 0.01],
                "mlp__activation": ["relu", "tanh", "logistic"],
                "mlp__batch_size": [32, 64, 128, 256, 512],
                # patience and the size of the random validation slice early stopping uses
                "mlp__n_iter_no_change": [10, 20],
                "mlp__validation_fraction": [0.1, 0.2],
            },
            search_iterations=30,
        ),
    }  # fmt: skip


def classifier_models(seed: int) -> dict[str, ModelSpec]:
    """Ten kinds of win/lose model, in search order.

    Capacity budget
    ---------------
    Home-win prediction carries very little signal: the base rate scores ~0.2494 Brier
    and the best achievable in MLB is ~0.2440 — about 0.005 of skill in ~13.5k rows. Test
    Brier correlates with *train* Brier at r = -0.81 across families: every model that
    fit the training set harder generalised worse, and a plain LDA beat every boosted
    ensemble. So the boosters' depth stays mostly shallow (LightGBM/CatBoost/HGB at 1-4
    or their leaf caps; XGBoost at 1-3 or its default 6 via ``max_depth=None``), leaves
    must hold hundreds of games, and L2 starts where older spaces ended. Random Forest and
    Gradient Boosting also sample deep trees (``max_depth`` up to 20 and 40) but only with
    large leaves (``min_samples_leaf`` >= 50); AdaBoost boosts trees of depth 1-3 with the
    same leaf floor (widening it to 1600 trees and 25-game leaves scored no better
    and tripled the search time, 2026-10-06). On a temporal holdout the shallow spaces
    cut the train/test Brier gap ~3x while improving test Brier only ~0.0003 (about one
    standard error): the aim is stable, trustworthy selection; the remaining headroom
    (the market scores ~0.2402) lives in features, not hyper-parameters.

    Search budget
    -------------
    ``search_iterations`` scales with each space, since randomised search samples a
    fixed number of points however large the grid. Every booster space includes a
    "refuse the split" control (``gamma`` / ``min_split_gain`` / ``ccp_alpha``): on a
    target this weak the best decision is often not to split. Internal early stopping is
    off for every tree family, because scikit-learn draws its validation slice at random;
    only the MLP uses it (see :func:`_neural_classifiers` for the trade-off).
    """
    return {
        **_linear_classifiers(seed),
        **_boosted_classifiers(seed),
        **_tree_classifiers(seed),
        **_neural_classifiers(seed),
    }


# ---------------------------------------------------------------------------
# How many runs, and by how much? (MLB totals and spread: the widest search)
# ---------------------------------------------------------------------------
def _wide_ridge() -> ModelSpec:
    return ModelSpec(
        estimator=Pipeline([("scaler", StandardScaler()), ("ridge", Ridge())]),
        parameter_space={
            "ridge__alpha": [1.0, 3.0, 10.0, 30.0, 100.0, 300.0, 1000.0, 3000.0, 10000.0]
        },
        search_iterations=None,
    )


def _wide_boosters(
    seed: int, xgboost: XGBRegressor, min_child_weight: list[object], lightgbm_objective: str
) -> dict[str, ModelSpec]:
    return {
        "XGBoost": ModelSpec(
            estimator=xgboost,
            parameter_space={
                "n_estimators": [200, 400, 800, 1200, 2000, 3000],
                "max_depth": [1, 2, 3, 4, 5],
                "learning_rate": [0.003, 0.005, 0.01, 0.02, 0.03, 0.05],
                "subsample": [0.4, 0.5, 0.6, 0.7, 0.8, 0.9],
                "colsample_bytree": [0.2, 0.3, 0.4, 0.5, 0.6, 0.8],
                "min_child_weight": min_child_weight,
                "reg_lambda": [10, 25, 50, 100, 250, 500, 1000],
                "reg_alpha": [0, 0.1, 0.5, 1, 5, 10, 25],
                "gamma": [0, 0.1, 0.5, 1, 2, 5],
            },
            search_iterations=150,
        ),
        "LightGBM": ModelSpec(
            estimator=LGBMRegressor(
                objective=lightgbm_objective, random_state=seed, verbose=-1, n_jobs=1,
                subsample_freq=1,
            ),
            parameter_space={
                "n_estimators": [200, 400, 800, 1200, 2000, 3000],
                "num_leaves": [2, 3, 5, 7, 10, 15, 20, 31],
                "max_depth": [-1, 2, 3, 4, 5, 6],
                "learning_rate": [0.003, 0.005, 0.01, 0.02, 0.03, 0.05],
                "subsample": [0.4, 0.5, 0.6, 0.7, 0.8, 0.9],
                "colsample_bytree": [0.2, 0.3, 0.4, 0.5, 0.6, 0.8],
                "min_child_samples": [20, 40, 60, 100, 200, 400, 800],
                "reg_lambda": [1, 5, 10, 25, 50, 100, 250, 500],
                "reg_alpha": [0, 0.1, 0.5, 1, 5, 10, 25],
                "min_split_gain": [0, 0.1, 0.5, 1, 2, 5],
                "path_smoothing": [0, 0.1, 1, 5, 10, 25],
            },
            search_iterations=150,
        ),
        # squared error, not Poisson: CatBoost's Poisson loss starts every game at a mean of 1
        # and cannot boost from the average, so slow learning rates never reach ~9 runs
        "CatBoost": ModelSpec(
            estimator=CatBoostRegressor(
                loss_function="RMSE", verbose=False, random_seed=seed, thread_count=1,
                bootstrap_type="Bernoulli", allow_writing_files=False,
            ),
            parameter_space={
                "iterations": [200, 400, 800, 1200, 2000, 3000],
                "depth": [1, 2, 3, 4, 5, 6],
                "learning_rate": [0.003, 0.005, 0.01, 0.02, 0.03, 0.05, 0.1],
                "l2_leaf_reg": [1, 3, 5, 10, 20, 30, 50, 100],
                "random_strength": [0.1, 0.5, 1, 5, 10, 20],
                "rsm": [0.2, 0.3, 0.4, 0.5, 0.6, 0.8],
                "subsample": [0.4, 0.5, 0.6, 0.7, 0.8, 0.9],
            },
            search_iterations=150,
        ),
    }  # fmt: skip


def _wide_trees(seed: int, histogram_loss: str) -> dict[str, ModelSpec]:
    return {
        "Random Forest": ModelSpec(
            estimator=RandomForestRegressor(random_state=seed, n_jobs=1),
            parameter_space={
                "n_estimators": [300, 500, 800, 1200, 1600],
                "max_depth": [None, 3, 4, 6, 8, 10, 15, 20],
                "min_samples_leaf": [10, 25, 50, 75, 100, 200, 400],
                "min_samples_split": [20, 50, 100, 200, 400],
                "max_features": ["sqrt", 0.1, 0.2, 0.3, 0.5, 0.75, 1.0],
                "max_samples": [0.4, 0.5, 0.6, 0.7, 0.8, 0.9, None],
            },
            search_iterations=100,
        ),
        "HistGradientBoosting": ModelSpec(
            estimator=HistGradientBoostingRegressor(
                loss=histogram_loss, random_state=seed, early_stopping=False
            ),
            parameter_space={
                "learning_rate": [0.005, 0.01, 0.02, 0.03, 0.05, 0.1],
                "max_iter": [200, 400, 800, 1200, 2000],
                "max_leaf_nodes": [3, 5, 7, 10, 15, 20, 31],
                "max_depth": [1, 2, 3, 4, 5, None],
                "l2_regularization": [0, 0.1, 1, 10, 50, 150, 500],
                "min_samples_leaf": [10, 25, 50, 100, 200, 400, 800],
                "max_features": [0.3, 0.5, 0.7, 0.9, 1.0],
            },
            search_iterations=100,
        ),
    }


def _wide_neural(seed: int) -> dict[str, ModelSpec]:
    return {
        "MLP": ModelSpec(
            estimator=Pipeline(
                [
                    ("scaler", StandardScaler()),
                    (
                        "mlp",
                        MLPRegressor(
                            solver="adam", random_state=seed, early_stopping=True,
                            n_iter_no_change=10, tol=1e-6, max_iter=20000,
                        ),
                    ),
                ]
            ),
            parameter_space={
                "mlp__hidden_layer_sizes": [
                    (1,), (2,), (4,), (8,), (16,), (32,),
                    (4, 2), (8, 4), (16, 8), (32, 16),
                    (16, 8, 4),
                ],
                "mlp__alpha": [0.001, 0.01, 0.1, 0.3, 1, 3, 10, 30],
                "mlp__learning_rate_init": [
                    0.0001, 0.0003, 0.001, 0.003, 0.01
                ],
                "mlp__activation": ["relu", "tanh"],
                "mlp__batch_size": [32, 64, 128, 256, 512],
            },
            search_iterations=75,
        ),
    }  # fmt: skip


def total_models(seed: int) -> dict[str, ModelSpec]:
    """Eight kinds of model for a game's total runs, in search order.

    The classifiers' families as regressors: the linear reference (Ridge, and a Poisson GLM with a
    log link), XGBoost and LightGBM with a Poisson objective and CatBoost with squared error (its
    Poisson loss cannot boost from the average), Random Forest, histogram boosting with a Poisson
    loss, and a small MLP. LDA, logistic regression and AdaBoost have no counterpart here;
    gradient boosting is covered by the histogram version.
    """
    xgboost = XGBRegressor(
        objective="count:poisson", random_state=seed, n_jobs=1, verbosity=0, max_delta_step=0.7
    )
    return {
        # the totals surface is close to additive (each side's offense against the other's
        # pitching, the park and the weather), so the linear families are the reference
        "Ridge": _wide_ridge(),
        # a log link: effects multiply, as run environments do (a hitters' park inflates a
        # strong lineup's runs more than a weak one's)
        "Poisson GLM": ModelSpec(
            estimator=Pipeline(
                [("scaler", StandardScaler()), ("glm", PoissonRegressor(max_iter=3000))]
            ),
            parameter_space={"glm__alpha": [0.0003, 0.001, 0.003, 0.01, 0.03, 0.1, 0.3, 1.0]},
            search_iterations=None,
        ),
        **_wide_boosters(seed, xgboost, [100, 250, 500, 1000, 2000, 4000, 8000], "poisson"),
        **_wide_trees(seed, "poisson"),
        **_wide_neural(seed),
    }


def margin_models(seed: int) -> dict[str, ModelSpec]:
    """Eight kinds of model for the home team's winning margin, in search order.

    The totals list with squared-error objectives throughout (a margin can be negative, so there
    is no Poisson GLM or Poisson booster). Each game's hessian is then 1, so XGBoost's
    ``min_child_weight`` counts games.
    """
    xgboost = XGBRegressor(objective="reg:squarederror", random_state=seed, n_jobs=1, verbosity=0)
    return {
        "Ridge": _wide_ridge(),
        # the L1 part can drop inputs outright: most of them add little
        "Elastic Net": ModelSpec(
            estimator=Pipeline(
                [("scaler", StandardScaler()), ("enet", ElasticNet(max_iter=20000))]
            ),
            parameter_space={
                "enet__alpha": [0.003, 0.01, 0.03, 0.1, 0.3, 1.0],
                "enet__l1_ratio": [0.1, 0.5, 0.9],
            },
            search_iterations=None,
        ),
        **_wide_boosters(seed, xgboost, [20, 50, 100, 200, 400, 800], "regression"),
        **_wide_trees(seed, "squared_error"),
        **_wide_neural(seed),
    }


# ---------------------------------------------------------------------------
# How many? (MLB strikeouts and NBA player props)
# ---------------------------------------------------------------------------
def _count_linear() -> dict[str, ModelSpec]:
    return {
        "Ridge": ModelSpec(
            estimator=Pipeline([("scaler", StandardScaler()), ("ridge", Ridge())]),
            parameter_space={"ridge__alpha": [1.0, 10.0, 100.0, 300.0, 1000.0, 3000.0, 10000.0]},
            search_iterations=None,
        ),
        # a log link: a strikeout rate times the batters faced is a product, which a Poisson
        # GLM fits as a sum of logs
        "Poisson GLM": ModelSpec(
            estimator=Pipeline(
                [("scaler", StandardScaler()), ("glm", PoissonRegressor(max_iter=3000))]
            ),
            parameter_space={"glm__alpha": [0.0001, 0.0003, 0.001, 0.003, 0.01, 0.03, 0.1]},
            search_iterations=None,
        ),
    }


def _count_boosters(seed: int) -> dict[str, ModelSpec]:
    return {
        "XGBoost": ModelSpec(
            estimator=XGBRegressor(
                objective="count:poisson", random_state=seed, n_jobs=1, verbosity=0,
                max_delta_step=0.7,
            ),
            parameter_space={
                "n_estimators": [200, 400, 800, 1200, 2000],
                "max_depth": [1, 2, 3, 4],
                "learning_rate": [0.005, 0.01, 0.02, 0.03, 0.05],
                "subsample": [0.5, 0.6, 0.7, 0.8, 0.9],
                "colsample_bytree": [0.3, 0.4, 0.5, 0.6, 0.8],
                "min_child_weight": [100, 250, 500, 1000, 2000, 4000],
                "reg_lambda": [10, 25, 50, 100, 250, 500],
                "reg_alpha": [0, 0.1, 1, 5, 10],
                "gamma": [0, 0.1, 0.5, 1, 2],
            },
            search_iterations=40,
        ),
        "LightGBM": ModelSpec(
            estimator=LGBMRegressor(
                objective="poisson", random_state=seed, verbose=-1, n_jobs=1, subsample_freq=1
            ),
            parameter_space={
                "n_estimators": [200, 400, 800, 1200, 2000],
                "num_leaves": [2, 3, 5, 7, 10, 15, 31],
                "max_depth": [-1, 2, 3, 4, 5],
                "learning_rate": [0.005, 0.01, 0.02, 0.03, 0.05],
                "subsample": [0.5, 0.6, 0.7, 0.8, 0.9],
                "colsample_bytree": [0.3, 0.4, 0.5, 0.6, 0.8],
                "min_child_samples": [40, 100, 200, 400, 800],
                "reg_lambda": [1, 10, 25, 50, 100, 250],
                "reg_alpha": [0, 0.1, 1, 5, 10],
                "min_split_gain": [0, 0.1, 0.5, 1],
            },
            search_iterations=40,
        ),
        # squared error, not Poisson: CatBoost's Poisson loss starts every row at a mean of 1
        # and cannot boost from the average (see the totals list)
        "CatBoost": ModelSpec(
            estimator=CatBoostRegressor(
                loss_function="RMSE", verbose=False, random_seed=seed, thread_count=1,
                bootstrap_type="Bernoulli", allow_writing_files=False,
            ),
            parameter_space={
                "iterations": [200, 400, 800, 1200],
                "depth": [1, 2, 3, 4, 5],
                "learning_rate": [0.01, 0.02, 0.03, 0.05, 0.1],
                "l2_leaf_reg": [1, 3, 10, 30, 100],
                "random_strength": [0.1, 1, 5, 10],
                "rsm": [0.3, 0.5, 0.8],
                "subsample": [0.5, 0.7, 0.9],
            },
            search_iterations=25,
        ),
    }  # fmt: skip


def _count_trees(seed: int) -> dict[str, ModelSpec]:
    return {
        "Random Forest": ModelSpec(
            estimator=RandomForestRegressor(random_state=seed, n_jobs=1),
            parameter_space={
                "n_estimators": [300, 500, 800],
                "max_depth": [4, 6, 8, 10, 15],
                "min_samples_leaf": [25, 50, 100, 200, 400],
                "max_features": ["sqrt", 0.1, 0.2, 0.3, 0.5],
                "max_samples": [0.5, 0.7, 0.9],
            },
            search_iterations=20,
        ),
        "HistGradientBoosting": ModelSpec(
            estimator=HistGradientBoostingRegressor(
                loss="poisson", random_state=seed, early_stopping=False
            ),
            parameter_space={
                "learning_rate": [0.01, 0.02, 0.03, 0.05, 0.1],
                "max_iter": [200, 400, 800, 1200],
                "max_leaf_nodes": [3, 5, 7, 15, 31],
                "max_depth": [1, 2, 3, 4, None],
                "l2_regularization": [0, 1, 10, 50, 150],
                "min_samples_leaf": [25, 50, 100, 200, 400],
                "max_features": [0.3, 0.5, 0.7, 1.0],
            },
            search_iterations=30,
        ),
    }


def _count_neural(seed: int) -> dict[str, ModelSpec]:
    return {
        "MLP": ModelSpec(
            estimator=Pipeline(
                [
                    ("scaler", StandardScaler()),
                    (
                        "mlp",
                        MLPRegressor(
                            solver="adam", random_state=seed, early_stopping=True,
                            n_iter_no_change=10, tol=1e-6, max_iter=2000,
                        ),
                    ),
                ]
            ),
            parameter_space={
                "mlp__hidden_layer_sizes": [(4,), (8,), (16,), (32,), (8, 4), (16, 8), (32, 16)],
                "mlp__alpha": [0.01, 0.1, 1, 3, 10, 30],
                "mlp__learning_rate_init": [0.0003, 0.001, 0.003],
                "mlp__activation": ["relu", "tanh"],
                "mlp__batch_size": [128, 256, 512],
            },
            search_iterations=20,
        ),
    }  # fmt: skip


def count_models(seed: int) -> dict[str, ModelSpec]:
    """Eight kinds of model for a player's count in one game, in search order.

    The totals list's families with smaller search budgets: there are several times as many
    player-games as games, and the totals search spent most of its time on boosters that lost to
    a ridge.
    """
    return {
        **_count_linear(),
        **_count_boosters(seed),
        **_count_trees(seed),
        **_count_neural(seed),
    }
