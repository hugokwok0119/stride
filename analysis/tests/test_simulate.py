import math

import numpy as np
import pandas as pd
import pytest

from stride_analysis.adherence import adherence, block_coverage
from stride_analysis.kalman import EFFICIENCY_NOISE, LocalLinearTrend, band_scale
from stride_analysis.simulate import (
    athlete_runs,
    athlete_weeks,
    fit_noise,
    simulation_table,
    synthetic_export,
)


@pytest.fixture(scope="module")
def table() -> pd.DataFrame:
    return simulation_table().set_index(["scenario", "method", "ahead_days"])


def test_matched_constants_cover_80_percent(table: pd.DataFrame) -> None:
    assert 0.78 <= table.loc[("matched", "current", 0), "coverage"] <= 0.82
    assert 0.77 <= table.loc[("matched", "current", 84), "coverage"] <= 0.85


def test_understated_variance_is_found_and_repaired(table: pd.DataFrame) -> None:
    current = table.loc[("variance x2.2", "current", 0)]
    rescaled = table.loc[("variance x2.2", "rescaled", 0)]
    assert current["coverage"] < 0.66
    assert 0.75 <= rescaled["coverage"] <= 0.82
    assert rescaled["interval_score"] < current["interval_score"]
    assert rescaled["mae"] == pytest.approx(current["mae"], rel=1e-12)


def test_parameters_are_recovered() -> None:
    rng = np.random.default_rng(2)
    fits = [fit_noise(*athlete_runs(rng)) for _ in range(200)]
    assert 0.75 <= np.median([f.level / EFFICIENCY_NOISE.level for f in fits]) <= 1.25
    assert 0.75 <= np.median([f.noise / EFFICIENCY_NOISE.noise for f in fits]) <= 1.25
    wide = EFFICIENCY_NOISE.scaled(2.2)
    scales = []
    for _ in range(200):
        t, y = athlete_runs(rng, q=wide)
        scales.append(band_scale(LocalLinearTrend(t.tolist(), y.tolist())) ** 2)
    assert 1.98 <= np.median(scales) <= 2.42


def test_adherence_covers_the_true_chance() -> None:
    rng = np.random.default_rng(3)
    for p in (0.2, 0.4, 0.6, 0.8):
        hits = []
        # 20,000 per chance: at p = 0.2 the rate sits near 0.81, inside the noise of 400.
        for _ in range(20_000):
            band = adherence(athlete_weeks(rng, 26, p).tolist(), 7 * 26).band
            hits.append(band.low <= p <= band.high)
        assert np.mean(hits) >= 0.80, p
    inside = folds = 0
    for _ in range(400):
        c, _nominal = block_coverage(athlete_weeks(rng, p=None).tolist(), 7 * 180)
        assert c is not None
        inside, folds = inside + c.inside, folds + c.folds
    assert inside / folds >= 0.80


def test_same_seed_same_athletes() -> None:
    a, b = athlete_runs(np.random.default_rng(5)), athlete_runs(np.random.default_rng(5))
    assert np.array_equal(a[0], b[0]) and np.array_equal(a[1], b[1])
    c, d = (athlete_weeks(np.random.default_rng(5), p=None) for _ in range(2))
    assert np.array_equal(c, d)
    assert synthetic_export() == synthetic_export()


def test_synthetic_export_is_the_task_6_shape() -> None:
    export = synthetic_export()
    assert export["source"] == "synthetic" and export["engineBacktest"] is None
    assert export["activities"][0]["date"] == "2024-01-01T07:00:00.000Z"
    last = max(a["date"] for a in export["activities"])
    assert export["asOf"] == last[:10] + "T23:59:59.999Z"
    runs = [a for a in export["activities"] if a["kind"] == "run"]
    assert len(runs) == 36
    for a in runs:
        assert a["durationSeconds"] >= 900 and a["distanceMeters"] > 0 and a["avgHeartRate"] > 60
    _days, y = athlete_runs(np.random.default_rng(7))
    for a, yi in zip(runs, y, strict=True):
        eff = a["distanceMeters"] / (a["durationSeconds"] / 60) / (a["avgHeartRate"] - 60)
        assert math.isclose(eff, math.exp(yi), rel_tol=1e-12)
    strength = [a for a in export["activities"] if a["kind"] == "strength"]
    assert strength and all(a["distanceMeters"] is None for a in strength)
    assert all(a["avgHeartRate"] is None for a in strength)
