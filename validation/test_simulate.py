import unittest
from math import comb, sqrt
from random import Random

import run
import simulate


class SimulationTests(unittest.TestCase):
    def test_raw_batch_simulation_preserves_full_sharing_and_reproducibility(self):
        options = ((), 1, .5, 1., 1., 8, 32, 53)
        counts = simulate.simulate_batch_counts(*options)
        self.assertEqual(set(counts), {0, 8})
        self.assertEqual(simulate.simulate_batch_counts(*options), counts)

    def test_no_report_has_undefined_conditional_estimates(self):
        result = simulate.simulate(lambda _: [1, 1], .05, 1, 2, 0)
        estimates = {row["metric"]: row for row in result["estimates"]}
        self.assertEqual(result["reports"], 0)
        self.assertIsNone(estimates["pfdr"]["estimate"])
        self.assertIsNone(estimates["pfdr"]["mcse"])
        self.assertIsNone(estimates["pfdr"]["zero_event_upper_95"])
        row = estimates["trueDiscoveryProbability"]
        self.assertEqual((row["estimate"], row["mcse"]), (0, 0))
        self.assertAlmostEqual(row["zero_event_upper_95"], 1 - .05**.5)

    def test_one_report_has_a_conditional_mean_without_a_standard_error(self):
        screens = iter(([.01, .01], [1, 1]))
        result = simulate.simulate(lambda _: next(screens), .05, 1, 2, 0)
        estimates = {row["metric"]: row for row in result["estimates"]}
        self.assertEqual(result["reports"], 1)
        self.assertEqual(estimates["pfdr"]["estimate"], .5)
        self.assertIsNone(estimates["pfdr"]["mcse"])
        self.assertAlmostEqual(estimates["falseOnlyGivenReport"]["zero_event_upper_95"], .95)

    def test_ties_at_the_final_rank_use_the_target_exactly(self):
        result = simulate.simulate(lambda _: [.03] * 103, .03, 102, 2, 0)
        self.assertEqual(result["reports"], 2)
        self.assertEqual(result["estimates"][1]["estimate"], 1)

    def test_decimal_tie_at_an_interior_rank_is_rejected(self):
        observed = simulate.simulate(lambda _: [.007] * 7 + [1] * 3, .01, 10, 2, 0)
        above = simulate.simulate(lambda _: [.007000000000000001] * 7 + [1] * 3, .01, 10, 2, 0)
        self.assertEqual(observed["reports"], 2)
        self.assertEqual(above["reports"], 0)

    def test_rounded_subnormal_cutoff_does_not_create_a_tie(self):
        q = float("5e-324")
        skipped = simulate.simulate(lambda _: [q, q, 1.], q, 3, 2, 0)
        endpoint = simulate.simulate(lambda _: [q, q, q], q, 3, 2, 0)
        self.assertEqual(skipped["reports"], 0)
        self.assertEqual(endpoint["reports"], 2)

    def test_constant_fractional_outcomes_have_zero_standard_error(self):
        result = simulate.simulate(lambda _: [.01] * 3, .05, 1, 10, 0)
        pfdr = next(row for row in result["estimates"] if row["metric"] == "pfdr")
        self.assertAlmostEqual(pfdr["estimate"], 1 / 3)
        self.assertEqual(pfdr["mcse"], 0)

    def test_zero_event_comparison_leaves_standardized_error_undefined(self):
        row = {"estimate": 0., "mcse": 0., "zero_event_upper_95": 3e-5, "effective_repetitions": 100_000}
        result = run.compare_simulation_metric(row, 8.64e-10)
        self.assertEqual(result["absolute_error"], 8.64e-10)
        self.assertIsNone(result["error_in_mcse"])

    def test_degenerate_fdp_uses_acceptance_tail_and_still_reports_95_percent_bound(self):
        row = {"metric": "fdr", "estimate": 0., "mcse": 0., "zero_event_upper_95": 3e-5,
               "effective_repetitions": 100_000, "positive_count": 0}
        result = run.compare_simulation_metric(row, .00004)
        self.assertEqual(result["zero_event_upper_95"], 3e-5)
        with self.assertRaisesRegex(ArithmeticError, "zero-event acceptance bound"):
            run.compare_simulation_metric(row, .001)

    def test_conditioning_draws_stay_in_the_low_null_support(self):
        mass, draw = simulate.condition_on_low_nulls(4, .25, 1, 3)
        self.assertEqual(mass, .15625)
        rng = Random(47)
        for _ in range(20):
            pvalues = draw(rng)
            self.assertEqual(len(pvalues), 4)
            self.assertGreaterEqual(sum(p <= .25 for p in pvalues[:3]), 2)
            self.assertTrue(.125 < pvalues[3] <= .1875)

    def test_constant_nonzero_monte_carlo_draws_still_require_agreement(self):
        result = simulate.simulate(lambda _: [.01, .01], .05, 1, 100, 0)
        estimates = {row["metric"]: row for row in result["estimates"]}
        self.assertIsNone(run.compare_simulation_metric(estimates["reportProbability"], 1)["error_in_mcse"])
        with self.assertRaisesRegex(ArithmeticError, "reportProbability"):
            run.compare_simulation_metric(estimates["reportProbability"], .44)
        with self.assertRaisesRegex(ArithmeticError, "pfdr"):
            run.compare_simulation_metric(estimates["pfdr"], .8)

    def test_rare_bernoulli_count_uses_the_reference_binomial_law(self):
        n = 100_000
        p = .00011238007096001464
        observed = 2 / n
        row = {"metric": "falseOnlyProbability", "effective_repetitions": n,
               "positive_count": 2, "estimate": observed, "mcse": sqrt(observed * (1 - observed) / (n - 1)),
               "zero_event_upper_95": None}
        result = run.compare_simulation_metric(row, p)
        self.assertGreater(result["error_in_mcse"], run.SIMULATION_MAX_SE)
        self.assertAlmostEqual(result["binomial_inclusive_tail"], .00099194641256, places=11)
        with self.assertRaisesRegex(ArithmeticError, "binomial acceptance region"):
            run.compare_simulation_metric(row, .001)

    def test_binomial_tail_matches_small_direct_sums_and_endpoints(self):
        n = 9
        for p in (0, .1, .5, .9, 1):
            masses = [comb(n, k) * p**k * (1 - p)**(n - k) for k in range(n + 1)]
            for k in range(n + 1):
                with self.subTest(p=p, k=k):
                    expected = min(sum(masses[:k + 1]), sum(masses[k:]))
                    self.assertAlmostEqual(simulate.binomial_inclusive_tail(n, k, p), expected, places=13)

    def test_perfect_shared_factor_gives_equal_p_values_at_equal_shifts(self):
        shared = simulate.shared_factor_gaussian_draws(Random(123), (0., 0.), 1.)
        independent = simulate.shared_factor_gaussian_draws(Random(123), (0., 0.), 0.)
        self.assertEqual(shared[0], shared[1])
        self.assertNotEqual(independent[0], independent[1])


if __name__ == "__main__":
    unittest.main()
