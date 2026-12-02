"""Integrate BH under the Gaussian factor with an independent count recurrence."""

from collections import defaultdict
from functools import lru_cache
from itertools import accumulate, product
from math import comb, erfc, exp, fsum, log, log1p, pi, prod, sqrt
from statistics import NormalDist

from simulate import bh_thresholds


@lru_cache(maxsize=8)
def _occupancy_plan(totals):
    """Index grouped counts and record the stride for each group."""
    shape = tuple(total + 1 for total in totals)
    strides = tuple(prod(shape[axis + 1:]) for axis in range(len(shape)))
    counts = tuple(product(*(range(size) for size in shape)))
    sizes = tuple(map(sum, counts))
    by_rank = tuple(tuple(i for i, size in enumerate(sizes) if size == rank) for rank in range(sum(totals) + 1))
    return counts, sizes, strides, by_rank


def _binomial(count, p, s):
    return tuple(comb(count, k) * p**k * s**(count - k) for k in range(count + 1))


@lru_cache(maxsize=32)
def _normal_grid(m, q):
    normal = NormalDist()
    return tuple(normal.inv_cdf(cutoff) for cutoff in bh_thresholds(m, q))


def conditional_gaussian_law(nulls, effects, q, rho, factor):
    """Joint law on conditioning the normal scores on a common factor value."""
    totals = (nulls,) + (1,) * len(effects)
    m = sum(totals)
    counts, sizes, strides, by_rank = _occupancy_plan(totals)
    common = sqrt(rho) * factor
    scale = sqrt(2 * (1 - rho))
    grids = []
    for effect in (0,) + tuple(effects):
        z = [(cutoff + effect + common) / scale for cutoff in _normal_grid(m, q)]
        grids.append([(0., 1.)] + [(erfc(-value) / 2, erfc(value) / 2) for value in z])

    law = defaultdict(float)
    clear = [1.] * len(counts)
    for rank in range(m, -1, -1):
        prefix = [_binomial(total, *grid[rank]) for total, grid in zip(totals, grids)]
        for i in by_rank[rank]:
            mass = clear[i] * prod(row[count] for count, row in zip(counts[i], prefix))
            law[rank, counts[i][0]] += mass

        if rank == 0:
            break

        # The forward process adds occupants from the interval (t[r-1], t[r]].
        # Compute its backward expectation only over states without a crossing.
        for i, size in enumerate(sizes):
            if size >= rank:
                clear[i] = 0.
        for axis, (total, stride, grid) in enumerate(zip(totals, strides, grids)):
            if not total:
                continue
            previous_p, previous_s = grid[rank - 1]
            current_p, current_s = grid[rank]
            interval = current_p - previous_p if previous_p <= .5 else previous_s - current_s
            p = interval / previous_s if previous_s else 0.
            s = current_s / previous_s if previous_s else 1.
            weights = [_binomial(remaining, p, s) for remaining in range(total + 1)]
            # Ascending indices let us update in place: transitions only increase counts.
            for i, size in enumerate(sizes):
                if size < rank:
                    count = counts[i][axis]
                    probabilities = weights[total - count]
                    stop = min(total - count, rank - 1 - size)
                    clear[i] = sum(probabilities[k] * clear[i + k * stride] for k in range(stop + 1))
    return dict(law)


def integrate_gaussian_law(nulls, effects, q, rho, levels=(8, 16), limit=8):
    """Return laws from nested composite Simpson grids on [-limit, limit]."""
    fine = max(levels)
    weighted = defaultdict(list)
    for i in range(2 * limit * fine + 1):
        factor = i / fine - limit
        density = exp(-factor**2 / 2) / sqrt(2 * pi)
        law = conditional_gaussian_law(nulls, effects, q, rho, factor)
        for key, mass in law.items():
            weighted[key].append(density * mass)

    result = {}
    for level in levels:
        step = fine // level
        result[level] = {
            key: fsum(value * (1 if i in (0, 2 * limit * level) else 4 if i % 2 else 2)
                      for i, value in enumerate(values[::step])) / (3 * level)
            for key, values in weighted.items()
        }
    return result


def _batch_mass(screens, probability):
    if probability in (0., 1.):
        return [float(count == screens * probability) for count in range(screens + 1)]
    log_p, log_s = log(probability), log1p(-probability)
    mass = [exp(log(comb(screens, count)) + count * log_p + (screens - count) * log_s)
            for count in range(screens + 1)]
    total = fsum(mass)
    return [probability / total for probability in mass]


def capacity_tails(screens, capacity, probability):
    """Sum each binomial tail directly for independent screens."""
    mass = _batch_mass(screens, probability)
    return {"within": fsum(mass[:capacity + 1]), "overload": fsum(mass[capacity + 1:])}


def minimum_capacity(screens, probability, risk):
    """Find the smallest integer capacity with overload probability at most risk."""
    tail = accumulate(reversed(_batch_mass(screens, probability)))
    return next((screens - i for i, excess in enumerate(tail) if excess > risk), 0)
