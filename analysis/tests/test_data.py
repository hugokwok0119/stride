import json
from pathlib import Path

import numpy as np
import pytest

from stride_analysis.backtest import engine_backtest
from stride_analysis.data import load_export, private_dir, runs, training_days, verify_engine
from stride_analysis.simulate import synthetic_export

REPO = Path(__file__).resolve().parents[2]


def activity(date: str, kind: str, seconds: int, metres: float | None, hr: float | None) -> dict:
    return {
        "date": date,
        "kind": kind,
        "durationSeconds": seconds,
        "distanceMeters": metres,
        "elevationGainMeters": None,
        "avgHeartRate": hr,
        "maxHeartRate": None,
    }


def test_runs_filter() -> None:
    export = {
        "hr": {"rest": 60, "max": 190},
        "activities": [
            activity("2026-10-03T07:00:00.000Z", "run", 3000, 9000, 150),
            activity("2026-10-01T07:00:00.000Z", "run", 600, 2000, 150),  # 10 minutes
            activity("2026-10-02T07:00:00.000Z", "run", 3000, 9000, None),
            activity("2026-10-04T07:00:00.000Z", "run", 3000, 9000, 60),  # not above rest
            activity("2026-10-05T07:00:00.000Z", "run", 3000, 0, 150),
            activity("2026-10-06T07:00:00.000Z", "hike", 3000, 9000, 150),
            activity("2026-10-02T12:00:00.000Z", "strength", 2700, None, None),
            activity("2026-10-02T13:00:00.000Z", "walk", 2700, 3000, None),
        ],
    }
    days, eff = runs(export)
    day = 1_791_010_800_000 / 86_400_000  # Date.parse("2026-10-03T07:00:00.000Z") / DAY_MS
    np.testing.assert_array_equal(days, [day])
    np.testing.assert_allclose(eff, [9000 / 50 / 90])
    # With rest 50 the run at heart rate 60 is above rest and counts.
    np.testing.assert_allclose(runs(export, rest=50)[1], [9000 / 50 / 100, 9000 / 50 / 10])
    # Runs, hikes and strength count whatever their length or heart rate; the walk does not.
    offsets = [-2, -1, -1 + 5 / 24, 0, 1, 2, 3]
    np.testing.assert_allclose(training_days(export), [day + o for o in offsets], rtol=0, atol=1e-9)


def test_verify_engine_rejects_a_changed_number() -> None:
    export = synthetic_export()
    export["engineBacktest"] = engine_backtest(*runs(export))
    assert export["engineBacktest"]["folds"] >= 5
    verify_engine(export)
    changed = {**export["engineBacktest"], "mae": {**export["engineBacktest"]["mae"]}}
    changed["mae"]["model"] += 1e-6
    with pytest.raises(ValueError, match="mae.model"):
        verify_engine({**export, "engineBacktest": changed})
    for key, value in [("folds", 1), ("coverage80", None)]:
        with pytest.raises(ValueError, match=key):
            verify_engine({**export, "engineBacktest": {**export["engineBacktest"], key: value}})


def test_private_dir_inside_repo_is_refused(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    (tmp_path / "link").symlink_to(REPO / "analysis")
    for inside in [REPO, REPO / "analysis", tmp_path / "link"]:
        monkeypatch.setenv("STRIDE_PRIVATE_DIR", str(inside))
        with pytest.raises(ValueError, match="git repository"):
            private_dir()
    monkeypatch.delenv("STRIDE_PRIVATE_DIR")
    with pytest.raises(ValueError, match="STRIDE_PRIVATE_DIR is not set"):
        private_dir()
    monkeypatch.setenv("STRIDE_PRIVATE_DIR", str(tmp_path / "missing"))
    with pytest.raises(ValueError, match="existing folder"):
        private_dir()
    monkeypatch.setenv("STRIDE_PRIVATE_DIR", str(tmp_path))
    assert private_dir() == tmp_path.resolve()


def test_load_export(tmp_path: Path) -> None:
    path = tmp_path / "activities.json"
    path.write_text(json.dumps(synthetic_export()))
    assert load_export(path)["source"] == "synthetic"
    path.write_text(json.dumps({"schemaVersion": 2}))
    with pytest.raises(ValueError, match="schemaVersion"):
        load_export(path)
