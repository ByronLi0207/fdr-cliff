"""Regenerate the exact, cross-implementation and simulation evidence."""

import csv
import json
import os
import subprocess
from dataclasses import dataclass
from fractions import Fraction as Q
from math import isfinite
from pathlib import Path
from typing import Optional, Tuple

from figure import draw_sensitivity
from reference import band_cdf, gaussian_cdf, split_cdf, summarize, terminal_law
from simulate import gaussian_draws, shared_factor_gaussian_draws, simulate, uniform_band_draws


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
SIMULATION_MAX_SE = 5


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
    return {
        **case.parameters(),
        "summary": {key: float(value) if value is not None else None for key, value in summary.items()},
        "per_1000": {
            "report": float(summary["reportProbability"] * 1000),
            "with_true": float(summary["trueDiscoveryProbability"] * 1000),
            "all_false": float(summary["falseOnlyProbability"] * 1000),
        },
    }


def reference_checks(cases: list, laws: dict, summaries: dict) -> dict:
    for case in cases:
        summary = summaries[case.id]
        if summary["fdr"] != case.q * (M - case.signals) / M:
            raise ArithmeticError(f"Exact BH FDR identity failed for {case.id}")
        if summary["reportProbability"] != summary["trueDiscoveryProbability"] + summary["falseOnlyProbability"]:
            raise ArithmeticError(f"Report composition failed for {case.id}")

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
    }


def compare_engine(cases: list, laws: dict, summaries: dict) -> Tuple[dict, list]:
    witness = {"q": 0.05, "pvalues": [0.005, 0.021, 0.029, 0.8, 0.9], "eligible_ranks": [1, 3]}
    payload = {"cases": [case.parameters() for case in cases], "witness": witness}
    process = subprocess.run(
        [os.environ.get("NODE", "node"), str(OUTPUT / "engine-probe.cjs")],
        input=json.dumps(payload), text=True, capture_output=True, check=True,
    )
    probe = json.loads(process.stdout)
    expected_rank = max(witness["eligible_ranks"])
    expected_cutoff = witness["q"] * expected_rank / len(witness["pvalues"])
    if probe["witness"]["rejections"] != expected_rank or abs(probe["witness"]["cutoff"] - expected_cutoff) > ENGINE_TOLERANCE:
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
    return {
        "cases": len(cases), "joint_cells": joint_cells,
        "max_joint_absolute_error": largest_joint, "max_summary_absolute_error": largest_summary,
        "max_true_relative_error": largest_true_relative, "max_first_crossing_absolute_error": largest_first,
        "max_gaussian_cdf_absolute_error": largest_cdf, "absolute_tolerance": ENGINE_TOLERANCE,
        "true_relative_tolerance": RELATIVE_TRUE_TOLERANCE,
        "band_12_true": {"reference": true_reference, "browser": rare, "absolute_error": abs(rare - true_reference)},
        "first_vs_last": {**witness, "first_crossing": min(witness["eligible_ranks"]), "bh_rank": probe["witness"]["rejections"]},
    }, rows


def compare_simulation_metric(estimate: dict, exact: float) -> dict:
    observed, mcse = estimate["estimate"], estimate["mcse"]
    error = abs(observed - exact) if observed is not None else None
    return {
        **estimate,
        "reference": exact,
        "absolute_error": error,
        "error_in_mcse": error / mcse if mcse else None,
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
            compare_simulation_metric(row, float(summaries[name][row["metric"]]))
            for row in simulation["estimates"]
        ]
        for row in compared:
            gap_se = row["error_in_mcse"]
            bound = row["zero_event_upper_95"]
            if gap_se is not None:
                if gap_se > SIMULATION_MAX_SE and row["absolute_error"] > 2e-15:
                    raise ArithmeticError(f"Simulation of {name} disagreed on {row['metric']}")
                greatest_gap_se = max(greatest_gap_se, gap_se)
            if bound is not None and row["reference"] > bound:
                raise ArithmeticError(f"Reference exceeds the zero-event bound for {name} {row['metric']}")
        simulation["estimates"] = compared
        records.append({"id": name, **simulation})
    return {"cases": records, "maximum_error_in_mcse": greatest_gap_se, "tolerance_in_mcse": SIMULATION_MAX_SE}


def dependence_checks(summaries: dict) -> dict:
    effects = (0,) * (M - SIGNALS) + EFFECTS
    seed = 6_021_301
    capacity = 500
    records = []
    # Use the same draws at every setting to make the target comparison paired.
    for rho in (0.0, 0.25, 0.5):
        for q in (0.01, 0.05):
            def draw_screen(rng):
                return shared_factor_gaussian_draws(rng, effects, rho)

            record = simulate(draw_screen, q, M - SIGNALS, SIMULATION_REPETITIONS, seed)
            if rho == 0:
                exact = summaries[f"gaussian-q-{q:g}"]
                compared = [compare_simulation_metric(row, float(exact[row["metric"]])) for row in record["estimates"]]
                if any(row["error_in_mcse"] is not None and row["error_in_mcse"] > SIMULATION_MAX_SE for row in compared):
                    raise ArithmeticError(f"Independent shared-factor control disagreed at q={q:g}")
                record["estimates"] = compared
            records.append({"id": f"shared-rho-{rho:g}-q-{q:g}", "rho": rho, "q": q, **record})
    return {"effects": list(EFFECTS), "review_capacity_per_1000": capacity, "cases": records}


def write_csv(filename: str, header: tuple, rows: list) -> None:
    with (OUTPUT / filename).open("w", newline="", encoding="utf-8") as stream:
        writer = csv.writer(stream, lineterminator="\n")
        writer.writerow(header)
        writer.writerows(rows)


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

    dependence = results["shared_factor"]
    capacity = dependence["review_capacity_per_1000"]
    lines.extend([
        "", "## Shared-factor dependence and review capacity", "",
        "Each screen uses Gaussian scores `Z_i = effect_i + sqrt(rho) * W + sqrt(1 - rho) * e_i` with independent standard-normal `W` and `e_i`. The scores have fixed marginal variances and effects, with pairwise correlation rho. The one-sided null p-values retain uniform marginals. The same random draws are used at every setting. The independent setting is also compared with the exact law.",
        "",
        f"Each cell uses {SIMULATION_REPETITIONS:,} simulated screens. Values in parentheses are Monte Carlo standard errors on the displayed scale. The illustrative capacity of {capacity} lists per 1,000 screens is compared with each estimated mean workload. The results describe this shared-factor model and the listed targets.",
        "",
        "| Correlation | BH target | Lists per 1,000 | With true per 1,000 | All false per 1,000 | FDR | pFDR | Mean capacity |",
        "| ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
    ])
    for case in dependence["cases"]:
        metrics = {row["metric"]: row for row in case["estimates"]}
        workload = metrics["reportProbability"]["estimate"] * 1000
        cells = []
        for name in ("reportProbability", "trueDiscoveryProbability", "falseOnlyProbability", "fdr", "pfdr"):
            row = metrics[name]
            if name in ("fdr", "pfdr"):
                cells.append(f"{row['estimate']:.2%} ({100 * row['mcse']:.2f} pp)")
            else:
                cells.append(f"{1000 * row['estimate']:.1f} ({1000 * row['mcse']:.2f})")
        usage = "Within" if workload <= capacity else "Over"
        lines.append(f"| {case['rho']:.2f} | {case['q']:.0%} | {' | '.join(cells)} | {usage} |")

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
    rare_note += f" At the exact probability, the expected hit count is {rare['reference'] * rare_draws:.4g}. The joint-law comparison supplies the useful precision at this tail."
    lines.extend([
        "", "## Exact and numerical checks", "",
        f"- Joint-mass comparison across {numerical['cases']} cases and {numerical['joint_cells']} cells gave a maximum absolute difference of {numerical['max_joint_absolute_error']:.3g}. The maximum absolute difference across summary metrics was {numerical['max_summary_absolute_error']:.3g}.",
        f"- Band 12 true-signal selection probability was {rare['reference']:.14g} in the rational reference and {rare['browser']:.14g} in the browser kernel. Absolute difference was {rare['absolute_error']:.3g}. These are analytic calculations at fixed model inputs.",
        f"- The exact FDR and report-composition identities held across {algebra['fdr_identity_cases']} rational cases. The adjacent-band joint-law identity held across {algebra['adjacent_mixture_cases']} mixed cases, including endpoint and small-target cases.",
        f"- The shifted-linear-threshold formula held exactly in {algebra['shifted_threshold_cases']} cases. At target {float(SMALL_Q):.0e}, the largest absolute difference from the corresponding limit was {algebra['small_q_largest_limit_gap']:.3g}.",
        f"- An observed rank witness crosses first at rank {numerical['first_vs_last']['first_crossing']} and has BH rejection rank {numerical['first_vs_last']['bh_rank']}.",
        "", "## Monte Carlo checks", "",
        f"Each case draws {SIMULATION_REPETITIONS:,} independent labeled screens. The largest standardized difference across checked metrics was {results['simulation']['maximum_error_in_mcse']:.3f} Monte Carlo standard errors.",
        "The conditional estimates use only nonempty lists. With zero eligible draws the estimate and standard error are undefined. With one eligible draw the estimate is available and the standard error is undefined. A standardized difference requires a positive standard error.",
        rare_note,
        "", "[Sensitivity figure](sensitivity.svg) · [Numerical comparisons](comparison.csv) · [Monte Carlo estimates and errors](simulation.csv) · [Machine-readable results](key-results.json)", "",
    ])
    (OUTPUT / "results.md").write_text("\n".join(lines), encoding="utf-8")


def main() -> None:
    cases_by_group = grid()
    cases = [case for group in cases_by_group.values() for case in group]
    laws = {case.id: terminal_law(M, case.q, case.alternatives()) for case in cases}
    summaries = {name: summarize(law) for name, law in laws.items()}
    algebra = reference_checks(cases, laws, summaries)
    numerical, comparison_rows = compare_engine(cases, laws, summaries)
    simulation = simulation_checks(cases, summaries)
    shared_factor = dependence_checks(summaries)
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
    }
    result["fixed_q_effects"].append(next(row for row in result["fixed_gaussian"] if row["q"] == float(DEFAULT_Q)))
    simulation_rows = [
        (
            case["id"], case["seed"], case["repetitions"], row["effective_repetitions"], row["metric"],
            row.get("reference"), row["estimate"], row["mcse"], row.get("error_in_mcse"), row["zero_event_upper_95"],
        )
        for case in simulation["cases"] + shared_factor["cases"]
        for row in case["estimates"]
    ]
    (OUTPUT / "key-results.json").write_text(json.dumps(result, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    write_csv("comparison.csv", ("scenario", "comparison", "quantity", "reference", "browser_kernel", "absolute_error"), comparison_rows)
    write_csv("simulation.csv", ("scenario", "seed", "repetitions", "effective_repetitions", "metric", "reference", "estimate", "mcse", "error_in_mcse", "zero_event_upper_95"), simulation_rows)
    write_tables(result)
    draw_sensitivity(result, OUTPUT / "sensitivity.svg")
    print(f"Compared {numerical['cases']} cases and {numerical['joint_cells']} joint cells across implementations.")
    print(f"Maximum absolute joint error {numerical['max_joint_absolute_error']:.3g}; summary error {numerical['max_summary_absolute_error']:.3g}.")
    print(f"Verified {algebra['adjacent_mixture_cases']} exact adjacent-band identities and {algebra['shifted_threshold_cases']} shifted-threshold checks.")
    print(f"Monte Carlo checks passed on {len(simulation['cases'])} seeded cases of {SIMULATION_REPETITIONS:,} screens. Max error {simulation['maximum_error_in_mcse']:.3f} MCSE.")
    print(f"Simulated {len(shared_factor['cases'])} shared-factor settings, including two independent controls.")


if __name__ == "__main__":
    main()
