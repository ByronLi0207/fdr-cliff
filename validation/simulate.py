"""Generate labeled synthetic screens and apply BH directly to each draw."""

from dataclasses import dataclass
from fractions import Fraction
from functools import lru_cache
from itertools import accumulate
from math import comb, erfc, exp, expm1, fsum, lgamma, log, log1p, sqrt
from random import Random
from typing import Callable, Sequence

from reference import normal_quantile


@dataclass
class Moments:
    n: int = 0
    positive_count: int = 0
    mean: float = 0.0
    sum_squared_deviations: float = 0.0

    def add(self, value: float) -> None:
        self.n += 1
        self.positive_count += value > 0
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
            "positive_count": self.positive_count,
        }


def binomial_inclusive_tail(n: int, hits: int, probability: float) -> float:
    """Return the smaller of P(X <= hits) and P(X >= hits) for a binomial X."""
    if probability == 0:
        return float(hits == 0)
    if probability == 1:
        return float(hits == n)
    log_mass = (lgamma(n + 1) - lgamma(hits + 1) - lgamma(n - hits + 1)
                + hits * log(probability) + (n - hits) * log1p(-probability))
    # Sum from the observed count away from the mode, starting at unit mass.
    # This avoids both a normal approximation and underflow in the terms.
    term = total = 1.0
    if hits <= (n + 1) * probability:
        for k in range(hits, 0, -1):
            term *= (k / (n - k + 1)) * ((1 - probability) / probability)
            if total + term == total:
                break
            total += term
    else:
        for k in range(hits, n):
            term *= ((n - k) / (k + 1)) * (probability / (1 - probability))
            if total + term == total:
                break
            total += term
    tail = exp(log_mass + log(total))
    other_tail = fsum((1.0, -tail, exp(log_mass)))
    return max(0.0, min(tail, other_tail, 1.0))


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


def condition_on_low_nulls(m: int, q: float, signals: int, band: int) -> tuple:
    """Return the conditioning mass and a generator restricted to possible true discoveries."""
    nulls = m - signals
    counts = range(max(0, band - signals), nulls + 1)
    target = Fraction(str(q))
    weights = [comb(nulls, k) * target**k * (1 - target)**(nulls - k) for k in counts]
    cumulative = tuple(float(mass) for mass in accumulate(weights))
    width = q / m

    def draw(rng: Random) -> list:
        low, = rng.choices(counts, cum_weights=cumulative)
        # Null labels are exchangeable, so the order of the two blocks can
        # be fixed without changing the true-discovery event.
        return ([q * (1 - rng.random()) for _ in range(low)]
                + [q + (1 - q) * (1 - rng.random()) for _ in range(nulls - low)]
                + [(band - rng.random()) * width for _ in range(signals)])

    return cumulative[-1], draw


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
def exact_bh_thresholds(m: int, q: float) -> tuple:
    target = Fraction(str(q))
    return tuple(target * j / m for j in range(1, m + 1))


@lru_cache(maxsize=128)
def bh_thresholds(m: int, q: float) -> tuple:
    return tuple(map(float, exact_bh_thresholds(m, q)))


def simulate_batch_counts(effects: Sequence[float], nulls: int, q: float, rho: float,
                          cross_correlation: float, screens: int, repetitions: int, seed: int) -> tuple:
    """Apply BH to raw Gaussian scores for each independent simulated batch."""
    all_effects = (0.,) * nulls + tuple(effects)
    if not 0 <= cross_correlation <= rho <= 1 or not 0 <= q <= 1:
        raise ValueError("Use 0 <= cross-screen correlation <= rho <= 1 and a target in [0, 1].")
    if q in (0, 1):
        return (screens if q == 1 else 0,) * repetitions
    score_cutoffs = tuple(-normal_quantile(t) for t in exact_bh_thresholds(len(all_effects), q))
    rng = Random(seed)
    gauss = rng.gauss
    batch_sd = sqrt(cross_correlation)
    screen_sd = sqrt(rho - cross_correlation)
    test_sd = sqrt(1 - rho)
    counts = []
    for _ in range(repetitions):
        batch_shift = batch_sd * gauss(0., 1.)
        lists = 0
        for _ in range(screens):
            shift = batch_shift + screen_sd * gauss(0., 1.)
            scores = sorted((effect + shift + test_sd * gauss(0., 1.) for effect in all_effects), reverse=True)
            # In descending score order, any BH crossing opens a list.
            lists += any(score >= cutoff for score, cutoff in zip(scores, score_cutoffs))
        counts.append(lists)
    return tuple(counts)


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
            if value < cutoff or (value == cutoff and Fraction(str(value)) <= exact_bh_thresholds(m, q)[j - 1]):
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
