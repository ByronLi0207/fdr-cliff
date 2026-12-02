"""Independent terminal-rank factorization for grouped independent tests."""

from collections import defaultdict
from fractions import Fraction
from functools import cache
from itertools import product
from math import comb, erfc, fsum, log, pi, prod, sqrt
from statistics import NormalDist
from sys import float_info
from typing import Dict, Sequence, Tuple


CDF = Tuple[Fraction, ...]
Group = Tuple[int, Sequence[Fraction]]
JointLaw = Dict[Tuple[int, int], Fraction]
ZERO = Fraction(0)
ONE = Fraction(1)


def band_cdf(m: int, band: int) -> CDF:
    """CDF at the BH grid for a uniform alternative within one band."""
    return tuple(Fraction(j >= band) for j in range(m + 1))


def split_cdf(m: int, band: int, early_fraction: Fraction) -> CDF:
    """CDF for a mixture of two adjacent uniform bands."""
    values = list(band_cdf(m, band + 1))
    values[band] = early_fraction
    return tuple(values)


def _mills_log_tail(x: float) -> float:
    # Repeated Gaussian integration by parts yields alternating terms.
    # In the region used here (x >= 32), the next term is below rounding error.
    terms = [1.0]
    for k in range(1, 10):
        terms.append(terms[-1] * (1 - 2 * k) / (x * x))
    return -x * x / 2 - log(x) - log(2 * pi) / 2 + log(fsum(terms))


def normal_quantile(probability: Fraction) -> float:
    """Evaluate a normal quantile at an interior, exact rational probability."""
    if probability > Fraction(1, 2):
        return -normal_quantile(1 - probability)
    rounded = float(probability)
    if rounded >= float_info.min:
        return NormalDist().inv_cdf(rounded)
    log_probability = log(probability.numerator) - log(probability.denominator)
    lo, hi = 32., sqrt(-2 * log_probability)
    for _ in range(55):
        mid = (lo + hi) / 2
        if _mills_log_tail(mid) > log_probability:
            lo = mid
        else:
            hi = mid
    return -(lo + hi) / 2


def gaussian_cdf(m: int, q: Fraction, effect: float, *, scale: float = 1.0) -> CDF:
    """Tabulate the one-sided Gaussian p-value CDF in double precision."""
    cdf = [ZERO]
    for j in range(1, m + 1):
        threshold = q * j / m
        if threshold in (ZERO, ONE) or (effect == 0 and scale == 1):
            cdf.append(threshold)
            continue
        z = normal_quantile(threshold) + effect
        cdf.append(Fraction(str(erfc(-z / (sqrt(2) * scale)) / 2)))
    return tuple(cdf)


def extreme_gaussian_log_cdf(q: float, effect: float) -> float:
    """Reference for the far tail of the one-test Gaussian model."""
    x = -(normal_quantile(Fraction(q)) + effect)
    if x < 40:
        raise ValueError("This reference is for standardized tail distances of at least 40.")
    return _mills_log_tail(x)


def terminal_law(m: int, q: Fraction, alternatives: Sequence[Group]) -> JointLaw:
    """Compute joint mass indexed by (terminal BH rank, false rejections).

    Factor each terminal event into counts at that rank and a reflected
    order-statistic event for the remaining tests. See README.md for the
    recursion and its relation to the published two-population formula.
    """
    nulls = m - sum(count for count, _ in alternatives)
    groups = ((nulls, tuple(q * j / m for j in range(m + 1))), *alternatives)
    totals = tuple(count for count, _ in groups)
    cdfs = tuple(cdf for _, cdf in groups)

    @cache
    def suffix_mass(remaining: Tuple[int, ...]) -> Fraction:
        rank = m - sum(remaining)
        available = prod((1 - cdf[rank])**count for count, cdf in zip(remaining, cdfs) if count)
        if not available:
            return ZERO
        blocked = ZERO
        for kept in product(*(range(count + 1) for count in remaining)):
            later_rank = m - sum(kept)
            if later_rank == rank:
                continue
            prefix = prod(
                comb(count, left) * (cdf[later_rank] - cdf[rank])**(count - left)
                for count, left, cdf in zip(remaining, kept, cdfs)
                if count > left
            )
            if prefix:
                blocked += prefix * suffix_mass(kept)
        return available - blocked

    law = defaultdict(Fraction)
    for remaining in product(*(range(count + 1) for count in totals)):
        rank = m - sum(remaining)
        prefix = prod(
            comb(count, left) * cdf[rank]**(count - left)
            for count, left, cdf in zip(totals, remaining, cdfs)
            if count > left
        )
        if prefix:
            mass = prefix * suffix_mass(remaining)
            if mass:
                law[rank, nulls - remaining[0]] += mass
    if sum(law.values()) != ONE or min(law.values()) < 0:
        raise ArithmeticError("Reference calculation did not produce a probability distribution")
    return dict(law)


def summarize(law: JointLaw) -> dict:
    """Sum relevant masses directly, including rare true-discovery events."""
    report = sum((mass for (rank, _), mass in law.items() if rank > 0), ZERO)
    with_true = sum((mass for (rank, false), mass in law.items() if rank > false), ZERO)
    false_only = sum((mass for (rank, false), mass in law.items() if rank == false and rank > 0), ZERO)
    fdr = sum((mass * false / rank for (rank, false), mass in law.items() if rank), ZERO)
    return {
        "reportProbability": report,
        "trueDiscoveryProbability": with_true,
        "falseOnlyProbability": false_only,
        "falseOnlyGivenReport": false_only / report if report else None,
        "fdr": fdr,
        "pfdr": fdr / report if report else None,
        "expectedTrueRejections": sum((mass * (rank - false) for (rank, false), mass in law.items()), ZERO),
        "expectedFalseRejections": sum((mass * false for (_, false), mass in law.items()), ZERO),
    }
