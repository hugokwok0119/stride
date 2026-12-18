"""Running walk-forward: twin of backtestRunning in lib/engine/backtest.ts, plus band checks."""

import math
from collections.abc import Sequence
from typing import NamedTuple

import numpy as np
import pandas as pd
from scipy.stats import binomtest

from stride_analysis.kalman import Band, LocalLinearTrend, band_scale

MIN_TRAIN = 10
MIN_FOLDS = 5


class Coverage(NamedTuple):
    inside: int
    folds: int
    rate: float
    low: float
    high: float
    consistent: bool


def coverage(inside: Sequence[bool]) -> Coverage | None:
    """Share inside the band, Wilson 95% interval and binomial test; None under MIN_FOLDS folds."""
    folds = len(inside)
    if folds < MIN_FOLDS:
        return None
    k = int(sum(inside))
    rate = k / folds
    z2 = 1.96**2
    centre = (rate + z2 / (2 * folds)) / (1 + z2 / folds)
    half = math.sqrt(z2 * rate * (1 - rate) / folds + z2 * z2 / (4 * folds**2)) / (1 + z2 / folds)
    low, high = centre - half, centre + half
    # Consistent with the nominal 80% band unless a two-sided binomial test rejects it at 0.10.
    consistent = bool(binomtest(k, folds, 0.8).pvalue >= 0.10)
    return Coverage(k, folds, rate, low, high, consistent)


def interval_score(actual, low, high) -> np.ndarray:
    """Band score on log values: width plus 10 times any miss, so a wide band cannot win."""
    actual, low, high = np.asarray(actual), np.asarray(low), np.asarray(high)
    return (high - low) + 10 * np.maximum(low - actual, 0) + 10 * np.maximum(actual - high, 0)


def _linear_at(t: Sequence[float], eff: Sequence[float], at: float) -> float:
    """Twin of linearAt: least-squares line at `at`, flat at the mean when runs share one day."""
    t_mean = sum(t) / len(t)
    y_mean = sum(eff) / len(eff)
    sxx = sum((ti - t_mean) ** 2 for ti in t)
    sxy = sum((ti - t_mean) * (yi - y_mean) for ti, yi in zip(t, eff, strict=True))
    return y_mean + (sxy / sxx if sxx else 0) * (at - t_mean)


def walk_forward(t, eff, *, ahead_days: float = 0, rescale: bool = False) -> pd.DataFrame:
    """Forecast from each prefix of at least MIN_TRAIN runs to the first run `ahead_days` later."""
    order = np.argsort(np.asarray(t, dtype=float), kind="stable")
    days: list[float] = np.asarray(t, dtype=float)[order].tolist()
    effs: list[float] = np.asarray(eff, dtype=float)[order].tolist()
    rows = []
    for n in range(MIN_TRAIN, len(days)):
        origin = days[n - 1]
        target = next((j for j in range(n, len(days)) if days[j] >= origin + ahead_days), None)
        if target is None:
            continue
        trend = LocalLinearTrend(days[:n], [math.log(e) for e in effs[:n]])
        band = trend.forecast(days[target])
        if rescale:
            s = band_scale(trend)
            band = Band(
                band.mean,
                band.mean - (band.mean - band.low) * s,
                band.mean + (band.high - band.mean) * s,
            )
        rows.append(
            {
                "t": days[target],
                "gap_days": days[target] - origin,
                "actual": effs[target],
                "model": math.exp(band.mean),
                "low": math.exp(band.low),
                "high": math.exp(band.high),
                "last_value": effs[n - 1],
                "linear": _linear_at(days[:n], effs[:n], days[target]),
            }
        )
    columns = ["t", "gap_days", "actual", "model", "low", "high", "last_value", "linear"]
    return pd.DataFrame(rows, columns=columns)


def engine_backtest(t, eff) -> dict:
    """What backtestRunning reports for these runs, without its reason text."""
    frame = walk_forward(t, eff)
    folds = len(frame)
    if folds < MIN_FOLDS:
        return {"folds": folds, "mae": None, "coverage80": None}
    names = {"model": "model", "lastValue": "last_value", "linear": "linear"}
    mae = {key: float((frame[col] - frame["actual"]).abs().mean()) for key, col in names.items()}
    inside = (frame["low"] <= frame["actual"]) & (frame["actual"] <= frame["high"])
    return {"folds": folds, "mae": mae, "coverage80": float(inside.mean())}
