"""Generate labeled synthetic screens and apply BH directly to each draw."""

from dataclasses import dataclass
from fractions import Fraction
from functools import lru_cache
from math import erfc, expm1, log, sqrt
from random import Random
from typing import Callable, Sequence


@dataclass
class Moments:
    n: int = 0
    mean: float = 0.0
    sum_squared_deviations: float = 0.0

    def add(self, value: float) -> None:
        self.n += 1
        delta = value - self.mean
        self.mean += delta / self.n
        self.sum_squared_deviations += delta * (value - self.mean)

    def estimate(self) -> dict:
        n = self.n
        # For a bounded outcome Y, E[Y] <= P(Y > 0). Zero positive outcomes
        # give the one-sided exact binomial bound for P(Y > 0).
        return {
            "estimate": self.mean if n else None,
            "mcse": sqrt(self.sum_squared_deviations / (n * (n - 1))) if n > 1 else None,
            "zero_event_upper_95": -expm1(log(0.05) / n) if n and self.mean == 0 else None,
            "effective_repetitions": n,
        }


def uniform_band_draws(
    rng: Random, m: int, q: float, signals: int, band: int, early_fraction: float = 1.0
) -> list:
    width = q / m
    nulls = [1 - rng.random() for _ in range(m - signals)]
    signal_values = []
    for _ in range(signals):
        index = band if rng.random() < early_fraction else band + 1
        signal_values.append((index - rng.random()) * width)
    return nulls + signal_values


def gaussian_draws(rng: Random, effects: Sequence[float]) -> list:
    return [erfc(rng.gauss(effect, 1) / sqrt(2)) / 2 for effect in effects]


def shared_factor_gaussian_draws(rng: Random, effects: Sequence[float], rho: float) -> list:
    common = sqrt(rho) * rng.gauss(0, 1)
    residual_scale = sqrt(1 - rho)
    return [
        erfc((effect + common + residual_scale * rng.gauss(0, 1)) / sqrt(2)) / 2
        for effect in effects
    ]


@lru_cache(maxsize=128)
def _exact_bh_thresholds(m: int, q: float) -> tuple:
    target = Fraction(str(q))
    return tuple(target * j / m for j in range(1, m + 1))


@lru_cache(maxsize=128)
def bh_thresholds(m: int, q: float) -> tuple:
    return tuple(map(float, _exact_bh_thresholds(m, q)))


def simulate(
    draw_screen: Callable[[Random], list], q: float, nulls: int, repetitions: int, seed: int
) -> dict:
    rng = Random(seed)
    unconditional = {name: Moments() for name in ("reportProbability", "trueDiscoveryProbability", "falseOnlyProbability", "fdr")}
    conditional = {name: Moments() for name in ("falseOnlyGivenReport", "pfdr")}
    reports = 0
    for _ in range(repetitions):
        ordered = sorted((value, i) for i, value in enumerate(draw_screen(rng)))
        m = len(ordered)
        rank = 0
        for j, ((value, _), cutoff) in enumerate(zip(ordered, bh_thresholds(m, q)), 1):
            # A floating-point tie is ambiguous if the exact cutoff rounded up.
            if value < cutoff or (value == cutoff and Fraction(str(value)) <= _exact_bh_thresholds(m, q)[j - 1]):
                rank = j
        false = sum(i < nulls for _, i in ordered[:rank])
        fdp = false / rank if rank else 0
        false_only = rank == false and rank > 0
        unconditional["reportProbability"].add(rank > 0)
        unconditional["trueDiscoveryProbability"].add(rank > false)
        unconditional["falseOnlyProbability"].add(false_only)
        unconditional["fdr"].add(fdp)
        if rank:
            reports += 1
            conditional["falseOnlyGivenReport"].add(false_only)
            conditional["pfdr"].add(fdp)

    rows = []
    for moments in (unconditional, conditional):
        for metric, tally in moments.items():
            rows.append({"metric": metric, **tally.estimate()})
    return {"seed": seed, "repetitions": repetitions, "reports": reports, "estimates": rows}
