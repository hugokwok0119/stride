"""Scores the private forecasts.jsonl of `npm run analysis:log` against a later export.

The constants were chosen on past data, so these forecasts, logged before the outcome, are the
forward test.
"""

import json
import math
from pathlib import Path

import numpy as np

from stride_analysis.backtest import MIN_FOLDS, coverage
from stride_analysis.data import _day, runs, training_days

HORIZON_DAYS = 84


def read_log(path: Path) -> list[dict]:
    return [json.loads(line) for line in Path(path).read_text().splitlines() if line.strip()]


def _mean(values: list[float]) -> float | None:
    return float(np.mean(values)) if len(values) >= MIN_FOLDS else None


def score_log(entries: list[dict], export: dict) -> dict:
    """Scores run bands by the latest earlier entry, and the weekly chance of training."""
    logged = sorted(((_day(e["loggedAt"]), e) for e in entries), key=lambda pair: pair[0])
    inside: list[bool] = []
    model_errors: list[float] = []
    last_errors: list[float] = []
    with_efficiency = [(day, e) for day, e in logged if e["efficiency"] is not None]
    for i, (day, e) in enumerate(with_efficiency):
        # A run belongs to the latest entry strictly before it: the window ends at the next entry.
        until = day + HORIZON_DAYS
        if i + 1 < len(with_efficiency):
            until = min(until, with_efficiency[i + 1][0])
        forecast = e["efficiency"]
        points = np.array(forecast["points"], dtype=float)
        days, eff = runs(export, forecast["rest"])
        for t, value in zip(days, eff, strict=True):
            if not day < t <= until:
                continue
            mean, low, high = (np.interp(t - day, points[:, 0], points[:, k]) for k in (1, 2, 3))
            inside.append(bool(low <= math.log(value) <= high))
            model_errors.append(abs(math.exp(mean) - value))
            last_errors.append(abs(forecast["last"] - value))

    as_of = _day(export["asOf"])
    trained = training_days(export)
    errors: list[float] = []
    last_scored = -math.inf
    for day, e in logged:
        # Weeks scored back to back, never overlapping, and only once a full week has passed.
        if day + 7 > as_of or day < last_scored + 7:
            continue
        last_scored = day
        outcome = float(np.any((trained > day) & (trained <= day + 7)))
        errors.append((e["adherence"]["pTrainWeek"] - outcome) ** 2)

    band = coverage(inside)
    return {
        "runs": len(inside),
        "coverage": None if band is None else band._asdict(),
        "mae_model": _mean(model_errors),
        "mae_last_value": _mean(last_errors),
        "weeks": len(errors),
        "brier": _mean(errors),
    }
