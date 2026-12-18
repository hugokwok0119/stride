import math

from stride_analysis.kalman import (
    EFFICIENCY_NOISE,
    Z80,
    LocalLinearTrend,
    band_scale,
)

DAYS = [0.0, 3.0, 7.0, 10.0, 30.0, 31.0, 90.0]
VALUES = [0.50, 0.52, 0.49, 0.55, 0.47, 0.51, 0.60]


def half_width(trend: LocalLinearTrend, t: float) -> float:
    band = trend.forecast(t)
    return (band.high - band.low) / 2


def test_single_run_band() -> None:
    band = LocalLinearTrend([0.0], [0.5]).forecast(0.0)
    assert math.isclose(band.mean, 0.5, abs_tol=1e-12)
    assert math.isclose((band.high - band.low) / 2, Z80 * math.sqrt(0.0264), abs_tol=1e-12)


def test_same_day_runs_are_finite() -> None:
    trend = LocalLinearTrend([0.0, 0.0, 7.0], [0.5, 0.52, 0.48])
    numbers = [x for s in trend.filtered for x in s]
    numbers += [x for pair in trend.innovations for x in pair]
    numbers += list(trend.forecast(14.0))
    numbers.append(band_scale(trend))
    assert all(math.isfinite(x) for x in numbers)


def test_band_widens_over_a_gap() -> None:
    trend = LocalLinearTrend([0.0, 3.0, 7.0], [0.5, 0.52, 0.49])
    assert half_width(trend, 150.0) > half_width(trend, 7.0)


def test_scaling_constants_scales_only_the_band() -> None:
    base = LocalLinearTrend(DAYS, VALUES)
    scaled = LocalLinearTrend(DAYS, VALUES, EFFICIENCY_NOISE.scaled(2.2))
    for t in [0.0, 7.0, 45.0, 90.0, 150.0]:
        assert math.isclose(scaled.forecast(t).mean, base.forecast(t).mean, abs_tol=1e-12)
        assert math.isclose(half_width(scaled, t), math.sqrt(2.2) * half_width(base, t))


def test_forecast_before_last_run_uses_last_state() -> None:
    trend = LocalLinearTrend(DAYS, VALUES)
    assert trend.forecast(5.0) == trend.forecast(DAYS[-1])


def test_innovations_cover_runs_after_the_first() -> None:
    trend = LocalLinearTrend(DAYS, VALUES)
    assert len(trend.filtered) == len(DAYS)
    assert len(trend.innovations) == len(DAYS) - 1
    # The first miss is predicted from the starting state: level = first value, p00 = noise.
    miss, variance = trend.innovations[0]
    assert math.isclose(miss, VALUES[1] - VALUES[0], abs_tol=1e-12)
    assert variance > 2 * EFFICIENCY_NOISE.noise


def test_band_scale() -> None:
    trend = LocalLinearTrend(DAYS, VALUES)
    expected = math.sqrt(sum(m * m / v for m, v in trend.innovations) / len(trend.innovations))
    assert math.isclose(band_scale(trend), expected)


def test_band_scale_is_one_without_innovations() -> None:
    assert band_scale(LocalLinearTrend([0.0], [0.5])) == 1.0
