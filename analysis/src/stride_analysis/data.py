"""The private directory guard and readers for the cleaned export of scripts/analysis-data.mjs."""

import json
import math
import os
from datetime import UTC, datetime
from pathlib import Path

import numpy as np

from stride_analysis.backtest import engine_backtest

DAY_MS = 86_400_000
EPOCH = datetime(1970, 1, 1, tzinfo=UTC)
TRAINING = {"run", "hike", "strength"}


def private_dir() -> Path:
    """STRIDE_PRIVATE_DIR after symlinks; refused if it or a folder above it holds a .git entry."""
    value = os.environ.get("STRIDE_PRIVATE_DIR", "").strip()
    if not value:
        raise ValueError(
            "STRIDE_PRIVATE_DIR is not set. "
            "Point it at an existing folder outside any git repository."
        )
    path = Path(value).resolve()
    if not path.is_dir():
        raise ValueError(
            "STRIDE_PRIVATE_DIR must be an existing folder; nothing is created for it."
        )
    if any((d / ".git").exists() for d in [path, *path.parents]):
        raise ValueError(
            "STRIDE_PRIVATE_DIR is inside a git repository. "
            "Personal history must stay outside every repository."
        )
    return path


def load_export(path: Path) -> dict:
    export = json.loads(Path(path).read_text())
    if export.get("schemaVersion") != 1:
        raise ValueError("Unsupported schemaVersion; re-run npm run analysis:export.")
    return export


def _day(iso: str) -> float:
    # Integer milliseconds first, so the day matches JavaScript's Date.parse(iso) / DAY_MS exactly.
    ms = (datetime.fromisoformat(iso) - EPOCH) // datetime.resolution // 1000
    return ms / DAY_MS


def runs(export: dict, rest: float | None = None) -> tuple[np.ndarray, np.ndarray]:
    """Days and efficiency of runs, as qualifies and efficiency in lib/engine/running.ts."""
    rest = export["hr"]["rest"] if rest is None else rest
    rows = [
        (_day(a["date"]), a["distanceMeters"] / (a["durationSeconds"] / 60) / (hr - rest))
        for a in export["activities"]
        if a["kind"] == "run"
        and (a["durationSeconds"] or 0) >= 900
        and (a["distanceMeters"] or 0) > 0
        and (hr := a["avgHeartRate"]) is not None
        and hr > rest
    ]
    days = np.array([r[0] for r in rows], dtype=float)
    eff = np.array([r[1] for r in rows], dtype=float)
    order = np.argsort(days, kind="stable")
    return days[order], eff[order]


def training_days(export: dict) -> np.ndarray:
    """Days of runs, hikes and strength sessions, the kinds the adherence model counts."""
    return np.sort([_day(a["date"]) for a in export["activities"] if a["kind"] in TRAINING])


def verify_engine(export: dict) -> None:
    """Raise when the engine's backtest in the export differs from the Python twin."""
    want = export["engineBacktest"]
    got = engine_backtest(*runs(export))
    if want["folds"] != got["folds"]:
        raise ValueError(f"folds: engine {want['folds']}, Python {got['folds']}")
    pairs = [("coverage80", want["coverage80"], got["coverage80"])]
    for key in ["model", "lastValue", "linear"]:
        pairs.append((f"mae.{key}", (want["mae"] or {}).get(key), (got["mae"] or {}).get(key)))
    for name, a, b in pairs:
        if (a is None) != (b is None) or (
            a is not None and not math.isclose(a, b, rel_tol=0, abs_tol=1e-9)
        ):
            raise ValueError(f"{name}: engine {a}, Python {b}")
