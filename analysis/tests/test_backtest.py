import math

import numpy as np
import pandas as pd

from stride_analysis.backtest import (
    MIN_TRAIN,
    coverage,
    engine_backtest,
    interval_score,
    walk_forward,
)


def synthetic_runs(n: int, seed: int = 7) -> tuple[np.ndarray, np.ndarray]:
    rng = np.random.default_rng(seed)
    t = np.cumsum(rng.integers(1, 5, n)).astype(float)
    eff = 0.5 + 0.0005 * t + rng.normal(0, 0.02, n)
    return t, eff


def test_coverage_of_the_2026_10_19_result() -> None:
    c = coverage([True] * 16 + [False] * 10)
    assert c is not None
    assert (c.inside, c.folds) == (16, 26)
    assert round(c.rate, 3) == 0.615
    assert (round(c.low, 3), round(c.high, 3)) == (0.425, 0.776)
    assert not c.consistent
    # The binomial test against 0.8 keeps p >= 0.10 from 18 to 24 of 26.
    for k, expected in [(16, False), (17, False), (18, True), (24, True), (25, False)]:
        ck = coverage([True] * k + [False] * (26 - k))
        assert ck is not None and ck.consistent is expected, k


def test_four_folds_give_no_metrics() -> None:
    t, eff = synthetic_runs(14)
    frame = walk_forward(t, eff)
    assert len(frame) == 4
    inside = (frame["low"] <= frame["actual"]) & (frame["actual"] <= frame["high"])
    assert coverage(list(inside)) is None
    result = engine_backtest(t, eff)
    assert result == {"folds": 4, "mae": None, "coverage80": None}


def test_engine_backtest_metrics() -> None:
    t, eff = synthetic_runs(30)
    result = engine_backtest(t, eff)
    frame = walk_forward(t, eff)
    assert result["folds"] == 30 - MIN_TRAIN
    assert math.isclose(result["mae"]["model"], (frame["model"] - frame["actual"]).abs().mean())
    assert set(result["mae"]) == {"model", "lastValue", "linear"}
    assert 0 <= result["coverage80"] <= 1


def test_interval_score_hand_case() -> None:
    scores = interval_score(np.array([0.5, 1.2]), 0.0, 1.0)
    assert np.allclose(scores, [1.0, 3.0])


def test_target_never_changes_its_own_forecast() -> None:
    t, eff = synthetic_runs(20)
    changed = eff.copy()
    changed[-1] += 0.3
    for rescale in (False, True):
        before = walk_forward(t, eff, rescale=rescale)
        after = walk_forward(t, changed, rescale=rescale)
        cols = ["model", "low", "high"]
        pd.testing.assert_frame_equal(before[cols], after[cols])


def test_rescale_keeps_the_centre() -> None:
    t, eff = synthetic_runs(20)
    plain = walk_forward(t, eff)
    scaled = walk_forward(t, eff, rescale=True)
    pd.testing.assert_series_equal(plain["model"], scaled["model"])
    assert not np.allclose(plain["high"], scaled["high"])


def test_ahead_days() -> None:
    t = np.arange(20) * 7.0
    eff = 0.5 + 0.001 * t
    frame = walk_forward(t, eff, ahead_days=28)
    # Origins whose last run is within 28 days of the end have no target and are dropped.
    assert len(frame) == 20 - MIN_TRAIN - 3
    assert (frame["gap_days"] == 28).all()


def test_input_is_sorted_by_day() -> None:
    t, eff = synthetic_runs(15)
    order = np.random.default_rng(1).permutation(15)
    pd.testing.assert_frame_equal(walk_forward(t[order], eff[order]), walk_forward(t, eff))
