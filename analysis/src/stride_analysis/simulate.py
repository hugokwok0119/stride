"""Synthetic athletes with known dynamics: checks the filter, band rescaling and adherence."""

import math
from datetime import UTC, datetime, timedelta

import numpy as np
import pandas as pd
from scipy.optimize import minimize_scalar

from stride_analysis.backtest import interval_score, walk_forward
from stride_analysis.kalman import EFFICIENCY_NOISE, SLOPE_DAMPING, LocalLinearTrend, Noise

# Slope to noise variance ratio of EFFICIENCY_NOISE; the recovery fit holds it fixed by design.
SLOPE_RATIO = EFFICIENCY_NOISE.slope / EFFICIENCY_NOISE.noise
SCENARIOS = {"matched": EFFICIENCY_NOISE, "variance x2.2": EFFICIENCY_NOISE.scaled(2.2)}


def athlete_runs(
    rng: np.random.Generator, n: int = 36, q: Noise = EFFICIENCY_NOISE
) -> tuple[np.ndarray, np.ndarray]:
    """Run days and log efficiency, stepping the true state one day at a time (the exact model)."""
    lapse = rng.random(n - 1) < 0.06
    gaps = np.where(lapse, rng.integers(60, 151, n - 1), 1 + rng.geometric(1 / 9, n - 1))
    days = np.concatenate([[0], np.cumsum(gaps)])
    level_shocks = rng.normal(0, math.sqrt(q.level), days[-1])
    slope_shocks = rng.normal(0, math.sqrt(q.slope), days[-1])
    level, slope = 0.6, rng.normal(0, math.sqrt(q.noise / 900))
    levels = [level]
    for dl, ds in zip(level_shocks, slope_shocks, strict=True):
        level += slope + dl
        slope = SLOPE_DAMPING * slope + ds
        levels.append(level)
    return days.astype(float), np.asarray(levels)[days] + rng.normal(0, math.sqrt(q.noise), n)


def athlete_weeks(rng: np.random.Generator, weeks: int = 180, p: float | None = 0.4) -> np.ndarray:
    """Session days, one mid-week per trained week; `p=None` is an on/off habit that starts on."""
    if p is not None:
        trained = rng.random(weeks) < p
    else:
        trained, on = np.zeros(weeks, dtype=bool), True
        for w in range(weeks):
            trained[w] = rng.random() < (0.75 if on else 0.08)
            on = rng.random() >= 0.07 if on else rng.random() < 0.12
    return 7 * np.flatnonzero(trained) + 3.5


def fit_noise(t, y) -> Noise:
    """Maximum likelihood noise with the slope ratio fixed; for the recovery check only."""

    def profile(log_ratio: float) -> tuple[float, float]:
        # With noise 1 every variance scales with the noise, so its estimate is the mean ratio r.
        trend = LocalLinearTrend(t, y, Noise(math.exp(log_ratio), SLOPE_RATIO, 1.0))
        miss, v = np.asarray(trend.innovations).T
        r = float(np.mean(miss**2 / v))
        return 0.5 * float(np.log(v).sum()) + 0.5 * len(v) * math.log(r), r

    bounds = (math.log(1e-4), math.log(2))
    best = minimize_scalar(lambda x: profile(x)[0], bounds=bounds, method="bounded")
    r = profile(best.x)[1]
    return Noise(math.exp(best.x) * r, SLOPE_RATIO * r, r)


def simulation_table(athletes: int = 400, seed: int = 1) -> pd.DataFrame:
    """Folds pooled over athletes for each scenario, method and horizon; filter on the constants."""
    rng = np.random.default_rng(seed)
    rows = []
    for scenario, q in SCENARIOS.items():
        frames: dict[tuple[str, int], list[pd.DataFrame]] = {
            (method, ahead): [] for method in ("current", "rescaled") for ahead in (0, 84)
        }
        for _ in range(athletes):
            t, y = athlete_runs(rng, q=q)
            for (method, ahead), parts in frames.items():
                parts.append(
                    walk_forward(t, np.exp(y), ahead_days=ahead, rescale=method == "rescaled")
                )
        for (method, ahead), parts in frames.items():
            f = pd.concat(parts)
            inside = (f["low"] <= f["actual"]) & (f["actual"] <= f["high"])
            score = interval_score(np.log(f["actual"]), np.log(f["low"]), np.log(f["high"]))
            rows.append(
                {
                    "scenario": scenario,
                    "method": method,
                    "ahead_days": ahead,
                    "coverage": float(inside.mean()),
                    "interval_score": float(score.mean()),
                    "mae": float((f["model"] - f["actual"]).abs().mean()),
                }
            )
    return pd.DataFrame(rows)


def synthetic_export(seed: int = 7) -> dict:
    """One seeded athlete in Task 6's activities.json shape, from 2024-01-01, without a backtest."""
    rng = np.random.default_rng(seed)
    days, y = athlete_runs(rng)
    start = datetime(2024, 1, 1, tzinfo=UTC)

    def iso(day: float, hour: int = 0) -> str:
        return (start + timedelta(days=day, hours=hour)).strftime("%Y-%m-%dT%H:%M:%S.000Z")

    activities: list[dict] = []
    for day, yi in zip(days.tolist(), y.tolist(), strict=True):
        duration, hr = int(rng.integers(1800, 4201)), int(rng.integers(130, 171))
        activities.append(
            {
                "date": iso(day, 7),
                "kind": "run",
                "durationSeconds": duration,
                # Efficiency is metres per minute per bpm above the resting 60.
                "distanceMeters": math.exp(yi) * (duration / 60) * (hr - 60),
                "elevationGainMeters": int(rng.integers(0, 121)),
                "avgHeartRate": hr,
                "maxHeartRate": hr + int(rng.integers(5, 16)),
            }
        )
    for day in athlete_weeks(rng, int(days[-1] // 7) + 1, None).tolist():
        activities.append(
            {
                "date": iso(day),
                "kind": "strength",
                "durationSeconds": 2700,
                "distanceMeters": None,
                "elevationGainMeters": None,
                "avgHeartRate": None,
                "maxHeartRate": None,
            }
        )
    activities.sort(key=lambda a: a["date"])
    return {
        "schemaVersion": 1,
        "source": "synthetic",
        "asOf": activities[-1]["date"][:10] + "T23:59:59.999Z",
        "skipped": 0,
        "hr": {"rest": 60, "max": 185},
        "activities": activities,
        "engineBacktest": None,
    }
