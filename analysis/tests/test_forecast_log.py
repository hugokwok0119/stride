import json
import math
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

from stride_analysis.forecast_log import read_log, score_log

EPOCH = datetime(1970, 1, 1, tzinfo=UTC)
START = 20_000.0  # a day number; every date below is START plus days


def iso(days: float) -> str:
    return (EPOCH + timedelta(days=START + days)).isoformat()


def entry(
    days: float, mean: float = 2.0, rest: float = 50, last: float = 1.5, slope: float = 0.0
) -> dict:
    """A logged forecast whose band is mean * exp(slope * offset), between half and double."""
    points = [
        [o, math.log(mean) + slope * o, math.log(mean / 2), math.log(mean * 2)] for o in range(85)
    ]
    return {
        "schemaVersion": 1,
        "loggedAt": iso(days),
        "engine": "0123456789ab",
        "dataThrough": iso(days - 1),
        "efficiency": {"rest": rest, "last": last, "points": points},
        "adherence": {"pTrainWeek": 0.75, "expectedSessionsPerWeek": 1.2},
        "goals": [],
    }


def run(days: float, kind: str = "run") -> dict:
    # 10 km in 50 minutes at 150 bpm: efficiency 2.0 with rest 50, 200 / 90 with rest 60.
    return {
        "date": iso(days),
        "kind": kind,
        "durationSeconds": 3000,
        "distanceMeters": 10000,
        "elevationGainMeters": None,
        "avgHeartRate": 150,
        "maxHeartRate": None,
    }


def export(activities: list[dict], as_of: float = 200) -> dict:
    return {"schemaVersion": 1, "asOf": iso(as_of), "hr": {"rest": 60}, "activities": activities}


def test_run_before_logging_is_not_scored() -> None:
    # Runs that happened before the entry, even if imported later, or at the logging instant.
    result = score_log([entry(10)], export([run(9.9), run(9), run(10)]))
    assert result["runs"] == 0
    assert result["coverage"] is None


def test_latest_earlier_entry_scores_the_run() -> None:
    entries = [entry(0, mean=1.0, rest=60, last=1.0), entry(10, slope=0.01)]
    offsets = [0.5, 1.5, 2.25, 3.0, 4.75]
    result = score_log(entries, export([run(10 + o) for o in offsets]))
    assert result["runs"] == 5
    # The second entry's rest gives efficiency 2.0; its band is interpolated between days.
    want = sum(abs(math.exp(math.log(2.0) + 0.01 * o) - 2.0) for o in offsets) / 5
    assert result["mae_model"] == pytest.approx(want)
    assert result["mae_last_value"] == pytest.approx(0.5)
    assert result["coverage"]["inside"] == 5
    assert result["weeks"] == 2
    assert result["brier"] is None
    json.dumps(result)
    assert type(result["mae_model"]) is float
    assert type(result["coverage"]["rate"]) is float


def test_entry_older_than_84_days_is_ignored() -> None:
    no_efficiency = {**entry(50), "efficiency": None}
    result = score_log([entry(0), no_efficiency], export([run(83.5), run(84), run(84.5)]))
    assert result["runs"] == 2


def test_weeks_do_not_overlap(tmp_path: Path) -> None:
    path = tmp_path / "forecasts.jsonl"
    lines = [json.dumps(entry(d)) for d in reversed(range(36))]
    path.write_text("\n".join(lines[:10]) + "\n\n" + "\n".join(lines[10:]) + "\n")
    entries = read_log(path)
    assert len(entries) == 36
    # Scored from day 0, 7, 14, 21 and 28; day 35 plus a week is after asOf.
    trained = [run(3, "strength"), run(7), run(15, "walk"), run(16, "hike"), run(28.5)]
    result = score_log(entries, export(trained, as_of=40))
    assert result["weeks"] == 5
    # Day 0 to 7 includes the run at day 7; day 7 to 14 does not; walks are not training.
    outcomes = [1, 0, 1, 0, 1]
    assert result["brier"] == pytest.approx(sum((0.75 - y) ** 2 for y in outcomes) / 5)
    assert type(result["weeks"]) is int


def test_four_runs_give_no_metrics() -> None:
    entries = [entry(d) for d in (0, 7, 14, 21)]
    result = score_log(entries, export([run(1 + d) for d in (0, 7, 14, 21)], as_of=28))
    assert result == {
        "runs": 4,
        "coverage": None,
        "mae_model": None,
        "mae_last_value": None,
        "weeks": 4,
        "brier": None,
    }
