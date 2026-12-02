"""Integrate BH under the Gaussian factor with an independent count recurrence."""

from collections import defaultdict
from functools import lru_cache
from itertools import product
from math import comb, cos, erf, erfc, exp, expm1, fsum, inf, log, log1p, pi, prod, sqrt, ulp

from reference import normal_quantile
from simulate import exact_bh_thresholds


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
    return tuple(-inf if cutoff == 0 else inf if cutoff == 1 else normal_quantile(cutoff)
                 for cutoff in exact_bh_thresholds(m, q))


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


def _cutoff_centers(nulls, effects, q, rho):
    load = sqrt(rho)
    means = (0.,) + tuple(effects) if nulls else effects
    return tuple(-(cutoff + effect) / load for cutoff in _normal_grid(nulls + len(effects), q)
                 for effect in means)


def _transition_knots(centers, width, limit, base):
    # Put panel edges around each transition and at its center.
    knots = set(base)
    for center in centers:
        knots.update(knot for offset in (-8, 0, 8)
                     if -limit < (knot := center + offset * width) < limit)
    return sorted(knots)


def _threshold_knots(nulls, effects, q, rho, limit):
    return _transition_knots(_cutoff_centers(nulls, effects, q, rho), sqrt((1 - rho) / rho),
                             limit, range(-limit, limit + 1))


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
    if screens == 1:
        return [1. - probability, probability]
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


def _has_exact_independent_null_rate(nulls, effects, rho):
    # Simes gives q for independent uniform nulls, and identical null
    # scores report exactly when their common p-value is at most q.
    return nulls > 0 and not effects and (nulls == 1 or rho in (0., 1.))


def _conditional_batch_rates(nulls, effects, q, rho, correlation, grid, screen_grid,
                             screen_rate, resolution, limit):
    """Evaluate the list probability conditional on each batch factor."""
    if correlation == 0. and _has_exact_independent_null_rate(nulls, effects, rho):
        return [float(q)] * len(grid)
    tests = nulls + len(effects)
    if tests == 1 or rho == 1.:
        # With one test or a completely shared within-screen score, every
        # cutoff is a condition on the same score after effects are ranked.
        ordered_effects = sorted((0.,) * nulls + effects, reverse=True)
        center = max(cutoff + effect for cutoff, effect in zip(_normal_grid(tests, q), ordered_effects))
        loading = sqrt(correlation)
        scale = sqrt(2 * (1 - correlation))
        return [erfc(-(center + loading * b) / scale) / 2 if scale else float(center + b >= 0)
                for b, _ in grid]
    if correlation == 0.:
        marginal = fsum(weight * _normal_density(w) * screen_rate(w) for w, weight in screen_grid)
        return [marginal] * len(grid)
    if correlation == rho:
        return [screen_rate(b) for b, _ in grid]

    loading = sqrt(correlation / rho)
    residual = sqrt((rho - correlation) / rho)
    if residual * resolution >= 1:
        inner = [(w, weight * screen_rate(w) / residual) for w, weight in screen_grid]
        return [min(1., fsum(weighted_p * _normal_density((w - loading * b) / residual)
                             for w, weighted_p in inner)) for b, _ in grid]

    # Change variables when the conditional density is too narrow for the
    # screen grid. W given B=b is loading*b + residual*U for U standard normal.
    centers = _cutoff_centers(nulls, effects, q, rho)
    width = sqrt((1 - rho) / rho) / residual
    order = max(12, resolution)
    base = (-limit, 0, limit) if limit <= 4 else (-limit, -4, 0, 4, limit)
    rates = []
    for b, _ in grid:
        mean = loading * b
        nodes = (_transition_knots(((center - mean) / residual for center in centers), width, limit, base)
                 if width * order < 1 else base)
        rates.append(min(1., fsum(weight * _normal_density(u) * screen_rate(mean + residual * u)
                                  for u, weight in _legendre_grid(order, nodes))))
    return rates


def _exact_batch_atom(nulls, effects, q, correlation):
    # These cases have only the empty and full batch counts in their support.
    if q in (0, 1) or (nulls > 0 and not effects and correlation == 1):
        return q
    return None


def _batch_distribution(screens, correlation, grid, given_batch, atom):
    if atom is not None:
        mass = [0.] * (screens + 1)
        mass[0] = 1 - atom
        mass[-1] += atom
        return mass, atom, float(0 < atom < 1)
    normal_weights = [weight * _normal_density(factor) for factor, weight in grid]
    if correlation == 0.:
        # At independence the factor is irrelevant. In particular, avoid
        # multiplying the already integrated marginal by a second normal mass.
        marginal = given_batch[0]
        return _batch_mass(screens, marginal), marginal, 0.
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


def _batch_capacity(screens, q, correlation, marginal, risk, excess):
    if q == 0 or risk == 1:
        return 0
    if q == 1 or risk == 0:
        # For positive q, any Gaussian screen has positive chance of a
        # list. Simultaneous reporting in all screens is in the support.
        return screens
    if correlation == 0.:
        return minimum_capacity(screens, marginal, risk)
    return next(slots for slots, overload in enumerate(excess) if overload <= risk)


def _batch_truncation_bound(nulls, effects, rho, correlation, limit, screens):
    omitted = erfc(limit / sqrt(2))
    # An omitted inner normal mass can change a binomial tail by at most
    # N times the missing conditional probability, by coupling its trials.
    # The inner expectation is analytic for one test, and absent at h=rho.
    if nulls + len(effects) > 1 and 0 < correlation < rho:
        omitted *= 1 + screens
    return omitted


def _tail_separates_risk(estimates, risk, truncation, feasible):
    lower, upper = min(estimates), max(estimates)
    refinement = upper - lower + 4 * ulp(upper)
    # Omitting positive normal contributions can only reduce an exact tail.
    return (upper + refinement + truncation <= risk if feasible
            else lower - refinement > risk)


def batch_dependence_checks(nulls, effects, q, rho, screens, capacity, risk, *, levels=(64, 128), limit=8):
    """Compare batch laws only after probability and capacity checks converge."""
    levels, _ = _simpson_levels(levels, limit)
    if not 0 <= rho <= 1 or not 0 <= risk <= 1:
        raise ValueError("Correlation and risk must be in [0, 1].")
    if not 0 <= capacity <= screens:
        raise ValueError("Capacity must be between zero and the batch size.")
    tolerance = 2e-12
    if erfc(limit / sqrt(2)) > tolerance:
        raise ArithmeticError("The truncated Gaussian mass exceeds the batch convergence tolerance.")
    effects = tuple(effects)
    starting = levels if len(set(levels)) > 1 else (levels[0], 2 * levels[0])
    split = rho and min(starting) * sqrt((1 - rho) / rho) < 1
    knots = _threshold_knots(nulls, effects, q, rho, limit) if split else None
    if split:
        starting = tuple(max(4, level // 4) for level in starting)
        if len(set(starting)) == 1:
            starting = (starting[0], 2 * starting[0])
    shared = (0., .1 * rho, rho) if rho else (0.,)

    @lru_cache(maxsize=8192)
    def screen_rate(factor):
        return _conditional_list_probability(nulls, effects, q, rho, factor)

    for refinement in (1, 2, 4, 8):
        working = tuple(level * refinement for level in starting)
        grids = [(level, tuple(_legendre_grid(level, knots)) if split else _simpson_grid(level, limit))
                 for level in working]
        fine_index = working.index(max(working))
        rows = []
        mass_gap = max_gap = marginal_gap = 0.
        capacities_agree = brackets_separated = True
        truncation_limited = False
        for correlation in shared:
            atom = _exact_batch_atom(nulls, effects, q, correlation)
            estimates = []
            for level, grid in grids:
                rates = (_conditional_batch_rates(nulls, effects, q, rho, correlation, grid, grid,
                                                  screen_rate, level, limit) if atom is None else None)
                mass, marginal, indicator_correlation = _batch_distribution(screens, correlation, grid, rates, atom)
                excess = _overload_curve(mass)
                calibrated = _batch_capacity(screens, q, correlation, marginal, risk, excess)
                mass_gap = max(mass_gap, abs(fsum(mass) - 1.))
                estimates.append((excess, marginal, indicator_correlation, calibrated))

            excess, marginal, indicator_correlation, calibrated = estimates[fine_index]
            row_gap = max(abs(a - b) for earlier, _, _, _ in estimates for a, b in zip(earlier, excess))
            max_gap = max(max_gap, row_gap)
            baseline = rows[0]["mean_lists"] / screens if rows and screens else marginal
            marginal_gap = max(marginal_gap, *(abs(p - baseline) for _, p, _, _ in estimates))
            capacities_agree &= all(candidate == calibrated for _, _, _, candidate in estimates)
            if correlation and 0 < risk < 1 and atom is None:
                omitted = _batch_truncation_bound(nulls, effects, rho, correlation, limit, screens)
                for slots, feasible in ((calibrated - 1, False), (calibrated, True)):
                    if 0 <= slots < screens:
                        values = [earlier[slots] for earlier, _, _, _ in estimates]
                        brackets_separated &= _tail_separates_risk(values, risk, omitted, feasible)
                truncation_limited |= calibrated < screens and risk <= omitted
            rows.append({
                "cross_screen_correlation": correlation,
                "mean_lists": screens * marginal,
                "report_indicator_correlation": indicator_correlation,
                "reference_overload": excess[capacity],
                "minimum_capacity": calibrated,
                "previous_overload": excess[calibrated - 1] if calibrated else None,
                "calibrated_overload": excess[calibrated],
                "tail_refinement_gap": row_gap,
            })
        if max(max_gap, marginal_gap, mass_gap) <= tolerance and capacities_agree:
            if truncation_limited:
                raise ArithmeticError("The Gaussian truncation bound is too large to resolve the batch risk threshold.")
            if not brackets_separated:
                continue
            return {
                "rows": rows,
                "quadrature": {
                    "method": "split-gauss-legendre" if split else "simpson",
                    "intervals_per_unit": working if not split else None,
                    "orders": working if split else None,
                    "limit": limit,
                    "maximum_tail_refinement_gap": max_gap,
                    "maximum_marginal_gap": marginal_gap,
                    "maximum_total_mass_gap": mass_gap,
                },
            }
    raise ArithmeticError("Batch integration failed its refinement, mass, marginal or capacity check.")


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
    if n == 1:
        return probability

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

    def grid_at(correlation):
        split = correlation and order * sqrt((1 - correlation) / correlation) < 1
        knots = (_threshold_knots(nulls, effects, q, correlation, limit) if split
                 else range(-limit, limit + 1))
        return tuple(_legendre_grid(order, knots))

    screen_grid = grid_at(rho)

    @lru_cache(maxsize=8192)
    def screen_rate(factor):
        return _conditional_list_probability(nulls, effects, q, rho, factor)

    @lru_cache(maxsize=None)
    def weighted_rates(correlation):
        grid = screen_grid if correlation == rho else grid_at(correlation)
        rates = _conditional_batch_rates(nulls, effects, q, rho, correlation, grid, screen_grid,
                                         screen_rate, order, limit)
        if correlation == 0.:
            return ((1., rates[0]),)
        return tuple((weight * _normal_density(factor), p) for (factor, weight), p in zip(grid, rates))

    @lru_cache(maxsize=None)
    def overload(correlation, capacity):
        if capacity < 0:
            return 1.
        if capacity >= screens:
            return 0.
        atom = _exact_batch_atom(nulls, effects, q, correlation)
        if atom is not None:
            return atom
        return fsum(weight * _direct_binomial_overload(screens, capacity, p)
                    for weight, p in weighted_rates(correlation))
    return overload


def batch_overload_probability(nulls, effects, q, rho, screens, correlation, capacity):
    """Return a batch overload probability after independent grid refinement."""
    if not 0 <= correlation <= rho <= 1:
        raise ValueError("Cross-screen correlation must be between zero and the within-screen correlation.")
    effects = tuple(effects)
    previous = None
    for order in (20, 28, 40, 56):
        value = _legendre_batch_overload(nulls, effects, q, rho, screens, order)(correlation, capacity)
        if previous is not None and abs(value - previous) <= 2e-10:
            return value
        previous = value
    raise ArithmeticError("Batch overload probability failed its Gauss–Legendre refinement check.")


def batch_capacity_reference(nulls, effects, q, rho, screens, risk, benchmark_rows, *, sensitivity_correlations=()):
    """Verify the capacity bracket by a second quadrature and binomial calculation."""
    effects = tuple(effects)
    benchmark_rows = tuple(benchmark_rows)
    sensitivity_correlations = tuple(sensitivity_correlations)
    if any(not 0 <= correlation <= rho for correlation in sensitivity_correlations):
        raise ValueError("Cross-screen correlation must be between zero and the within-screen correlation.")
    orders = 20, 28
    coarse, fine = (_legendre_batch_overload(nulls, effects, q, rho, screens, order) for order in orders)
    independent_capacity = (minimum_capacity(screens, float(q), risk)
                            if _has_exact_independent_null_rate(nulls, effects, rho) else None)

    def feasible(integral, correlation, capacity):
        if capacity < 0:
            return False
        if risk == 0:
            return q == 0 or capacity >= screens
        if correlation == 0. and independent_capacity is not None:
            return capacity >= independent_capacity
        return integral(correlation, capacity) <= risk

    def check_threshold(correlation, capacity, expected):
        if any(feasible(integral, correlation, capacity) != expected for integral in (fine, coarse)):
            raise ArithmeticError("The independent overload estimates disagree on the capacity bracket.")
        atom = _exact_batch_atom(nulls, effects, q, correlation)
        if correlation and 0 < risk < 1 and atom is None and 0 <= capacity < screens:
            values = (coarse(correlation, capacity), fine(correlation, capacity))
            omitted = _batch_truncation_bound(nulls, effects, rho, correlation, 8, screens)
            if not _tail_separates_risk(values, risk, omitted, expected):
                raise ArithmeticError("Independent batch-tail uncertainty overlaps the risk threshold.")

    checks = []
    for row in benchmark_rows:
        correlation, capacity = row["cross_screen_correlation"], row["minimum_capacity"]
        for tested, field in ((capacity - 1, "previous_overload"), (capacity, "calibrated_overload")):
            if tested < 0:
                continue
            probability = fine(correlation, tested)
            check_threshold(correlation, tested, tested == capacity)
            checks.append({"cross_screen_correlation": correlation, "capacity": tested, "overload": probability,
                           "simpson_overload": row[field], "absolute_difference": abs(probability - row[field])})

    partial = next((row for row in benchmark_rows if 0 < row["cross_screen_correlation"] < rho), None)
    reference_capacity = partial["minimum_capacity"] - 1 if partial and partial["minimum_capacity"] else None
    sensitivity = []
    for correlation in sensitivity_correlations:
        lower, upper = -1, screens
        while upper - lower > 1:
            midpoint = (lower + upper) // 2
            if feasible(fine, correlation, midpoint):
                upper = midpoint
            else:
                lower = midpoint
        check_threshold(correlation, upper, True)
        if lower >= 0:
            check_threshold(correlation, lower, False)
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
