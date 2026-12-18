"""Twin of lib/engine/kalman.ts: a local linear trend with a damped slope."""

import math
from collections.abc import Sequence
from dataclasses import dataclass
from typing import NamedTuple

Z80 = 1.2816
# Per-day slope damping: half-life 30 days, so a post-gap step is not extrapolated for months.
SLOPE_DAMPING = 0.5 ** (1 / 30)


@dataclass(frozen=True)
class Noise:
    level: float
    slope: float
    noise: float

    def scaled(self, factor: float) -> Noise:
        return Noise(self.level * factor, self.slope * factor, self.noise * factor)


EFFICIENCY_NOISE = Noise(6.6e-4, 9.9e-9, 0.0132)


class Band(NamedTuple):
    mean: float
    low: float
    high: float


class State(NamedTuple):
    t: float
    level: float
    slope: float
    variance: float


class _Full(NamedTuple):
    t: float
    level: float
    slope: float
    p00: float
    p01: float
    p11: float


def _predict(s: _Full, dt: float, q: Noise) -> _Full:
    decay = SLOPE_DAMPING**dt
    # Days of slope the level gains: dt when undamped, at most 1 / (1 - SLOPE_DAMPING).
    reach = (1 - decay) / (1 - SLOPE_DAMPING)
    # Same shortcut as the engine: undamped noise integrals with dt replaced by reach.
    return _Full(
        t=s.t + dt,
        level=s.level + s.slope * reach,
        slope=s.slope * decay,
        p00=s.p00
        + 2 * reach * s.p01
        + reach**2 * s.p11
        + q.level * dt
        + q.slope * dt * reach**2 / 3,
        p01=decay * (s.p01 + reach * s.p11) + q.slope * dt * reach / 2,
        p11=decay**2 * s.p11 + q.slope * (1 - decay**2) / (1 - SLOPE_DAMPING**2),
    )


class LocalLinearTrend:
    """Filter over non-empty observations sorted by `t` (days)."""

    def __init__(self, t: Sequence[float], y: Sequence[float], q: Noise = EFFICIENCY_NOISE):
        self.q = q
        # Start at the first observation, with a slope prior of one observation sd per month.
        s = _Full(t[0], y[0], 0.0, q.noise, 0.0, q.noise / 900)
        self.filtered = [State(s.t, s.level, s.slope, s.p00)]
        self.innovations: list[tuple[float, float]] = []
        for ti, yi in zip(t[1:], y[1:], strict=True):
            p = _predict(s, ti - s.t, q)
            variance = p.p00 + q.noise
            k0 = p.p00 / variance
            k1 = p.p01 / variance
            miss = yi - p.level
            s = _Full(
                ti,
                p.level + k0 * miss,
                p.slope + k1 * miss,
                (1 - k0) * p.p00,
                (1 - k0) * p.p01,
                p.p11 - k1 * p.p01,
            )
            self.filtered.append(State(s.t, s.level, s.slope, s.p00))
            self.innovations.append((miss, variance))
        self._last = s

    def forecast(self, t: float) -> Band:
        """Predictive 80% band at day `t`; a `t` before the last observation uses the last state."""
        p = _predict(self._last, max(0.0, t - self._last.t), self.q)
        half = Z80 * math.sqrt(p.p00 + self.q.noise)
        return Band(p.level, p.level - half, p.level + half)


def band_scale(trend: LocalLinearTrend) -> float:
    """Root mean squared standardised miss; 1.0 (no evidence to rescale) with one observation."""
    if not trend.innovations:
        return 1.0
    return math.sqrt(sum(m * m / v for m, v in trend.innovations) / len(trend.innovations))
