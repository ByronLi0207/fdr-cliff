import unittest
from random import Random

import run
import simulate


class SimulationTests(unittest.TestCase):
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

    def test_constant_fractional_outcomes_have_zero_standard_error(self):
        result = simulate.simulate(lambda _: [.01] * 3, .05, 1, 10, 0)
        pfdr = next(row for row in result["estimates"] if row["metric"] == "pfdr")
        self.assertAlmostEqual(pfdr["estimate"], 1 / 3)
        self.assertEqual(pfdr["mcse"], 0)

    def test_zero_event_comparison_leaves_standardized_error_undefined(self):
        row = {"estimate": 0., "mcse": 0., "zero_event_upper_95": 3e-5}
        result = run.compare_simulation_metric(row, 8.64e-10)
        self.assertEqual(result["absolute_error"], 8.64e-10)
        self.assertIsNone(result["error_in_mcse"])

    def test_perfect_shared_factor_gives_equal_p_values_at_equal_shifts(self):
        shared = simulate.shared_factor_gaussian_draws(Random(123), (0., 0.), 1.)
        independent = simulate.shared_factor_gaussian_draws(Random(123), (0., 0.), 0.)
        self.assertEqual(shared[0], shared[1])
        self.assertNotEqual(independent[0], independent[1])


if __name__ == "__main__":
    unittest.main()
