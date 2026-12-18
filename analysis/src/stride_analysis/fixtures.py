"""Synthetic cases that tests/engine-parity.test.ts replays through the TypeScript engine."""

import json
import math
from datetime import UTC, datetime, timedelta
from pathlib import Path

import numpy as np

from stride_analysis.adherence import adherence
from stride_analysis.backtest import engine_backtest
from stride_analysis.kalman import LocalLinearTrend

FIXTURE = Path(__file__).resolve().parents[3] / "tests/fixtures/analysis/engine-parity.json"
START = datetime(2024, 1, 1, tzinfo=UTC)
EPOCH = datetime(1970, 1, 1, tzinfo=UTC)
REST = 60


def _iso(day: int, hour: int = 7) -> str:
    return (START + timedelta(days=day, hours=hour)).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def _days(iso: str) -> float:
    """Date.parse(iso) / 86_400_000, as the engine reads a date."""
    return (datetime.fromisoformat(iso) - EPOCH) // timedelta(milliseconds=1) / 86_400_000


def _kalman(name: str, day: list[int], y: list[float]) -> dict:
    t = [_days(_iso(d)) for d in day]
    trend = LocalLinearTrend(t, y)
    forecast = [
        {"t": t[-1] + ahead, **trend.forecast(t[-1] + ahead)._asdict()} for ahead in (0, 7, 28, 150)
    ]
    return {
        "name": name,
        "t": t,
        "y": y,
        "filtered": [s._asdict() for s in trend.filtered],
        "forecast": forecast,
    }


def build() -> dict:
    rng = np.random.default_rng(20240101)

    def noise(n: int, mean: float = 0.0) -> list[float]:
        return [round(float(v), 4) for v in rng.normal(mean, 0.06, n)]

    steady = np.cumsum(rng.integers(2, 5, 20)).tolist()
    before = list(range(0, 30, 3))
    # Ten runs, a 150-day gap, then nine more at a lower level, as after a lay-off.
    after = [before[-1] + 150 + 3 * i for i in range(9)]
    kalman = [
        _kalman("steady", steady, noise(20)),
        _kalman("150-day gap", before + after, noise(10) + noise(9, -0.15)),
        _kalman("two runs on one day", [0, 0], [0.02, -0.03]),
        _kalman("single run", [0], [0.01]),
    ]

    run_days = np.cumsum(rng.integers(2, 5, 30)).tolist()
    runs, t, effs = [], [], []
    for day in run_days:
        # Every run qualifies: at least 900 s, distance above 0, heart rate above rest.
        duration = int(rng.integers(1500, 3600))
        hr = int(rng.integers(130, 170))
        eff = 1.6 * math.exp(0.002 * day + rng.normal(0, 0.06))
        distance = round(eff * duration / 60 * (hr - REST), 1)
        date = _iso(day)
        runs.append(
            {
                "date": date,
                "durationSeconds": duration,
                "distanceMeters": distance,
                "avgHeartRate": hr,
            }
        )
        t.append(_days(date))
        # Same formula and operation order as efficiency in lib/engine/running.ts.
        effs.append(distance / (duration / 60) / (hr - REST))
    backtest = {"rest": REST, "runs": runs, "expected": engine_backtest(t, effs)}

    def sessions(weeks: range, skip: range = range(0)) -> list[str]:
        days = []
        for w in weeks:
            if w not in skip:
                days += sorted(
                    7 * w + int(d) for d in rng.choice(7, int(rng.integers(2, 5)), False)
                )
        return [_iso(d) for d in days]

    cases = [
        # Four empty weeks inside the 26-week window.
        ("30 weeks with a lapse", sessions(range(30), skip=range(20, 24)), 7 * 30 + 2),
        ("5 weeks", sessions(range(5)), 7 * 5 + 1),
        ("no history", [], 10),
    ]
    adherence_cases = []
    for name, dates, as_of_day in cases:
        # Noon, so no session sits exactly a whole number of weeks before it.
        as_of = _iso(as_of_day, hour=12)
        fit = adherence([_days(d) for d in dates], _days(as_of))
        adherence_cases.append(
            {
                "name": name,
                "dates": dates,
                "asOf": as_of,
                **fit.band._asdict(),
                "expectedSessionsPerWeek": fit.expected_sessions_per_week,
            }
        )

    return {"kalman": kalman, "backtest": backtest, "adherence": adherence_cases}


if __name__ == "__main__":
    FIXTURE.parent.mkdir(parents=True, exist_ok=True)
    FIXTURE.write_text(json.dumps(build(), indent=2) + "\n")
