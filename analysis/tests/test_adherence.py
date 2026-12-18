import pytest

from stride_analysis.adherence import adherence, block_coverage, weekly_backtest


def test_no_history_is_the_prior() -> None:
    fit = adherence([], 100)
    assert fit.band.mean == 0.5
    assert fit.expected_sessions_per_week == 1.0 * 0.5


def test_every_week_trained() -> None:
    fit = adherence([100 - 7 * k for k in range(26)], 100)
    assert fit.alpha == pytest.approx(2 + sum(0.9**k for k in range(26)))
    assert fit.beta == pytest.approx(2)
    assert fit.band.low < fit.band.mean < fit.band.high


def test_unfinished_week_is_not_scored() -> None:
    days = [7.0 * k for k in range(12)]
    # Week ends: 63, 70, 77 are complete by 77; 80 is three days into the next week.
    assert len(weekly_backtest(days, 77)) == 3
    assert len(weekly_backtest(days, 80)) == 3


def test_session_on_the_boundary_counts_once() -> None:
    frame = weekly_backtest([7.0 * k for k in range(9)], 63)
    assert len(frame) == 1
    row = frame.iloc[0]
    assert row["as_of"] == 56
    assert not row["trained"]
    assert row["sessions"] == 0
    assert row["p_last"] == 1
    assert row["n_last"] == 1


def test_blocks_do_not_overlap() -> None:
    observed, nominal = block_coverage([7.0 * k for k in range(48)], 7 * 48)
    assert observed is not None
    assert observed.folds == 10
    assert 0.8 <= nominal <= 1
