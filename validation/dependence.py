"""Integrate BH under the Gaussian factor with an independent count recurrence."""

from collections import defaultdict
from functools import lru_cache
from itertools import product
from math import comb, erfc, exp, fsum, pi, prod, sqrt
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


def _simpson_levels(levels, limit):
    levels = tuple(levels)
    if type(limit) is not int or limit <= 0:
        raise ValueError("The Simpson limit must be a positive integer.")
    if not levels or any(type(level) is not int or level <= 0 for level in levels):
        raise ValueError("Simpson levels must be positive integers.")
    fine = max(levels)
    if any(fine % level for level in levels):
        raise ValueError("Each Simpson level must divide the finest level.")
    return levels, fine


def integrate_gaussian_law(nulls, effects, q, rho, levels=(8, 16), limit=8):
    """Return laws from nested composite Simpson grids on [-limit, limit]."""
    levels, fine = _simpson_levels(levels, limit)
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
    # Relative weights decrease away from the mode. Starting there avoids
    # exponentiating a tiny starting mass and renormalizing it later.
    complement = 1 - probability
    mode = min(screens, int((screens + 1) * probability))
    mass = [0.] * (screens + 1)
    mass[mode] = 1.
    for k in range(mode, 0, -1):
        mass[k - 1] = mass[k] * (k * complement / ((screens - k + 1) * probability))
    for k in range(mode, screens):
        mass[k + 1] = mass[k] * ((screens - k) * probability / ((k + 1) * complement))
    total = fsum(mass)
    return [weight / total for weight in mass]


def capacity_tails(screens, capacity, probability):
    """Sum each binomial tail directly for independent screens."""
    mass = _batch_mass(screens, probability)
    return {"within": fsum(mass[:capacity + 1]), "overload": fsum(mass[capacity + 1:])}


def minimum_capacity(screens, probability, risk):
    """Find the smallest integer capacity with overload probability at most risk."""
    if not 0 <= probability <= 1 or not 0 <= risk <= 1:
        raise ValueError("Probability and risk must be in [0, 1].")
    if probability == 0 or risk == 1:
        return 0
    if probability == 1 or risk == 0:
        return screens

    # Each binomial mass has the same denominator. Compare tail numerators
    # to the risk in exact arithmetic, keeping the inclusive risk boundary.
    numerator, denominator = probability.as_integer_ratio()
    risk_numerator, risk_denominator = risk.as_integer_ratio()
    bound = risk_numerator * denominator**screens // risk_denominator
    complement = denominator - numerator
    mass = numerator**screens
    tail = 0
    for count in range(screens, 0, -1):
        tail += mass
        if tail > bound:
            return count
        mass = mass * count * complement // ((screens - count + 1) * numerator)
    return 0


def _simpson_grid(level, limit):
    last = 2 * limit * level
    denominator = 3 * level
    return [(i / level - limit, (1 if i in (0, last) else 4 if i % 2 else 2) / denominator)
            for i in range(last + 1)]


def _normal_density(x):
    return exp(-x * x / 2) / sqrt(2 * pi)


def _conditional_list_probability(nulls, effects, q, rho, factor):
    law = conditional_gaussian_law(nulls, effects, q, rho, factor)
    return min(1., fsum(mass for (rank, _), mass in law.items() if rank))


def _batch_distribution(screens, shared_fraction, grid, list_curve):
    normal_weights = [weight * _normal_density(factor) for factor, weight in grid]
    if shared_fraction == 0.:
        marginal = fsum(weight * p for weight, p in zip(normal_weights, list_curve))
        return _batch_mass(screens, marginal), marginal, 0.

    given_batch = list_curve
    if shared_fraction < 1.:
        # The original standardized screen factor, conditional on the batch
        # factor b, is N(sqrt(shared_fraction)*b, 1-shared_fraction).
        loading = sqrt(shared_fraction)
        residual = sqrt(1 - shared_fraction)
        inner = [(factor, weight * p / residual) for (factor, weight), p in zip(grid, list_curve)]
        given_batch = [min(1., fsum(weighted_p * _normal_density((factor - loading * b) / residual)
                                    for factor, weighted_p in inner))
                       for b, _ in grid]

    marginal = fsum(weight * p for weight, p in zip(normal_weights, given_batch))
    variance = fsum(weight * (p - marginal)**2 for weight, p in zip(normal_weights, given_batch))
    correlation = variance / (marginal * (1 - marginal)) if 0 < marginal < 1 else 0.
    mass = [0.] * (screens + 1)
    for weight, p in zip(normal_weights, given_batch):
        for count, conditional_mass in enumerate(_batch_mass(screens, p)):
            mass[count] += weight * conditional_mass
    return mass, marginal, correlation


def _overload_curve(mass):
    excess = [0.] * len(mass)
    for count in range(len(mass) - 1, 0, -1):
        excess[count - 1] = excess[count] + mass[count]
    return excess


def batch_dependence_checks(nulls, effects, q, rho, screens, capacity, risk, *, levels=(64, 128), limit=8):
    """Compare independent, partially shared, and fully shared Gaussian factor batches."""
    levels, fine = _simpson_levels(levels, limit)
    finest_grid = _simpson_grid(fine, limit)
    finest_curve = [_conditional_list_probability(nulls, effects, q, rho, factor)
                    for factor, _ in finest_grid]
    rows = []
    baseline = None
    max_gap = 0.
    marginal_gap = 0.
    mass_gap = 0.
    for shared_fraction in ((0., .1, 1.) if rho > 0 else (0.,)):
        by_level = {}
        for level in levels:
            curve = finest_curve[::fine // level]
            grid = _simpson_grid(level, limit)
            mass, marginal, correlation = _batch_distribution(screens, shared_fraction, grid, curve)
            by_level[level] = (_overload_curve(mass), marginal, correlation)
            mass_gap = max(mass_gap, abs(fsum(mass) - 1.))

        excess, marginal, correlation = by_level[fine]
        calibrated = minimum_capacity(screens, marginal, risk) if shared_fraction == 0. else next(
            slots for slots, overload in enumerate(excess) if overload <= risk)
        row_gap = max(abs(a - b) for coarser, _, _ in by_level.values() for a, b in zip(coarser, excess))
        max_gap = max(max_gap, row_gap)
        if baseline is None:
            baseline = marginal
        marginal_gap = max(marginal_gap, abs(baseline - marginal))
        rows.append({
            "cross_screen_correlation": shared_fraction * rho,
            "mean_lists": screens * marginal,
            "report_indicator_correlation": correlation,
            "reference_overload": excess[capacity],
            "minimum_capacity": calibrated,
            "previous_overload": excess[calibrated - 1] if calibrated else None,
            "calibrated_overload": excess[calibrated],
            "tail_refinement_gap": row_gap,
        })
    return {
        "rows": rows,
        "quadrature": {
            "intervals_per_unit": levels,
            "limit": limit,
            "maximum_tail_refinement_gap": max_gap,
            "maximum_marginal_gap": marginal_gap,
            "maximum_total_mass_gap": mass_gap,
        },
    }
