"""Regenerate the exact, cross-implementation and simulation evidence."""

import csv
import json
import os
import subprocess
from dataclasses import dataclass
from fractions import Fraction as Q
from math import asin, erfc, expm1, fsum, isfinite, log, pi, sqrt
from pathlib import Path
from statistics import NormalDist
from typing import Optional, Tuple

from dependence import (batch_capacity_reference, batch_dependence_checks, batch_overload_probability, capacity_tails,
                        integrate_gaussian_law, minimum_capacity)
from figure import build_split_curves, draw_sensitivity
from nonnegative_reference import nonnegative_terminal_law
from reference import band_cdf, extreme_gaussian_log_cdf, gaussian_cdf, split_cdf, summarize, terminal_law
from simulate import (binomial_inclusive_tail, condition_on_low_nulls, gaussian_draws,
                      shared_factor_gaussian_draws, simulate, simulate_batch_counts, uniform_band_draws)


OUTPUT = Path(__file__).resolve().parent
M = 24
SIGNALS = 3
DEFAULT_Q = Q(1, 20)
SMALL_Q = Q(1, 100_000_000)
EFFECTS = (1, 2, 3)
EARLY_FRACTIONS = tuple(Q(i, 4) for i in range(5))
ENGINE_TOLERANCE = 2e-12
RELATIVE_TRUE_TOLERANCE = 2e-8
SIMULATION_REPETITIONS = 100_000
RARE_EVENT_REPETITIONS = 1_000_000
SIMULATION_MAX_SE = 5
BINOMIAL_TAIL_LIMIT = erfc(SIMULATION_MAX_SE / sqrt(2)) / 2
BINOMIAL_METRICS = {"reportProbability", "trueDiscoveryProbability", "falseOnlyProbability",
                    "falseOnlyGivenReport", "pairedReportGain"}
FACTOR_LEVELS = (8, 16)
FACTOR_LIMIT = 8
FACTOR_ABSOLUTE_TOLERANCE = 2e-12


@dataclass(frozen=True)
class Scenario:
    id: str
    kind: str
    q: Q = DEFAULT_Q
    band: Optional[int] = None
    early_fraction: Optional[Q] = None
    effects: Tuple[float, ...] = ()

    @property
    def signals(self) -> int:
        return len(self.effects) if self.kind == "gaussian" else 0 if self.kind == "null" else SIGNALS

    def alternatives(self) -> tuple:
        if self.kind == "moving":
            return ((self.signals, band_cdf(M, self.band)),)
        if self.kind == "split":
            return ((self.signals, split_cdf(M, self.band, self.early_fraction)),)
        if self.kind == "gaussian":
            return tuple((1, gaussian_cdf(M, self.q, effect)) for effect in self.effects)
        return ()

    def parameters(self) -> dict:
        row = {"id": self.id, "kind": self.kind, "m": M, "q": float(self.q), "signals": self.signals}
        if self.band is not None:
            row["band"] = self.band
        if self.early_fraction is not None:
            row["early_fraction"] = float(self.early_fraction)
        if self.effects:
            row["effects"] = list(self.effects)
        return row


def grid() -> dict:
    return {
        "moving_band": [Scenario(f"band-{band}", "moving", band=band) for band in range(1, M + 1)],
        "split_band": [
            Scenario(f"split-{band}-early-{float(early):g}", "split", band=band, early_fraction=early)
            for band in (3, 4, 5) for early in EARLY_FRACTIONS
        ],
        "fixed_gaussian": [
            Scenario(f"gaussian-q-{float(q):g}", "gaussian", q=q, effects=EFFECTS)
            for q in (Q(1, 200), Q(1, 100), Q(1, 40), DEFAULT_Q, Q(3, 40), Q(1, 10), Q(3, 20), Q(1, 5))
        ],
        "fixed_q_effects": [
            Scenario("gaussian-weak", "gaussian", effects=(0.5, 1, 1.5)),
            Scenario("gaussian-equal-mean", "gaussian", effects=(2, 2, 2)),
        ],
        "small_q": [
            Scenario(f"small-q-band-{band}", "moving", q=SMALL_Q, band=band) for band in (3, 4, 5, 12)
        ] + [
            Scenario(f"small-q-split-4-early-{float(early):g}", "split", q=SMALL_Q, band=4, early_fraction=early)
            for early in EARLY_FRACTIONS
        ],
        "boundary": [Scenario("all-null", "null"), Scenario("small-q-all-null", "null", q=SMALL_Q)],
    }


def human_row(case: Scenario, summary: dict) -> dict:
    items = summary["expectedTrueRejections"] + summary["expectedFalseRejections"]
    report = summary["reportProbability"]
    return {
        **case.parameters(),
        "summary": {key: float(value) if value is not None else None for key, value in summary.items()},
        "expected_items_per_list": float(items / report) if report else None,
        "per_1000": {
            "report": float(report * 1000),
            "with_true": float(summary["trueDiscoveryProbability"] * 1000),
            "all_false": float(summary["falseOnlyProbability"] * 1000),
            "items": float(items * 1000),
        },
    }


def smooth_band_checks(summaries: dict) -> dict:
    q = DEFAULT_Q
    fdr = q * (M - SIGNALS) / M
    bands = (4, 5)
    normal = NormalDist()
    centers = [-normal.inv_cdf(float(q * Q(2 * band - 1, 2 * M))) for band in bands]
    center_distance = abs(centers[1] - centers[0])
    rows = []
    for scale in (.01, .025, .05, .1, .25, .5, 1.):
        band_rows = []
        for band, center in zip(bands, centers):
            cdf = gaussian_cdf(M, q, center, scale=scale)
            groups = ((SIGNALS, cdf),)
            law = terminal_law(M, q, groups)
            if law != nonnegative_terminal_law(M, q, groups):
                raise ArithmeticError(f"Smooth band {band} disagreed at scale {scale}")
            summary = summarize(law)
            in_band = cdf[band] - cdf[band - 1]
            bound = 1 - in_band**SIGNALS
            gap = abs(summary["reportProbability"] - summaries[f"band-{band}"]["reportProbability"])
            if summary["fdr"] != fdr or gap > bound:
                raise ArithmeticError(f"Smooth band {band} failed its coupling bound at scale {scale}")
            band_rows.append({"band": band, "mean_z": center, "one_signal_in_band": float(in_band),
                              "outside_cluster_probability": float(bound),
                              "report_probability_gap": float(gap), "pfdr": float(summary["pfdr"])})
        rows.append({"signal_sd": scale, "sd_over_center_spacing": scale / center_distance,
                     "bands": band_rows, "pfdr_gap": band_rows[1]["pfdr"] - band_rows[0]["pfdr"]})
    return {"q": float(q), "fdr": float(fdr), "m": M, "signals": SIGNALS,
            "band_center_distance_z": center_distance, "rows": rows}


def reference_checks(cases: list, laws: dict, summaries: dict) -> dict:
    nonnegative_names = ("all-null", "band-4", "band-5", "band-12", "split-4-early-0.5", "gaussian-q-0.05")
    nonnegative_cells = 0
    for case in cases:
        summary = summaries[case.id]
        if summary["fdr"] != case.q * (M - case.signals) / M:
            raise ArithmeticError(f"Exact BH FDR identity failed for {case.id}")
        if summary["reportProbability"] != summary["trueDiscoveryProbability"] + summary["falseOnlyProbability"]:
            raise ArithmeticError(f"Report composition failed for {case.id}")
        if case.id in nonnegative_names:
            positive_law = nonnegative_terminal_law(M, case.q, case.alternatives())
            if positive_law != laws[case.id]:
                raise ArithmeticError(f"Exact nonnegative law disagreed for {case.id}")
            nonnegative_cells += len(positive_law)

    adjacent_cases = 0
    for case in cases:
        if case.kind != "split":
            continue
        cluster_weight = case.early_fraction**case.signals
        left_id = f"band-{case.band}" if case.q == DEFAULT_Q else f"small-q-band-{case.band}"
        right_id = f"band-{case.band + 1}" if case.q == DEFAULT_Q else f"small-q-band-{case.band + 1}"
        left, right, actual = laws[left_id], laws[right_id], laws[case.id]
        for key in left.keys() | right.keys() | actual.keys():
            expected = cluster_weight * left.get(key, 0) + (1 - cluster_weight) * right.get(key, 0)
            if expected != actual.get(key, 0):
                raise ArithmeticError(f"Adjacent-band mixture identity failed for {case.id} at {key}")
        adjacent_cases += 1

    for name, q in (("band-4", DEFAULT_Q), ("small-q-band-4", SMALL_Q)):
        no_report = (1 - q) * (1 - SIGNALS * q / M)**(M - SIGNALS - 1)
        if summaries[name]["reportProbability"] != 1 - no_report:
            raise ArithmeticError(f"Shifted linear-threshold closed form failed for {name}")

    limits = {"small-q-band-3": Q(0), "small-q-band-4": Q(1, SIGNALS + 1), "small-q-band-5": Q(1)}
    for early in EARLY_FRACTIONS:
        limits[f"small-q-split-4-early-{float(early):g}"] = 1 / (1 + SIGNALS * early**SIGNALS)
    largest_limit_gap = max(abs(summaries[name]["pfdr"] - limit) for name, limit in limits.items())
    if largest_limit_gap > Q(1, 10_000_000):
        raise ArithmeticError("Small-q checks were too far from the limiting pFDR values")

    return {
        "fdr_identity_cases": len(cases),
        "adjacent_mixture_cases": adjacent_cases,
        "shifted_threshold_cases": 2,
        "small_q_largest_limit_gap": float(largest_limit_gap),
        "small_q_limits": {name: float(limit) for name, limit in limits.items()},
        "nonnegative_cases": list(nonnegative_names),
        "nonnegative_joint_cells": nonnegative_cells,
    }


def compare_engine(cases: list, laws: dict, summaries: dict) -> Tuple[dict, list]:
    witness = {"q": 0.05, "pvalues": [0.8, 0.029, 0.005, 0.9, 0.021], "eligible_ranks": [1, 3]}
    log_cases = [{"id": f"gaussian-tail-{effect}", "q": q, "effect": effect}
                 for q, effect in ((.05, -45), (.50, -47), (.05, -50))]
    grid_cases = [
        {"id": "gaussian-target-near-one", "m": 1, "q": .9999999999999999, "effect": -8},
        {"id": "gaussian-target-subnormal", "m": 2, "q": 5e-324, "effect": 12},
    ]
    payload = {"cases": [case.parameters() for case in cases], "witness": witness,
               "log_tail_cases": log_cases, "gaussian_grid_cases": grid_cases}
    process = subprocess.run(
        [os.environ.get("NODE", "node"), str(OUTPUT / "engine-probe.cjs")],
        input=json.dumps(payload), text=True, capture_output=True, check=True,
    )
    probe = json.loads(process.stdout)
    expected_rank = max(witness["eligible_ranks"])
    expected_cutoff = witness["q"] * expected_rank / len(witness["pvalues"])
    expected_indices = [1, 2, 4]
    if (probe["witness"]["rejections"] != expected_rank
            or abs(probe["witness"]["cutoff"] - expected_cutoff) > ENGINE_TOLERANCE
            or probe["witness"]["rejectedIndices"] != expected_indices):
        raise ArithmeticError(f"Maximum-rank witness disagreed {probe['witness']}")

    rows = []
    largest_joint = 0.0
    largest_summary = 0.0
    largest_true_relative = 0.0
    largest_first = 0.0
    largest_cdf = 0.0
    joint_cells = 0
    results = {result["id"]: result for result in probe["results"]}

    def add_row(case_id: str, category: str, item: str, reference: Q, browser: float) -> float:
        reference = float(reference)
        gap = abs(browser - reference)
        if not isfinite(browser) or gap > ENGINE_TOLERANCE:
            raise ArithmeticError(f"{case_id} {item} differs by {gap:.3g}")
        rows.append((case_id, category, item, reference, browser, gap))
        return gap

    for case in cases:
        case_id = case.id
        result = results[case_id]
        observed = {(row["rejections"], row["falseRejections"]): row["mass"] for row in result["joint"]}
        if len(observed) != len(result["joint"]) or any(value < 0 for value in observed.values()):
            raise ArithmeticError(f"Invalid joint law for {case_id}")
        expected = laws[case_id]
        for rank, false in sorted(expected.keys() | observed.keys()):
            key = (rank, false)
            gap = add_row(case_id, "joint", f"R={rank} V={false}", expected.get(key, 0), observed.get(key, 0))
            largest_joint = max(largest_joint, gap)
            joint_cells += 1
        for metric, value in summaries[case_id].items():
            gap = add_row(case_id, "summary", metric, value, result["summary"][metric])
            largest_summary = max(largest_summary, gap)
            if metric == "trueDiscoveryProbability" and value > 0:
                relative = gap / float(value)
                if relative > RELATIVE_TRUE_TOLERANCE:
                    raise ArithmeticError(f"{case_id} relative true-discovery error is {relative:.3g}")
                largest_true_relative = max(largest_true_relative, relative)
        if "first" in result:
            gap = add_row(case_id, "first_crossing", "reportProbability", summaries[case_id]["reportProbability"], result["first"])
            largest_first = max(largest_first, gap)
        if "cdfs" in result:
            for i, ((_, cdf), observed_cdf) in enumerate(zip(case.alternatives(), result["cdfs"]), 1):
                for j, (expected_value, observed_value) in enumerate(zip(cdf, observed_cdf)):
                    gap = add_row(case_id, "gaussian_cdf", f"effect={i} rank={j}", expected_value, observed_value)
                    largest_cdf = max(largest_cdf, gap)

    rare = results["band-12"]["summary"]["trueDiscoveryProbability"]
    true_reference = float(summaries["band-12"]["trueDiscoveryProbability"])
    tails = {row["id"]: row for row in probe["log_tails"]}
    log_tail_checks = []
    for case in log_cases:
        observed = tails[case["id"]]
        if observed["log_report"] is None or observed["report"] != 0 or observed["pfdr"] != 0:
            raise ArithmeticError(f"Extreme Gaussian tail lost its positive conditioning event for {case['id']}")
        expected = extreme_gaussian_log_cdf(case["q"], case["effect"])
        gap = add_row(case["id"], "log_tail", "logReportProbability", expected, observed["log_report"])
        log_tail_checks.append({**case, "reference": expected, "browser": observed["log_report"], "absolute_error": gap})
    grid_values = {row["id"]: row["cdf"] for row in probe["gaussian_grid"]}
    grid_checks = []
    for case in grid_cases:
        expected = float(gaussian_cdf(case["m"], Q(str(case["q"])), case["effect"])[1])
        observed = grid_values[case["id"]]
        gap = add_row(case["id"], "gaussian_cdf", "rank=1", expected, observed)
        relative = gap / expected
        if relative > RELATIVE_TRUE_TOLERANCE:
            raise ArithmeticError(f"{case['id']} relative Gaussian CDF error is {relative:.3g}")
        grid_checks.append({**case, "reference": expected, "browser": observed,
                            "absolute_error": gap, "relative_error": relative})
    return {
        "cases": len(cases), "joint_cells": joint_cells,
        "max_joint_absolute_error": largest_joint, "max_summary_absolute_error": largest_summary,
        "max_true_relative_error": largest_true_relative, "max_first_crossing_absolute_error": largest_first,
        "max_gaussian_cdf_absolute_error": largest_cdf, "absolute_tolerance": ENGINE_TOLERANCE,
        "true_relative_tolerance": RELATIVE_TRUE_TOLERANCE,
        "band_12_true": {"reference": true_reference, "browser": rare, "absolute_error": abs(rare - true_reference)},
        "log_tail_checks": log_tail_checks, "gaussian_grid_checks": grid_checks,
        "first_vs_last": {**witness, "first_crossing": min(witness["eligible_ranks"]), "bh_rank": expected_rank,
                          "rejected_indices": expected_indices},
    }, rows


def compare_simulation_metric(estimate: dict, exact: float, scenario: str = "simulation") -> dict:
    observed, mcse = estimate["estimate"], estimate["mcse"]
    error = abs(observed - exact) if observed is not None else None
    gap_se = error / mcse if mcse else None
    label = f"{scenario} {estimate.get('metric', 'metric')}"
    zero_upper = estimate["zero_event_upper_95"]
    n = estimate["effective_repetitions"]
    binomial_tail = None
    if estimate.get("metric") in BINOMIAL_METRICS and observed is not None:
        count = estimate["positive_count"]
        if not -ENGINE_TOLERANCE <= exact <= 1 + ENGINE_TOLERANCE:
            raise ArithmeticError(f"Invalid reference probability for {label}")
        binomial_tail = binomial_inclusive_tail(n, count, min(1.0, max(0.0, exact)))
        if binomial_tail < BINOMIAL_TAIL_LIMIT:
            raise ArithmeticError(f"Bernoulli count is outside the binomial acceptance region for {label}")
    elif zero_upper is not None:
        # The descriptive 95% bound is distinct from the acceptance bound.
        acceptance_upper = -expm1(log(BINOMIAL_TAIL_LIMIT) / n)
        if exact > acceptance_upper:
            raise ArithmeticError(f"Reference exceeds the zero-event acceptance bound for {label}")
    elif mcse == 0:
        # Condition on the first observation to fix the atom, then use the
        # independent remaining observations to bound its complement.
        outside = -expm1(log(BINOMIAL_TAIL_LIMIT) / (n - 1))
        low = observed * (1 - outside)
        high = observed + (1 - observed) * outside
        if not low - 2e-15 <= exact <= high + 2e-15:
            raise ArithmeticError(f"Reference is outside the constant-outcome interval for {label}")
    elif gap_se is not None and gap_se > SIMULATION_MAX_SE and error > 2e-15:
        raise ArithmeticError(f"Monte Carlo estimate disagreed for {label}")
    return {
        **estimate,
        "reference": exact,
        "absolute_error": error,
        "error_in_mcse": gap_se,
        "binomial_inclusive_tail": binomial_tail,
    }


def simulation_checks(cases: list, summaries: dict) -> dict:
    lookup = {case.id: case for case in cases}
    names = (
        "band-3", "band-4", "band-5", "split-4-early-0.5", "gaussian-q-0.01", "gaussian-q-0.05",
        "split-5-early-0.5", "band-12",
    )
    greatest_gap_se = 0.0
    records = []
    for seed, name in enumerate(names, 6_021_201):
        case = lookup[name]
        if case.kind == "gaussian":
            effects = (0,) * (M - case.signals) + case.effects

            def draw_screen(rng):
                return gaussian_draws(rng, effects)
        else:
            early = float(case.early_fraction) if case.early_fraction is not None else 1.0

            def draw_screen(rng):
                return uniform_band_draws(rng, M, float(case.q), case.signals, case.band, early)

        simulation = simulate(draw_screen, float(case.q), M - case.signals, SIMULATION_REPETITIONS, seed)
        compared = [
            compare_simulation_metric(row, float(summaries[name][row["metric"]]), name)
            for row in simulation["estimates"]
        ]
        for row in compared:
            gap_se = row["error_in_mcse"]
            if gap_se is not None:
                greatest_gap_se = max(greatest_gap_se, gap_se)
        simulation["estimates"] = compared
        records.append({"id": name, **simulation})
    return {"cases": records, "maximum_error_in_mcse": greatest_gap_se, "tolerance_in_mcse": SIMULATION_MAX_SE}


def rare_event_check(exact: float) -> dict:
    band = 12
    seed = 6_021_401
    conditioning_probability, draw = condition_on_low_nulls(M, float(DEFAULT_Q), SIGNALS, band)
    simulation = simulate(draw, float(DEFAULT_Q), M - SIGNALS, RARE_EVENT_REPETITIONS, seed)
    truth = next(row for row in simulation["estimates"] if row["metric"] == "trueDiscoveryProbability")
    checked = compare_simulation_metric(truth, exact / conditioning_probability, "conditioned band 12")
    return {"band": band, "minimum_low_nulls": band - SIGNALS, "seed": seed,
            "repetitions": simulation["repetitions"], "conditioning_probability": conditioning_probability,
            "conditional_hits": truth["positive_count"], "conditional_estimate": truth["estimate"],
            "estimate": conditioning_probability * truth["estimate"], "mcse": conditioning_probability * truth["mcse"],
            "reference": exact, "error_in_mcse": checked["error_in_mcse"],
            "binomial_inclusive_tail": checked["binomial_inclusive_tail"]}


def raw_batch_check(effects: tuple, nulls: int, q: float, rho: float, cross_correlation: float,
                    screens: int, repetitions: int, seed: int, references: dict) -> dict:
    counts = simulate_batch_counts(effects, nulls, q, rho, cross_correlation, screens, repetitions, seed)
    rows = []
    for slots, reference in references.items():
        hits = sum(count > slots for count in counts)
        estimate = hits / repetitions
        mcse = sqrt(estimate * (1 - estimate) / (repetitions - 1))
        tail = binomial_inclusive_tail(repetitions, hits, reference)
        if tail < BINOMIAL_TAIL_LIMIT:
            raise ArithmeticError(f"Raw batch simulation disagreed with the overload probability at {slots} slots")
        rows.append({"capacity": slots, "hits": hits, "estimate": estimate, "mcse": mcse,
                     "reference": reference, "binomial_inclusive_tail": tail})
    return {"q": q, "rho": rho, "correlation": cross_correlation, "tests": nulls + len(effects),
            "screens": screens, "repetitions": repetitions, "seed": seed,
            "mean_lists": sum(counts) / repetitions, "overload": rows}


def dependence_checks(laws: dict) -> dict:
    effects = (0,) * (M - SIGNALS) + EFFECTS
    seed = 6_021_301
    screens = 1000
    capacity = 500
    records = []
    paired = []
    max_standardized_gap = 0.
    max_quadrature_gap = 0.
    max_independent_gap = 0.
    high_rho, high_q = .999, .05
    high_laws = integrate_gaussian_law(1, (), high_q, high_rho, FACTOR_LEVELS, FACTOR_LIMIT)
    high_estimates = [law[(1, 1)] for law in high_laws.values()]
    high_gap = max(abs(value - high_q) for value in high_estimates)
    if high_gap > FACTOR_ABSOLUTE_TOLERANCE:
        raise ArithmeticError("High-correlation integration disagreed with the uniform null marginal")
    # Use the same draws at every setting to make the target comparison paired.
    for rho in (0.0, 0.25, 0.5):
        for q in (0.01, 0.05):
            def draw_screen(rng):
                return shared_factor_gaussian_draws(rng, effects, rho)

            name = f"shared-rho-{rho:g}-q-{q:g}"
            quadrature = integrate_gaussian_law(M - SIGNALS, EFFECTS, q, rho, FACTOR_LEVELS, FACTOR_LIMIT)
            coarse, fine = (quadrature[level] for level in FACTOR_LEVELS)
            coarse_summary, exact = summarize(coarse), summarize(fine)
            joint_gap = max(abs(fine[key] - coarse[key]) for key in fine)
            summary_gap = max(abs(exact[metric] - coarse_summary[metric]) for metric in exact)
            max_quadrature_gap = max(max_quadrature_gap, joint_gap, summary_gap)
            if max(joint_gap, summary_gap, abs(fsum(fine.values()) - 1.)) > FACTOR_ABSOLUTE_TOLERANCE or min(fine.values()) < 0:
                raise ArithmeticError(f"Conditional Gaussian integral did not converge for {name}")
            record = simulate(draw_screen, q, M - SIGNALS, SIMULATION_REPETITIONS, seed)
            record["estimates"] = [compare_simulation_metric(row, exact[row["metric"]], name) for row in record["estimates"]]
            max_standardized_gap = max(max_standardized_gap, *(row["error_in_mcse"] or 0. for row in record["estimates"]))
            if rho == 0:
                independent = laws[f"gaussian-q-{q:g}"]
                independent_gap = max(abs(fine.get(key, 0.) - float(independent.get(key, 0))) for key in independent.keys() | fine.keys())
                if independent_gap > FACTOR_ABSOLUTE_TOLERANCE:
                    raise ArithmeticError(f"Conditional Gaussian integral disagreed with the independent law at q={q:g}")
                max_independent_gap = max(max_independent_gap, independent_gap)
            records.append({
                "id": name, "rho": rho, "q": q, **record,
                "integrated": exact, "capacity_tail": capacity_tails(screens, capacity, exact["reportProbability"]),
                "quadrature_joint_gap": joint_gap, "quadrature_summary_gap": summary_gap,
            })

        low, high = records[-2:]
        n = SIMULATION_REPETITIONS
        # The low-target list indicator is below the high-target indicator
        # on every draw. Thus their paired gain is itself a Bernoulli outcome.
        gained = high["reports"] - low["reports"]
        delta = gained / n
        mcse = sqrt(delta * (1 - delta) / (n - 1))
        pair = compare_simulation_metric({
            "metric": "pairedReportGain", "estimate": delta, "mcse": mcse,
            "effective_repetitions": n, "zero_event_upper_95": -expm1(log(.05) / n) if not gained else None,
            "positive_count": gained,
        }, high["integrated"]["reportProbability"] - low["integrated"]["reportProbability"], f"shared rho={rho:g}")
        paired.append({"rho": rho, "q_low": low["q"], "q_high": high["q"], **pair})

    benchmark = records[-1]
    probability = benchmark["integrated"]["reportProbability"]
    benchmark_capacity = 600
    overload_target = .05
    calibrated = minimum_capacity(screens, probability, overload_target)
    batches = batch_dependence_checks(M - SIGNALS, EFFECTS, benchmark["q"], benchmark["rho"],
                                      screens, benchmark_capacity, overload_target)
    batch_diagnostics = batches["quadrature"]
    independent_batch = batches["rows"][0]
    if (max(batch_diagnostics["maximum_tail_refinement_gap"], batch_diagnostics["maximum_marginal_gap"],
            batch_diagnostics["maximum_total_mass_gap"]) > FACTOR_ABSOLUTE_TOLERANCE
            or abs(independent_batch["mean_lists"] / screens - probability) > FACTOR_ABSOLUTE_TOLERANCE
            or independent_batch["minimum_capacity"] != calibrated):
        raise ArithmeticError("The dependent batch comparison disagreed with its refinement or independent control")
    capacity_reference = batch_capacity_reference(
        M - SIGNALS, EFFECTS, benchmark["q"], benchmark["rho"], screens, overload_target, batches["rows"],
        sensitivity_correlations=(.04, .0499, .05, .06),
    )
    partial = batches["rows"][1]
    fully_shared = batches["rows"][-1]
    shared_weight = partial["cross_screen_correlation"] / fully_shared["cross_screen_correlation"]
    mixture = {
        "shared_weight": shared_weight,
        "cross_screen_correlation": partial["cross_screen_correlation"],
        "reference_capacity": benchmark_capacity,
        "constant_factor_overload": partial["reference_overload"],
        "mixture_overload": (1 - shared_weight) * independent_batch["reference_overload"]
                            + shared_weight * fully_shared["reference_overload"],
    }
    partial_capacity = partial["minimum_capacity"]
    almost_shared = .499999
    almost_shared_tail = batch_overload_probability(1, (), .05, .5, 100, almost_shared, 10)
    raw_batches = [raw_batch_check(
        EFFECTS, M - SIGNALS, benchmark["q"], benchmark["rho"], partial["cross_screen_correlation"],
        screens, 2_000, 6_021_501, {benchmark_capacity: partial["reference_overload"],
                                  partial_capacity - 1: partial["previous_overload"],
                                  partial_capacity: partial["calibrated_overload"]},
    ), raw_batch_check((), 1, .05, .5, almost_shared, 100, 20_000, 6_021_502, {10: almost_shared_tail})]
    near_one = .999999
    near_one_risk = .4996
    near_one_batch = batch_dependence_checks(1, (), .5, near_one, 2, 1, near_one_risk)["rows"][-1]
    orthant = .25 + asin(near_one) / (2 * pi)
    orthant_gap = abs(near_one_batch["reference_overload"] - orthant)
    if orthant_gap > FACTOR_ABSOLUTE_TOLERANCE or near_one_batch["minimum_capacity"] != 2:
        raise ArithmeticError("The near-singular two-screen batch disagreed with its normal orthant probability")
    return {
        "effects": list(EFFECTS), "review_capacity_per_1000": capacity, "screens_per_batch": screens,
        "cases": records, "paired_report_gain": paired, "maximum_error_in_mcse": max_standardized_gap,
        "capacity_calibration": {
            "rho": benchmark["rho"], "q": benchmark["q"], "mean_lists": screens * probability,
            "reference_capacity": benchmark_capacity, "reference_overload": capacity_tails(screens, benchmark_capacity, probability)["overload"],
            "risk_target": overload_target, "minimum_capacity": calibrated,
            "previous_overload": capacity_tails(screens, calibrated - 1, probability)["overload"],
            "calibrated_overload": capacity_tails(screens, calibrated, probability)["overload"],
        },
        "batch_dependence": batches,
        "batch_mixture": mixture,
        "batch_capacity_reference": capacity_reference,
        "raw_batch_simulation": raw_batches,
        "near_singular_batch": {"rho": near_one, "q": .5, "risk": near_one_risk,
                                "minimum_capacity": near_one_batch["minimum_capacity"],
                                "overload_at_one_slot": near_one_batch["reference_overload"],
                                "orthant_probability": orthant, "absolute_error": orthant_gap},
        "quadrature": {
            "limit": FACTOR_LIMIT, "intervals_per_unit": FACTOR_LEVELS,
            "omitted_normal_mass": erfc(FACTOR_LIMIT / sqrt(2)), "absolute_tolerance": FACTOR_ABSOLUTE_TOLERANCE,
            "max_grid_refinement_gap": max_quadrature_gap, "max_independent_joint_gap": max_independent_gap,
            "high_rho_null": {"rho": high_rho, "q": high_q, "estimates": high_estimates, "maximum_error": high_gap},
        },
    }


def write_csv(filename: str, header: tuple, rows: list) -> None:
    with (OUTPUT / filename).open("w", newline="", encoding="utf-8") as stream:
        writer = csv.writer(stream, lineterminator="\n")
        writer.writerow(header)
        writer.writerows(rows)


def write_browser_validation(results: dict, comparisons: list) -> None:
    crosscheck = results["crosscheck"]
    simulated = results["simulation"]
    smooth = results["smooth_bands"]
    unit_sd = next(row for row in smooth["rows"] if row["signal_sd"] == 1)
    calibration = results["shared_factor"]["capacity_calibration"]
    selected = (
        ("band-4", "pfdr", "Band 4 pFDR"),
        ("band-5", "pfdr", "Band 5 pFDR"),
        ("band-12", "trueDiscoveryProbability", "Band 12 Pr(R > V)"),
        ("gaussian-q-0.05", "pfdr", "Fixed effects pFDR"),
    )
    summary_comparisons = {(case, metric): (reference, browser, difference)
                           for case, kind, metric, reference, browser, difference in comparisons if kind == "summary"}
    rows = []
    for case, metric, label in selected:
        reference, browser, difference = summary_comparisons[case, metric]
        rows.append({"label": label, "reference": reference, "browser": browser, "absoluteDifference": difference})
    display = {"summary": {
        "jointCells": crosscheck["joint_cells"], "caseCount": crosscheck["cases"],
        "maxAbsoluteDifference": crosscheck["max_joint_absolute_error"],
        "simulationCases": len(simulated["cases"]), "simulationRepetitions": SIMULATION_REPETITIONS,
        "maxStandardizedDifference": simulated["maximum_error_in_mcse"],
        "unitSdGapPoints": 100 * unit_sd["pfdr_gap"], "unitSdTarget": smooth["q"],
        "unitSdBands": [band["band"] for band in unit_sd["bands"]],
        "bandGapPoints": 100 * results["spread_contrast"]["homogeneous_gap"],
        "batchOverload": calibration["reference_overload"], "batchSlots": calibration["reference_capacity"],
        "batchTarget": calibration["q"], "batchWithinCorrelation": calibration["rho"],
        "batchScreens": results["shared_factor"]["screens_per_batch"],
    }, "rows": rows}
    output = OUTPUT.parent / "docs" / "validation-data.js"
    output.write_text("// Generated by validation/run.py.\n"
                      f"globalThis.FalseDiscoveryValidation = {json.dumps(display, indent=2, allow_nan=False)};\n", encoding="utf-8")


def write_tables(results: dict) -> None:
    def review_row(row: dict) -> str:
        summary, count = row["summary"], row["per_1000"]
        pfdr = summary["pfdr"]
        precision = 9 if 0.999999995 <= pfdr < 1 else 6
        return (
            f"{count['report']:.3f} | {count['with_true']:.6g} | {count['all_false']:.3f} | "
            f"{summary['falseOnlyGivenReport']:.6%} | {pfdr:.{precision}%} | {summary['fdr']:.6%} |"
        )

    header = "Reports per 1,000 | With true per 1,000 | All false per 1,000 | All false given a report | pFDR | FDR |"
    rule = "---: | ---: | ---: | ---: | ---: | ---: |"
    lines = [
        "# Validation results", "", "Generated by `python3 -B validation/run.py`.", "",
        "## Moving bands", "", f"The case has {M} independent tests, {SIGNALS} true signals, and BH target {float(DEFAULT_Q):.0%}.", "",
        f"| Band | {header}", f"| ---: | {rule}",
    ]
    for row in results["moving_band"]:
        if row["band"] in (3, 4, 5, 12):
            lines.append(f"| {row['band']} | {review_row(row)}")
    lines.extend([
        "", "### Items flagged for review", "",
        "A nonempty list has R items. Expected items across all screens use E[R]. Expected items per nonempty list use E[R] / Pr(R > 0).",
        "", "| Band | Items per nonempty list | Items per 1,000 screens |",
        "| ---: | ---: | ---: |",
    ])
    for row in results["moving_band"]:
        if row["band"] in (4, 5):
            lines.append(f"| {row['band']} | {row['expected_items_per_list']:.2f} | {row['per_1000']['items']:.1f} |")
    lines.extend(["", "## Adjacent-band spread", "", "Each true signal independently starts in the earlier band with the listed probability.", "", f"| Bands | Earlier-band probability | {header}", f"| --- | ---: | {rule}"])
    for row in results["split_band"]:
        lines.append(f"| {row['band']} and {row['band'] + 1} | {row['early_fraction']:.0%} | {review_row(row)}")
    contrast = results["spread_contrast"]
    lines.extend([
        "",
        f"Moving all signals from band 4 to band 5 raises pFDR by {100 * contrast['homogeneous_gap']:.2f} percentage points. Moving a {contrast['early_fraction']:.0%} earlier-band mixture from bands 4 and 5 to bands 5 and 6 raises pFDR by {100 * contrast['adjacent_gap']:.2f} points.",
    ])
    lines.extend(["", "## Fixed-effect Gaussian screen", "", "The standardized effects stay fixed as the target varies.", "", f"| Target | {header}", f"| ---: | {rule}"])
    for row in results["fixed_gaussian"]:
        lines.append(f"| {row['q']:.1%} | {review_row(row)}")

    lines.extend([
        "", "## Gaussian effect sensitivity at a fixed target", "",
        f"For the same {M} tests and a BH target of {float(DEFAULT_Q):.0%}, the signals have the standardized effects below. The triples (2, 2, 2) and (1, 2, 3) compare different effect spreads with the same mean.",
        "", f"| Signal effects | {header}", f"| --- | {rule}",
    ])
    for row in results["fixed_q_effects"]:
        effects = ", ".join(f"{effect:g}" for effect in row["effects"])
        lines.append(f"| {effects} | {review_row(row)}")

    smooth = results["smooth_bands"]
    lines.extend([
        "", "## Continuous alternatives centered in adjacent bands", "",
        f"Three independent Gaussian signal scores are centered at the quantiles for the p-value midpoints of bands 4 and 5. The centers are {smooth['band_center_distance_z']:.4f} score units apart. Only the signal standard deviation changes. Null p-values remain uniform and FDR stays at {smooth['fdr']:.3%}.",
        "The table uses the finite-sample joint law on the Gaussian CDF grid. The two rational recursions agree at each grid. The working model allows the signal variance to differ from the null variance.",
        "", "| Signal score SD | SD / center spacing | In band 4 per signal | In band 5 per signal | pFDR at center 4 | pFDR at center 5 | pFDR difference |",
        "| ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ])
    for row in smooth["rows"]:
        early, late = row["bands"]
        lines.append(f"| {row['signal_sd']:g} | {row['sd_over_center_spacing']:.2f} | "
                     f"{early['one_signal_in_band']:.4%} | {late['one_signal_in_band']:.4%} | "
                     f"{early['pfdr']:.2%} | {late['pfdr']:.2%} | {100 * row['pfdr_gap']:.2f} pp |")

    dependence = results["shared_factor"]
    capacity = dependence["review_capacity_per_1000"]
    screens = dependence["screens_per_batch"]
    lines.extend([
        "", "## Shared-factor dependence and review capacity", "",
        "Each screen uses Gaussian scores `Z_i = effect_i + sqrt(rho) * W + sqrt(1 - rho) * e_i` with independent standard-normal `W` and `e_i`. The scores have fixed marginal variances and effects, with pairwise correlation rho. The one-sided null p-values retain uniform marginals.",
        "",
        f"Each cell uses {SIMULATION_REPETITIONS:,} simulated screens. Values in parentheses are Monte Carlo standard errors on the displayed scale. The same draws are used at every setting.",
        "",
        "| Correlation | BH target | Simulated lists per 1,000 | With true per 1,000 | All false per 1,000 | FDR | pFDR |",
        "| ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ])
    for case in dependence["cases"]:
        metrics = {row["metric"]: row for row in case["estimates"]}
        cells = []
        for name in ("reportProbability", "trueDiscoveryProbability", "falseOnlyProbability", "fdr", "pfdr"):
            row = metrics[name]
            if name in ("fdr", "pfdr"):
                cells.append(f"{row['estimate']:.2%} ({100 * row['mcse']:.2f} pp)")
            else:
                cells.append(f"{1000 * row['estimate']:.1f} ({1000 * row['mcse']:.2f})")
        lines.append(f"| {case['rho']:.2f} | {case['q']:.0%} | {' | '.join(cells)} |")

    quadrature = dependence["quadrature"]
    coarse, fine = quadrature["intervals_per_unit"]
    limit = quadrature["limit"]
    high_rho = quadrature["high_rho_null"]
    lines.extend([
        "", "### Conditional integration and overload probability", "",
        f"The integration combines conditional joint laws before calculating the metrics. Composite Simpson steps were 1/{coarse} and 1/{fine} over [{-limit}, {limit}]. The largest absolute change in any joint cell or summary was {quadrature['max_grid_refinement_gap']:.3g}. The omitted standard-normal mass was {quadrature['omitted_normal_mass']:.3g}. The independent joint law agreed to {quadrature['max_independent_joint_gap']:.3g}. Across all shared-factor simulations, the largest standardized difference from the integral was {dependence['maximum_error_in_mcse']:.3f} MCSE.",
        f"At within-screen correlation {high_rho['rho']}, integration on panels split around the conditional cutoff recovers the one-null report probability {high_rho['q']:.2f} with maximum absolute error {high_rho['maximum_error']:.3g}.",
        "",
        f"For this synthetic capacity example, each batch contains {screens:,} independent screens, each with a fresh Gaussian factor. The number of lists is binomial with the integrated list probability. Overload means more than {capacity} lists. Small probabilities of staying within capacity are shown as complements.",
        "",
        f"| Correlation | BH target | Mean lists per {screens:,} | With true per 1,000 | All false per 1,000 | FDR | pFDR | Overload probability |",
        "| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ])
    for case in dependence["cases"]:
        row = case["integrated"]
        tail = case["capacity_tail"]
        overload = f"1 − {tail['within']:.3g}" if tail["overload"] >= .9995 else f"{tail['overload']:.3g}"
        lines.append(
            f"| {case['rho']:.2f} | {case['q']:.0%} | {screens * row['reportProbability']:.3f} | "
            f"{1000 * row['trueDiscoveryProbability']:.3f} | {1000 * row['falseOnlyProbability']:.3f} | "
            f"{row['fdr']:.4%} | {row['pfdr']:.4%} | {overload} |"
        )

    calibration = dependence["capacity_calibration"]
    minimum = calibration["minimum_capacity"]
    lines.extend([
        "",
        f"At correlation {calibration['rho']:.2f} and target {calibration['q']:.0%}, a capacity of {calibration['reference_capacity']} covers the mean of {calibration['mean_lists']:.1f} lists and is exceeded in {calibration['reference_overload']:.2%} of batches. To keep overload at or below {calibration['risk_target']:.0%}, the minimum capacity is {minimum} lists ({calibration['calibrated_overload']:.2%} overload). A capacity of {minimum - 1} is exceeded in {calibration['previous_overload']:.2%} of batches.",
        "", "### Dependence across screens in a batch", "",
        f"The batch factor contributes the displayed correlation between scores in different screens. All rows have the same single-screen distribution at within-screen correlation {calibration['rho']:.2f} and BH target {calibration['q']:.0%}. Each batch contains {screens:,} screens.",
        "", f"| Cross-screen score correlation | Mean lists | Cross-screen list correlation | Overload at {calibration['reference_capacity']} slots | Minimum capacity at {calibration['risk_target']:.0%} risk | Overload one slot below | Overload at minimum |",
        "| ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ])
    batches = dependence["batch_dependence"]
    for row in batches["rows"]:
        lines.append(f"| {row['cross_screen_correlation']:.2f} | {row['mean_lists']:.3f} | {row['report_indicator_correlation']:.4f} | "
                     f"{row['reference_overload']:.2%} | {row['minimum_capacity']} | {row['previous_overload']:.4%} | {row['calibrated_overload']:.4%} |")
    batch_grid = batches["quadrature"]
    coarse_batch, fine_batch = batch_grid["intervals_per_unit"]
    near_singular = dependence["near_singular_batch"]
    lines.extend([
        "",
        f"Refining the Simpson step from 1/{coarse_batch} to 1/{fine_batch} changed any overload probability by at most {batch_grid['maximum_tail_refinement_gap']:.3g}. The largest single-screen list-probability difference between rows was {batch_grid['maximum_marginal_gap']:.3g}.",
        f"For two one-null screens at a {near_singular['q']:.0%} target and shared score correlation {near_singular['rho']}, one-slot overload is {near_singular['overload_at_one_slot']:.7%}. The bivariate normal orthant calculation gives {near_singular['orthant_probability']:.7%}. The minimum capacity at a {near_singular['risk']:.2%} risk limit is {near_singular['minimum_capacity']} slots.",
        "", "### Batch dependence with the same pairwise correlation", "",
    ])
    mixture = dependence["batch_mixture"]
    lines.extend([
        f"In a mixture model, use a fully shared factor for {mixture['shared_weight']:.0%} of batches and independent screen factors otherwise. Every screen has the same marginal law as before. The cross-screen score correlation is {mixture['cross_screen_correlation']:.2f} in both the mixture and constant-sharing models.",
        f"At {mixture['reference_capacity']} slots, the mixture overload probability is {mixture['mixture_overload']:.2%}, compared with {mixture['constant_factor_overload']:.2%} under constant sharing.",
        "", "### Independent capacity-tail check and parameter sensitivity", "",
    ])
    capacity_reference = dependence["batch_capacity_reference"]
    order_low, order_high = capacity_reference["orders"]
    reference_capacity = capacity_reference["reference_capacity"]
    lines.extend([
        f"Composite Gauss–Legendre quadrature and direct binomial tails independently check the selected capacity and the preceding integer. The conditional screen law is shared across the two calculations. Changing the panel order from {order_low} to {order_high} changes the evaluated tails by at most {capacity_reference['max_order_gap']:.3g}. The maximum difference from the Simpson calculation is {capacity_reference['max_tail_gap']:.3g}.",
        "", "| Cross-screen score correlation | Slots | Simpson overload | Independent overload | Absolute difference |",
        "| ---: | ---: | ---: | ---: | ---: |",
    ])
    for row in capacity_reference["checks"]:
        lines.append(f"| {row['cross_screen_correlation']:.2f} | {row['capacity']} | {row['simpson_overload']:.5%} | "
                     f"{row['overload']:.5%} | {row['absolute_difference']:.3g} |")
    lines.extend([
        "", "The following perturbations hold the effects, within-screen correlation and marginal list rate fixed. They describe sensitivity to an assumed cross-screen correlation. An empirical uncertainty interval would require observed batches.",
        "", f"| Cross-screen score correlation | Overload at {reference_capacity} slots | Minimum capacity | Overload at minimum |",
        "| ---: | ---: | ---: | ---: |",
    ])
    for row in capacity_reference["sensitivity"]:
        lines.append(f"| {row['cross_screen_correlation']:.4f} | {row['overload_at_reference_capacity']:.5%} | "
                     f"{row['capacity']} | {row['overload']:.5%} |")
    lines.extend([
        "", "### Raw batch simulation", "",
        "The simulation draws a batch score, a separate shock for each screen, and the test residuals. It applies the BH crossings to sorted scores. This check uses neither the conditional joint law nor quadrature. Each Monte Carlo standard error uses independent batches.",
        "", "| Tests per screen | Within-screen correlation | Cross-screen correlation | Screens per batch | Simulated batches | Slots | Integrated overload | Simulated overload | MCSE |",
        "| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ])
    for study in dependence["raw_batch_simulation"]:
        for row in study["overload"]:
            lines.append(f"| {study['tests']} | {study['rho']:g} | {study['correlation']:g} | {study['screens']:,} | "
                         f"{study['repetitions']:,} | {row['capacity']} | {row['reference']:.4%} | {row['estimate']:.4%} | {100 * row['mcse']:.3f} pp |")
    lines.extend([
        "", "The simulation checks the overall tail scale. Its Monte Carlo error at the operating point is larger than the difference between adjacent capacity decisions.",
        "", "### Paired change in list volume", "",
        "A list found at the lower target is also found at the higher target on the same screen. The gain indicator is therefore Bernoulli. The reported paired MCSE uses its empirical one-screen variance and the number of paired draws.",
        "",
        "| Correlation | Lower and higher targets | Integrated extra lists per 1,000 | Simulated extra lists per 1,000 | Paired MCSE per 1,000 |",
        "| ---: | --- | ---: | ---: | ---: |",
    ])
    for row in dependence["paired_report_gain"]:
        lines.append(
            f"| {row['rho']:.2f} | {row['q_low']:.0%} and {row['q_high']:.0%} | {1000 * row['reference']:.3f} | "
            f"{1000 * row['estimate']:.3f} | {1000 * row['mcse']:.3f} |"
        )

    numerical = results["crosscheck"]
    rare = numerical["band_12_true"]
    algebra = results["reference_checks"]
    rare_case = next(case for case in results["simulation"]["cases"] if case["id"] == "band-12")
    rare_outcome = next(row for row in rare_case["estimates"] if row["metric"] == "trueDiscoveryProbability")
    rare_draws = rare_outcome["effective_repetitions"]
    rare_hits = round(rare_outcome["estimate"] * rare_draws)
    rare_note = f"The band-12 true-discovery simulation observed {rare_hits:,} hits in {rare_draws:,} draws."
    if rare_outcome["zero_event_upper_95"] is not None:
        rare_note += f" The exact one-sided 95% upper bound is {rare_outcome['zero_event_upper_95']:.4g}."
    rare_note += f" At the exact probability, the expected hit count is {rare['reference'] * rare_draws:.4g}."
    conditioned = results["rare_event_simulation"]
    largest_log_gap = max(row["absolute_error"] for row in numerical["log_tail_checks"])
    largest_grid_gap = max(row["relative_error"] for row in numerical["gaussian_grid_checks"])
    lines.extend([
        "", "## Exact and numerical checks", "",
        f"- Joint-mass comparison across {numerical['cases']} cases and {numerical['joint_cells']} cells gave a maximum absolute difference of {numerical['max_joint_absolute_error']:.3g}. The maximum absolute difference across summary metrics was {numerical['max_summary_absolute_error']:.3g}.",
        f"- Band 12 true-signal selection probability was {rare['reference']:.14g} in the rational reference and {rare['browser']:.14g} in the browser kernel. Absolute difference was {rare['absolute_error']:.3g}. These are analytic calculations at fixed model inputs.",
        f"- Three one-test Gaussian tails retained pFDR equal to zero after JSON round-tripping their paired grids. The absolute report probability rounded to zero, while the log report probability agreed with an asymptotic Mills expansion to within {largest_log_gap:.3g}.",
        f"- Gaussian first-grid checks at targets near one and in the subnormal range agreed with the independent rational-threshold reference to within {largest_grid_gap:.3g} relative error.",
        f"- The exact FDR and report-composition identities held across {algebra['fdr_identity_cases']} rational cases. The adjacent-band joint-law identity held across {algebra['adjacent_mixture_cases']} mixed cases, including endpoint and small-target cases.",
        f"- An exact nonnegative reverse interval recurrence matched every positive joint cell in {len(algebra['nonnegative_cases'])} cases, totaling {algebra['nonnegative_joint_cells']} cells.",
        f"- The shifted-linear-threshold formula held exactly in {algebra['shifted_threshold_cases']} cases. At target {float(SMALL_Q):.0e}, the largest absolute difference from the corresponding limit was {algebra['small_q_largest_limit_gap']:.3g}.",
        f"- An observed rank witness crosses first at rank {numerical['first_vs_last']['first_crossing']} and has BH rejection rank {numerical['first_vs_last']['bh_rank']}.",
        "", "## Monte Carlo checks", "",
        f"Each of the {len(results['simulation']['cases'])} independent cases draws {SIMULATION_REPETITIONS:,} labeled screens. The largest standardized difference was {results['simulation']['maximum_error_in_mcse']:.3f} Monte Carlo standard errors.",
        "The conditional estimates use only nonempty lists. With zero eligible draws the estimate and standard error are undefined. With one eligible draw the estimate is available and the standard error is undefined. A standardized difference requires a positive standard error.",
        f"For Bernoulli metrics, the verifier compares the observed event count with the reference binomial distribution. Both inclusive tails must be at least {BINOMIAL_TAIL_LIMIT:.4g}. Standardized differences for these metrics are descriptive.",
        "The descriptive 95% zero-hit upper bound is reported separately. A constant FDP is checked at the same nominal one-sided tail level as the other checks.",
        rare_note,
        "", "### Conditional simulation of the band-12 tail", "",
        f"A true discovery requires at least {conditioned['minimum_low_nulls']} null p-values below the target. The binomial mass of this conditioning event is {conditioned['conditioning_probability']:.7g}. We drew {conditioned['repetitions']:,} restricted screens and observed {conditioned['conditional_hits']:,} true-discovery hits.",
        f"Multiplying the conditional hit rate by the conditioning mass gives {conditioned['estimate']:.7g}, with MCSE {conditioned['mcse']:.4g}. The rational reference is {conditioned['reference']:.7g}, a difference of {conditioned['error_in_mcse']:.3f} MCSE.",
        "", "[Sensitivity figure](sensitivity.svg) · [Numerical comparisons](comparison.csv) · [Monte Carlo estimates and errors](simulation.csv) · [Machine-readable results](key-results.json)", "",
    ])
    (OUTPUT / "results.md").write_text("\n".join(lines), encoding="utf-8")


def main() -> None:
    cases_by_group = grid()
    cases = [case for group in cases_by_group.values() for case in group]
    laws = {case.id: terminal_law(M, case.q, case.alternatives()) for case in cases}
    summaries = {name: summarize(law) for name, law in laws.items()}
    algebra = reference_checks(cases, laws, summaries)
    smooth = smooth_band_checks(summaries)
    numerical, comparison_rows = compare_engine(cases, laws, summaries)
    simulation = simulation_checks(cases, summaries)
    conditioned = rare_event_check(float(summaries["band-12"]["trueDiscoveryProbability"]))
    shared_factor = dependence_checks(laws)
    result = {
        "setup": {"m": M, "signals": SIGNALS, "q": float(DEFAULT_Q), "effects": list(EFFECTS)},
        **{name: [human_row(case, summaries[case.id]) for case in group] for name, group in cases_by_group.items()},
        "rational_band_12_true_probability": str(summaries["band-12"]["trueDiscoveryProbability"]),
        "spread_contrast": {
            "early_fraction": 0.5,
            "homogeneous_gap": float(summaries["band-5"]["pfdr"] - summaries["band-4"]["pfdr"]),
            "adjacent_gap": float(summaries["split-5-early-0.5"]["pfdr"] - summaries["split-4-early-0.5"]["pfdr"]),
        },
        "reference_checks": algebra, "crosscheck": numerical, "simulation": simulation, "shared_factor": shared_factor,
        "smooth_bands": smooth, "rare_event_simulation": conditioned,
    }
    result["fixed_q_effects"].append(next(row for row in result["fixed_gaussian"] if row["q"] == float(DEFAULT_Q)))
    result["split_curves"] = build_split_curves(result)
    simulation_rows = [
        (
            case["id"], case["seed"], case["repetitions"], row["effective_repetitions"], row["metric"],
            row.get("reference"), row["estimate"], row["mcse"], row.get("error_in_mcse"), row["zero_event_upper_95"],
            row["positive_count"], row["binomial_inclusive_tail"],
        )
        for case in simulation["cases"] + shared_factor["cases"]
        for row in case["estimates"]
    ]
    (OUTPUT / "key-results.json").write_text(json.dumps(result, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    write_csv("comparison.csv", ("scenario", "comparison", "quantity", "reference", "browser_kernel", "absolute_error"), comparison_rows)
    write_csv("simulation.csv", ("scenario", "seed", "repetitions", "effective_repetitions", "metric", "reference", "estimate", "mcse", "error_in_mcse", "zero_event_upper_95", "positive_count", "binomial_inclusive_tail"), simulation_rows)
    write_tables(result)
    write_browser_validation(result, comparison_rows)
    draw_sensitivity(result, OUTPUT / "sensitivity.svg")
    print(f"Compared {numerical['cases']} cases and {numerical['joint_cells']} joint cells across implementations.")
    print(f"Maximum absolute joint error {numerical['max_joint_absolute_error']:.3g}; summary error {numerical['max_summary_absolute_error']:.3g}.")
    print(f"Verified {algebra['adjacent_mixture_cases']} exact adjacent-band identities and {algebra['shifted_threshold_cases']} shifted-threshold checks.")
    print(f"Matched {algebra['nonnegative_joint_cells']} joint cells exactly with the nonnegative rational recurrence.")
    print(f"Monte Carlo checks passed on {len(simulation['cases'])} seeded cases of {SIMULATION_REPETITIONS:,} screens. Max error {simulation['maximum_error_in_mcse']:.3f} MCSE.")
    print(f"Conditioned band-12 simulation used {conditioned['repetitions']:,} screens and differed by {conditioned['error_in_mcse']:.3f} MCSE.")
    print(f"Integrated and simulated {len(shared_factor['cases'])} shared-factor settings. Max grid-refinement gap {shared_factor['quadrature']['max_grid_refinement_gap']:.3g}; max simulation difference {shared_factor['maximum_error_in_mcse']:.3f} MCSE.")
    print(f"Integrated {len(shared_factor['batch_dependence']['rows'])} batch-dependence settings and checked {2 * len(smooth['rows'])} continuous alternative laws.")
    print(f"Independently checked {len(shared_factor['batch_capacity_reference']['checks'])} batch overload tails. Max gap {shared_factor['batch_capacity_reference']['max_tail_gap']:.3g}.")
    print(f"Checked raw batch simulations for {len(shared_factor['raw_batch_simulation'])} factor settings.")


if __name__ == "__main__":
    main()
