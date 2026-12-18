import json

from stride_analysis.report import proposal, summarize
from stride_analysis.simulate import synthetic_export


def leaves(value, path="") -> list[tuple[str, object]]:
    if isinstance(value, dict):
        return [leaf for key, v in value.items() for leaf in leaves(v, f"{path}.{key}")]
    return [(path, value)]


def test_summary_has_only_numbers() -> None:
    summary = summarize(synthetic_export(), [])
    assert summary["proposal"] in {"widen", "keep"}
    found = leaves({k: v for k, v in summary.items() if k != "proposal"})
    # Exact types, so numpy scalars (subclasses of float) and strings fail.
    bad = [(p, v) for p, v in found if type(v) not in (int, float, bool, type(None))]
    assert bad == []
    json.dumps(summary, allow_nan=False)
    assert summary["runs"]["folds"] >= 5
    assert summary["runs"]["current"]["folds"] == summary["runs"]["folds"]
    assert summary["weeks"]["folds"] >= 5
    assert summary["forward"]["runs"] == 0


def test_small_group_has_no_metric() -> None:
    export = synthetic_export()
    first_runs = [a for a in export["activities"] if a["kind"] == "run"][:12]
    summary = summarize({**export, "activities": first_runs}, [])
    runs = summary["runs"]
    assert runs["folds"] == 2
    assert runs["mae_model"] is None and runs["mae_gain_low"] is None
    assert runs["current"] is None and runs["rescaled"] is None
    assert runs["scale"] is None
    for group in [*runs["by_gap"].values(), *runs["ahead"].values(), *runs["by_rest"].values()]:
        assert group["folds"] < 5
        assert all(v is None for k, v in group.items() if k != "folds")
    assert summary["proposal"] == "keep"
    # Three months of history: fewer than 5 four-week blocks, so no block metric either.
    early = [a for a in export["activities"] if a["date"] < "2024-04-23"]
    short = summarize({**export, "activities": early, "asOf": "2024-04-22T23:59:59.999Z"}, [])
    assert 0 < short["weeks"]["blocks"] < 5
    assert short["weeks"]["block_coverage"] is None and short["weeks"]["block_nominal"] is None
    assert short["runs"]["scale"] is None
    # Without any training session the weekly checks have nothing to score.
    empty = summarize({**export, "activities": []}, [])
    assert empty["runs"]["folds"] == 0 and empty["runs"]["scale"] is None
    assert empty["weeks"]["folds"] == 0 and empty["weeks"]["blocks"] == 0
    assert empty["weeks"]["brier_model"] is None and empty["weeks"]["block_nominal"] is None


def test_proposal_rule() -> None:
    def band(consistent: bool, score: float) -> dict:
        return {"consistent": consistent, "interval_score": score}

    assert proposal(band(False, 1.0), band(True, 0.9)) == "widen"
    assert proposal(band(True, 1.0), band(True, 0.9)) == "keep"
    assert proposal(band(False, 1.0), band(False, 0.9)) == "keep"
    assert proposal(band(False, 1.0), band(True, 1.0)) == "keep"
    assert proposal(None, None) == "keep"
