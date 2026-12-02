"""Exact terminal-rank law using nonnegative reverse interval allocation."""

from fractions import Fraction
from itertools import product
from math import comb, prod
from typing import Sequence

from reference import Group, JointLaw


def nonnegative_terminal_law(m: int, q: Fraction, alternatives: Sequence[Group]) -> JointLaw:
    """Evaluate the same suffix event as terminal_law without subtraction of event masses."""
    groups = ((m - sum(n for n, _ in alternatives), tuple(q * r / m for r in range(m + 1))),
              *alternatives)
    sizes, grids = zip(*groups)
    empty = (0,) * len(groups)
    active = {empty: Fraction(1)}
    law = {}

    for depth in range(m + 1):
        rank = m - depth
        if depth:
            # Scan (t_m, 1], then (t_{m-1}, t_m], and so on. Store the
            # probability for any fixed labeled subset of each count vector.
            widths = [cdf[rank + 2] - cdf[rank + 1] if depth > 1 else 1 - cdf[m]
                      for cdf in grids]
            powers = [[width**k for k in range(size + 1)] for width, size in zip(widths, sizes)]
            next_active = {}
            for counts, mass in active.items():
                choices = [range(size - count + 1) if width else (0,)
                           for size, count, width in zip(sizes, counts, widths)]
                for additions in product(*choices):
                    combined = tuple(count + add for count, add in zip(counts, additions))
                    if sum(combined) < depth:
                        continue
                    factor = prod(comb(total, add) * power[add]
                                  for total, add, power in zip(combined, additions, powers))
                    next_active[combined] = next_active.get(combined, 0) + mass * factor
            active = next_active

        for remaining, suffix in active.items():
            if sum(remaining) != depth:
                continue
            rejected = tuple(size - count for size, count in zip(sizes, remaining))
            factor = prod(comb(size, count) * cdf[rank]**count
                          for size, count, cdf in zip(sizes, rejected, grids))
            if factor:
                cell = rank, rejected[0]
                law[cell] = law.get(cell, 0) + suffix * factor
    return law
