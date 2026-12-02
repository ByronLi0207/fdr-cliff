"""Integrate BH under the Gaussian factor with an independent count recurrence."""

from collections import defaultdict
from functools import lru_cache
from itertools import product
from math import comb, cos, erf, erfc, exp, expm1, fsum, inf, log, log1p, pi, prod, sqrt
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
    return tuple(-inf if cutoff == 0 else inf if cutoff == 1 else normal.inv_cdf(cutoff)
                 for cutoff in bh_thresholds(m, q))


def conditional_gaussian_law(nulls, effects, q, rho, factor):
    """Joint law on conditioning the normal scores on a common factor value."""
    totals = (nulls,) + (1,) * len(effects)
    m = sum(totals)
    counts, sizes, strides, by_rank = _occupancy_plan(totals)
    common = sqrt(rho) * factor
    scale = sqrt(2 * (1 - rho))
    grids = []
    for effect in (0,) + tuple(effects):
        locations = [cutoff + effect + common for cutoff in _normal_grid(m, q)]
        if scale:
            tails = [(erfc(-value / scale) / 2, erfc(value / scale) / 2) for value in locations]
        else:
            tails = [(float(value >= 0), float(value < 0)) for value in locations]
        grids.append([(0., 1.)] + tails)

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


def _simpson_laws(evaluate, levels, limit):
    fine = max(levels)
    weighted = defaultdict(list)
    for i in range(2 * limit * fine + 1):
        factor = i / fine - limit
        for key, mass in evaluate(factor).items():
            weighted[key].append(mass)

    result = {}
    for level in levels:
        step = fine // level
        result[level] = {
            key: fsum(value * (1 if i in (0, 2 * limit * level) else 4 if i % 2 else 2)
                      for i, value in enumerate(values[::step])) / (3 * level)
            for key, values in weighted.items()
        }
    return result


def _legendre_polynomial(order, node):
    previous, value = 1., node
    for k in range(2, order + 1):
        previous, value = value, ((2 * k - 1) * node * value - (k - 1) * previous) / k
    return value, order * (previous - node * value) / (1 - node * node)


@lru_cache(maxsize=16)
def _legendre_rule(order):
    """Positive weights at the roots of the Legendre polynomial on [-1, 1]."""
    rule = []
    for k in range(1, order // 2 + 1):
        node = cos(pi * (k - .25) / (order + .5))
        for _ in range(24):
            value, derivative = _legendre_polynomial(order, node)
            step = value / derivative
            node -= step
            if abs(step) <= 4e-16:
                break
        else:
            raise ArithmeticError("Gauss–Legendre node failed to converge.")
        _, derivative = _legendre_polynomial(order, node)
        weight = 2 / ((1 - node * node) * derivative**2)
        rule.extend(((-node, weight), (node, weight)))
    if order % 2:
        _, derivative = _legendre_polynomial(order, 0.)
        rule.append((0., 2 / derivative**2))
    return tuple(sorted(rule))


def _legendre_grid(order, knots):
    rule = _legendre_rule(order)
    for a, b in zip(knots, knots[1:]):
        center, half = (a + b) / 2, (b - a) / 2
        for node, weight in rule:
            yield center + half * node, half * weight


def _threshold_knots(nulls, effects, q, rho, limit):
    # Conditional CDFs change most rapidly where a factor value centers
    # one score at a rank cutoff. Place panel edges on that local scale.
    scales = (-8, 0, 8)
    width = sqrt((1 - rho) / rho)
    load = sqrt(rho)
    knots = set(range(-limit, limit + 1))
    means = (0.,) + tuple(effects) if nulls else effects
    for cutoff in _normal_grid(nulls + len(effects), q):
        for effect in means:
            center = -(cutoff + effect) / load
            knots.update(knot for offset in scales
                         if -limit < (knot := center + offset * width) < limit)
    return sorted(knots)


def _legendre_laws(evaluate, levels, knots):
    result = {}
    for level in levels:
        weighted = defaultdict(list)
        for factor, weight in _legendre_grid(level, knots):
            for key, mass in evaluate(factor).items():
                weighted[key].append(weight * mass)
        result[level] = {key: fsum(terms) for key, terms in weighted.items()}
    return result


def integrate_gaussian_law(nulls, effects, q, rho, levels=(8, 16), limit=8):
    """Integrate the law on [-limit, limit], refining starting levels as needed.

    Use Simpson grids for resolved transitions and split Gauss–Legendre
    panels around conditional cutoff crossings for near-singular factors.
    Return the converged estimates keyed by the requested starting levels.
    """
    levels, _ = _simpson_levels(levels, limit)
    if not 0 <= rho <= 1:
        raise ValueError("Within-screen correlation must be in [0, 1].")
    effects = tuple(effects)
    knots = None
    if rho and min(levels) * sqrt((1 - rho) / rho) < 1:
        knots = _threshold_knots(nulls, effects, q, rho, limit)

    @lru_cache(maxsize=8192)
    def evaluate(factor):
        density = _normal_density(factor)
        return {key: density * mass for key, mass
                in conditional_gaussian_law(nulls, effects, q, rho, factor).items()}

    domain_mass = erf(limit / sqrt(2))
    omitted_mass = erfc(limit / sqrt(2))
    one_test_marginal = None
    if nulls + len(effects) == 1:
        mean = effects[0] if effects else 0.
        one_test_marginal = erfc(-(_normal_grid(1, q)[0] + mean) / sqrt(2)) / 2
    tolerance = 2e-12 if knots is None else 2e-13
    starting = levels if len(set(levels)) > 1 else (levels[0], 2 * levels[0])
    for refinement in (1, 2, 4, 8, 16, 32):
        working = tuple(level * refinement for level in starting)
        estimates = (_simpson_laws(evaluate, working, limit) if knots is None
                     else _legendre_laws(evaluate, working, knots))
        final = estimates[max(working)]
        discrepancy = max(abs(mass - law[key]) for law in estimates.values() for key, mass in final.items())
        mass_error = max(abs(fsum(law.values()) - domain_mass) for law in estimates.values())
        if max(discrepancy, mass_error) > tolerance:
            continue
        if one_test_marginal is not None:
            report_key = 1, nulls
            if any(abs(law[report_key] - one_test_marginal) > omitted_mass + tolerance
                   for law in estimates.values()):
                continue
        return {level: estimates[level * refinement] for level in levels}
    raise ArithmeticError("Gaussian factor integration failed its refinement or marginal check.")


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


@lru_cache(maxsize=128)
def _log_binomial_coefficient(n, k):
    return log(comb(n, k))


def _direct_binomial_overload(n, capacity, probability):
    """Use the mass at the cutoff and sum into decreasing probabilities."""
    if capacity < 0:
        return 1.
    if capacity >= n or probability == 0:
        return 0.
    if probability == 1:
        return 1.

    lower = capacity < (n + 1) * probability
    start = capacity if lower else capacity + 1
    stop, step = (0, -1) if lower else (n, 1)
    complement = 1 - probability
    term = total = 1.
    for k in range(start, stop, step):
        ratio = (k * complement / ((n - k + 1) * probability) if lower
                 else (n - k) * probability / ((k + 1) * complement))
        term *= ratio
        if total + term == total:
            break
        total += term
    log_tail = (_log_binomial_coefficient(n, start) + start * log(probability)
                + (n - start) * log1p(-probability) + log(total))
    return -expm1(min(0., log_tail)) if lower else min(1., exp(log_tail))


def _legendre_batch_overload(nulls, effects, q, rho, screens, order):
    limit = 8
    grid = tuple(_legendre_grid(order, range(-limit, limit + 1)))
    curve = [_conditional_list_probability(nulls, effects, q, rho, factor) for factor, _ in grid]
    normal_weights = [weight * _normal_density(factor) for factor, weight in grid]

    @lru_cache(maxsize=None)
    def conditional_rates(correlation):
        if correlation == 0.:
            rate = fsum(weight * p for weight, p in zip(normal_weights, curve))
            return (rate,) * len(grid)
        if correlation == rho:
            return curve
        loading = sqrt(correlation / rho)
        residual = sqrt(1 - correlation / rho)
        weighted_curve = [(factor, weight * p / residual) for (factor, weight), p in zip(grid, curve)]
        return [
            min(1., fsum(weighted_p * _normal_density((factor - loading * b) / residual)
                         for factor, weighted_p in weighted_curve))
            for b, _ in grid
        ]

    @lru_cache(maxsize=None)
    def overload(correlation, capacity):
        return fsum(weight * _direct_binomial_overload(screens, capacity, p)
                    for weight, p in zip(normal_weights, conditional_rates(correlation)))
    return overload


def batch_capacity_reference(nulls, effects, q, rho, screens, risk, benchmark_rows, *, sensitivity_correlations=()):
    """Verify the capacity bracket by a second quadrature and binomial calculation."""
    effects = tuple(effects)
    benchmark_rows = tuple(benchmark_rows)
    sensitivity_correlations = tuple(sensitivity_correlations)
    if any(not 0 <= correlation <= rho for correlation in sensitivity_correlations):
        raise ValueError("Cross-screen correlation must be between zero and the within-screen correlation.")
    orders = 20, 28
    coarse, fine = (_legendre_batch_overload(nulls, effects, q, rho, screens, order) for order in orders)
    checks = []
    for row in benchmark_rows:
        correlation, capacity = row["cross_screen_correlation"], row["minimum_capacity"]
        for tested, field in ((capacity - 1, "previous_overload"), (capacity, "calibrated_overload")):
            if tested < 0:
                continue
            probability = fine(correlation, tested)
            if any((p <= risk) != (tested == capacity) for p in (probability, coarse(correlation, tested))):
                raise ArithmeticError("The independent overload bracket did not reproduce the Simpson capacity.")
            checks.append({"cross_screen_correlation": correlation, "capacity": tested, "overload": probability,
                           "simpson_overload": row[field], "absolute_difference": abs(probability - row[field])})

    partial = next((row for row in benchmark_rows if 0 < row["cross_screen_correlation"] < rho), None)
    reference_capacity = partial["minimum_capacity"] - 1 if partial and partial["minimum_capacity"] else None
    sensitivity = []
    for correlation in sensitivity_correlations:
        lower, upper = -1, screens
        while upper - lower > 1:
            midpoint = (lower + upper) // 2
            if fine(correlation, midpoint) <= risk:
                upper = midpoint
            else:
                lower = midpoint
        sensitivity.append({
            "cross_screen_correlation": correlation, "capacity": upper, "overload": fine(correlation, upper),
            "previous_overload": fine(correlation, lower) if lower >= 0 else None,
            "overload_at_reference_capacity": (fine(correlation, reference_capacity)
                                               if reference_capacity is not None else None),
        })

    comparisons = [(row["cross_screen_correlation"], row["capacity"]) for row in checks]
    for row in sensitivity:
        comparisons.extend((row["cross_screen_correlation"], tested)
                           for tested in (reference_capacity, row["capacity"] - 1, row["capacity"])
                           if tested is not None and tested >= 0)
    max_order_gap = max(abs(fine(*point) - coarse(*point)) for point in comparisons)
    max_tail_gap = max(row["absolute_difference"] for row in checks)
    if max(max_order_gap, max_tail_gap) > 2e-10:
        raise ArithmeticError("Independent batch-tail comparison failed to converge.")
    return {"checks": checks, "sensitivity": sensitivity, "reference_capacity": reference_capacity,
            "orders": orders, "max_order_gap": max_order_gap, "max_tail_gap": max_tail_gap}
