"""Aggregate summary of one export: numbers only, so it can be committed without personal data."""

import json
import math
from pathlib import Path

import numpy as np
import pandas as pd

from stride_analysis.adherence import block_coverage, weekly_backtest
from stride_analysis.backtest import MIN_FOLDS, coverage, interval_score, walk_forward
from stride_analysis.data import _day, load_export, private_dir, runs, training_days, verify_engine
from stride_analysis.forecast_log import read_log, score_log
from stride_analysis.kalman import LocalLinearTrend, band_scale

SUMMARY = Path(__file__).resolve().parents[2] / "results" / "history-summary.json"
GAPS = {"0-7": (-math.inf, 7), "8-28": (7, 28), "29+": (28, math.inf)}
RESTS = (50, 60, 70)
METHODS = ("model", "last", "linear", "base")


def _inside(frame: pd.DataFrame) -> pd.Series:
    return (frame["low"] <= frame["actual"]) & (frame["actual"] <= frame["high"])


def _mae(frame: pd.DataFrame, column: str) -> float:
    return float((frame[column] - frame["actual"]).abs().mean())


def _bands(frame: pd.DataFrame) -> dict | None:
    band = coverage(_inside(frame).tolist())
    if band is None:
        return None
    score = interval_score(np.log(frame["actual"]), np.log(frame["low"]), np.log(frame["high"]))
    return {**band._asdict(), "interval_score": float(score.mean())}


def _group(frame: pd.DataFrame) -> dict:
    enough = len(frame) >= MIN_FOLDS
    return {
        "folds": len(frame),
        "coverage_rate": float(_inside(frame).mean()) if enough else None,
        "mae_model": _mae(frame, "model") if enough else None,
        "mae_last_value": _mae(frame, "last_value") if enough else None,
    }


def _gain(frame: pd.DataFrame) -> tuple[float, float]:
    """Seeded bootstrap 95% interval of the mean last-value miss minus the model miss."""
    actual = frame["actual"]
    gain = ((frame["last_value"] - actual).abs() - (frame["model"] - actual).abs()).to_numpy()
    rng = np.random.default_rng(0)
    means = gain[rng.integers(0, len(gain), (2000, len(gain)))].mean(axis=1)
    low, high = np.percentile(means, [2.5, 97.5])
    return float(low), float(high)


def _runs(export: dict) -> dict:
    t, eff = runs(export)
    frame = walk_forward(t, eff)
    enough = len(frame) >= MIN_FOLDS
    low, high = _gain(frame) if enough else (None, None)
    by_rest = {}
    for rest in RESTS:
        f = walk_forward(*runs(export, rest=rest))
        ok = len(f) >= MIN_FOLDS
        by_rest[str(rest)] = {
            "folds": len(f),
            "coverage_rate": float(_inside(f).mean()) if ok else None,
            "mae_ratio": _mae(f, "model") / _mae(f, "last_value") if ok else None,
        }
    gap = frame["gap_days"]
    return {
        "folds": len(frame),
        "mae_model": _mae(frame, "model") if enough else None,
        "mae_last_value": _mae(frame, "last_value") if enough else None,
        "mae_linear": _mae(frame, "linear") if enough else None,
        "mae_gain_low": low,
        "mae_gain_high": high,
        "current": _bands(frame),
        "rescaled": _bands(walk_forward(t, eff, rescale=True)),
        "scale": band_scale(LocalLinearTrend(t.tolist(), np.log(eff).tolist())) if enough else None,
        "by_gap": {k: _group(frame[(gap > lo) & (gap <= hi)]) for k, (lo, hi) in GAPS.items()},
        "ahead": {str(d): _group(walk_forward(t, eff, ahead_days=d)) for d in (28, 84)},
        "by_rest": by_rest,
    }


def _weeks(export: dict) -> dict:
    days = training_days(export).tolist()
    until = _day(export["asOf"])
    # weekly_backtest and block_coverage raise without a session on or before `until`.
    if days and days[0] <= until:
        frame = weekly_backtest(days, until)
        band, nominal = block_coverage(days, until)
    else:
        frame, band, nominal = pd.DataFrame(), None, math.nan
    folds = len(frame)
    enough = folds >= MIN_FOLDS
    out: dict = {"folds": folds}
    for k in METHODS:
        brier = ((frame[f"p_{k}"] - frame["trained"]) ** 2).mean() if enough else None
        out[f"brier_{k}"] = None if brier is None else float(brier)
    for k in METHODS:
        miss = (frame[f"n_{k}"] - frame["sessions"]).abs().mean() if enough else None
        out[f"count_mae_{k}"] = None if miss is None else float(miss)
    # The blocks block_coverage scores: one per 4 weeks while 4 complete weeks remain.
    out["blocks"] = len(range(0, folds - 3, 4))
    out["block_coverage"] = None if band is None else band.rate
    out["block_nominal"] = nominal if out["blocks"] >= MIN_FOLDS else None
    return out


def proposal(current: dict | None, rescaled: dict | None) -> str:
    """The plan's decision rule: widen only when rescaling fixes inconsistent bands and scores."""
    if current is None or rescaled is None:
        return "keep"
    better = rescaled["interval_score"] < current["interval_score"]
    return "widen" if not current["consistent"] and rescaled["consistent"] and better else "keep"


def summarize(export: dict, log: list[dict]) -> dict:
    running = _runs(export)
    return {
        "runs": running,
        "weeks": _weeks(export),
        "forward": score_log(log, export),
        "proposal": proposal(running["current"], running["rescaled"]),
    }


def main() -> None:
    folder = private_dir()
    export = load_export(folder / "activities.json")
    verify_engine(export)
    path = folder / "forecasts.jsonl"
    summary = summarize(export, read_log(path) if path.exists() else [])
    text = json.dumps(summary, indent=2, allow_nan=False) + "\n"
    SUMMARY.parent.mkdir(exist_ok=True)
    SUMMARY.write_text(text)
    print(text, end="")


if __name__ == "__main__":
    main()
