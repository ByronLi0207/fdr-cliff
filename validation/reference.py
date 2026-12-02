"""Independent terminal-rank factorization for grouped independent tests."""

from collections import defaultdict
from fractions import Fraction
from functools import cache
from itertools import product
from math import comb, erfc, fsum, log, pi, prod, sqrt
from statistics import NormalDist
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


def gaussian_cdf(m: int, q: Fraction, effect: float, *, scale: float = 1.0) -> CDF:
    """Tabulate the one-sided Gaussian p-value CDF in double precision."""
    normal = NormalDist()
    cdf = [ZERO]
    for j in range(1, m + 1):
        threshold = q * j / m
        if threshold in (ZERO, ONE):
            cdf.append(threshold)
            continue
        z = normal.inv_cdf(float(threshold)) + effect
        cdf.append(Fraction(str(erfc(-z / (sqrt(2) * scale)) / 2)))
    return tuple(cdf)


def extreme_gaussian_log_cdf(q: float, effect: float) -> float:
    """Reference for the far tail of the one-test Gaussian model."""
    x = -(NormalDist().inv_cdf(q) + effect)
    if x < 40:
        raise ValueError("This reference is for standardized tail distances of at least 40.")
    # Integrating the Gaussian tail by parts gives an alternating Mills
    # expansion. At x >= 40 the next term is smaller than binary64 error.
    terms = [1.0]
    for k in range(1, 10):
        terms.append(terms[-1] * (1 - 2 * k) / (x * x))
    return -x * x / 2 - log(x) - log(2 * pi) / 2 + log(fsum(terms))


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
