"""Twin of adherence in lib/engine/adherence.ts, plus a weekly walk-forward against baselines."""

import math
from collections.abc import Sequence
from typing import NamedTuple

import numpy as np
import pandas as pd
from scipy.stats import beta as beta_dist
from scipy.stats import betabinom

from stride_analysis.backtest import Coverage, coverage
from stride_analysis.kalman import Band

MIN_WEEKS = 8
WINDOW_WEEKS = 26


class Adherence(NamedTuple):
    alpha: float
    beta: float
    band: Band
    expected_sessions_per_week: float


def adherence(days: Sequence[float], as_of: float) -> Adherence:
    """Beta-binomial chance of training in a week from sessions up to `as_of` (days since epoch)."""
    past = [d for d in days if d <= as_of]
    counts = [0] * WINDOW_WEEKS
    for d in past:
        weeks_ago = math.floor((as_of - d) / 7)
        if weeks_ago < WINDOW_WEEKS:
            counts[weeks_ago] += 1
    # Weeks before the first recorded session are unknown, not missed.
    weeks = min(WINDOW_WEEKS, math.floor((as_of - min(past)) / 7) + 1) if past else 0
    trained = total = sessions = 0.0
    for k in range(weeks):
        w = 0.9**k
        total += w
        sessions += w * counts[k]
        if counts[k]:
            trained += w
    a, b = 2 + trained, 2 + total - trained
    mean = a / (a + b)
    band = Band(mean, float(beta_dist.ppf(0.1, a, b)), float(beta_dist.ppf(0.9, a, b)))
    return Adherence(a, b, band, mean * (sessions / trained if trained else 1))


def _weekly_counts(days: Sequence[float], until: float) -> tuple[int, int, np.ndarray]:
    """Start day, complete weeks by `until`, and sessions per week (start + 7i, start + 7i + 7]."""
    arr = np.asarray(days, dtype=float)
    start = math.floor(arr.min())
    weeks = math.floor((until - start) / 7)
    # A session exactly at the start would fall before week 0; count it there so it is not lost.
    index = np.maximum(np.ceil((arr - start) / 7) - 1, 0).astype(int)
    return start, weeks, np.bincount(index, minlength=weeks)


def weekly_backtest(days: Sequence[float], until: float) -> pd.DataFrame:
    """Forecast each complete week after MIN_WEEKS from the weeks before it, against baselines."""
    start, weeks, counts = _weekly_counts(days, until)
    rows = []
    for m in range(MIN_WEEKS, weeks):
        past = counts[:m]
        trained = past > 0
        x = np.arange(m)
        fit = adherence(days, start + 7 * m)
        rows.append(
            {
                "as_of": start + 7 * m,
                "trained": bool(counts[m]),
                "sessions": int(counts[m]),
                "p_model": fit.band.mean,
                "p_last": float(trained[-1]),
                "p_linear": float(np.clip(np.polyval(np.polyfit(x, trained, 1), m), 0, 1)),
                "p_base": float(trained.mean()),
                "n_model": fit.expected_sessions_per_week,
                "n_last": float(past[-1]),
                "n_linear": max(float(np.polyval(np.polyfit(x, past, 1), m)), 0.0),
                "n_base": float(past.mean()),
            }
        )
    columns = ["as_of", "trained", "sessions", "p_model", "p_last", "p_linear", "p_base"]
    columns += ["n_model", "n_last", "n_linear", "n_base"]
    return pd.DataFrame(rows, columns=columns)


def block_coverage(days: Sequence[float], until: float) -> tuple[Coverage | None, float]:
    """Trained weeks in each non-overlapping 4-week block against betabinom's 10% to 90% interval.

    Whole numbers make the interval hold more than 80%, so its mean probability is returned too.
    """
    start, weeks, counts = _weekly_counts(days, until)
    inside, nominal = [], []
    for m in range(MIN_WEEKS, weeks - 3, 4):
        fit = adherence(days, start + 7 * m)
        dist = betabinom(4, fit.alpha, fit.beta)
        low, high = dist.ppf(0.1), dist.ppf(0.9)
        count = int((counts[m : m + 4] > 0).sum())
        inside.append(bool(low <= count <= high))
        nominal.append(float(dist.cdf(high) - dist.cdf(low - 1)))
    return coverage(inside), float(np.mean(nominal)) if nominal else math.nan
