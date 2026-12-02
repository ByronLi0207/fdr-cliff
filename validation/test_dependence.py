import unittest
from fractions import Fraction
from math import asin, pi

import dependence
from dependence import capacity_tails, conditional_gaussian_law, integrate_gaussian_law, minimum_capacity
from reference import gaussian_cdf, terminal_law


class GaussianFactorTests(unittest.TestCase):
    def test_independent_node_agrees_with_rational_terminal_law(self):
        q = Fraction(1, 20)
        effects = (1., 2.)
        alternatives = tuple((1, gaussian_cdf(4, q, effect)) for effect in effects)
        expected = terminal_law(4, q, alternatives)
        observed = conditional_gaussian_law(2, effects, float(q), 0., 1.5)
        for key in observed.keys() | expected.keys():
            self.assertAlmostEqual(observed.get(key, 0.), float(expected.get(key, 0)), places=14)

    def test_conditioning_integrates_to_the_one_test_marginal(self):
        law = integrate_gaussian_law(1, (), .05, .5)[16]
        self.assertAlmostEqual(law[1, 1], .05, places=12)
        self.assertAlmostEqual(law[0, 0], .95, places=12)

    def test_composite_simpson_requires_nested_integer_grids(self):
        for levels in ((6, 16), (8, 17), (8, 15), (0, 16), (8.0, 16), ()):
            with self.subTest(levels=levels):
                with self.assertRaises(ValueError):
                    integrate_gaussian_law(1, (), .05, .5, levels)

    def test_capacity_is_strictly_exceeded(self):
        self.assertAlmostEqual(capacity_tails(3, 1, .5)["overload"], .5)
        self.assertAlmostEqual(capacity_tails(3, 2, .25)["overload"], 1 / 64)
        self.assertEqual(capacity_tails(3, 3, 1), {"within": 1., "overload": 0.})

    def test_calibrated_capacity_is_the_smallest_feasible_integer(self):
        self.assertEqual(minimum_capacity(3, .5, .2), 2)
        self.assertGreater(capacity_tails(3, 1, .5)["overload"], .2)
        self.assertLessEqual(capacity_tails(3, 2, .5)["overload"], .2)

    def test_exact_capacity_boundary_includes_equality(self):
        # P(Bin(4, .5) > 2) = (4 + 1) / 16 exactly.
        self.assertEqual(minimum_capacity(4, .5, .3125), 2)
        self.assertEqual(minimum_capacity(4, .5, .31249999999999994), 3)

    def test_batch_mixture_matches_two_screen_normal_orthant_probability(self):
        # Two one-null screens are bivariate normal at level .5.
        result = dependence.batch_dependence_checks(1, (), .5, .5, 2, 1, .05, levels=(8, 16))
        self.assertEqual([row["cross_screen_correlation"] for row in result["rows"]], [0., .05, .5])
        for row in result["rows"]:
            correlation = row["cross_screen_correlation"]
            self.assertAlmostEqual(row["mean_lists"], 1, places=12)
            self.assertAlmostEqual(row["report_indicator_correlation"], 2 * asin(correlation) / pi, places=12)
            self.assertAlmostEqual(row["reference_overload"], .25 + asin(correlation) / (2 * pi), places=12)

    def test_independent_capacity_reference_checks_both_sides_of_the_boundary(self):
        rows = dependence.batch_dependence_checks(1, (), .5, .5, 2, 1, .05, levels=(8, 16))["rows"]
        result = dependence.batch_capacity_reference(1, (), .5, .5, 2, .05, rows,
                                                      sensitivity_correlations=(.04, .06))
        self.assertEqual(result["reference_capacity"], 1)
        for row in result["checks"]:
            correlation = row["cross_screen_correlation"]
            expected = .25 + asin(correlation) / (2 * pi) if row["capacity"] == 1 else 0.
            self.assertAlmostEqual(row["overload"], expected, places=12)
        for row in result["sensitivity"]:
            self.assertEqual(row["capacity"], 2)
            self.assertGreater(row["overload_at_reference_capacity"], .05)

    def test_high_gaussian_correlation_preserves_one_test_marginal(self):
        law = integrate_gaussian_law(1, (), .05, .95, (16, 32))
        for level in law:
            self.assertAlmostEqual(law[level][1, 1], .05, places=12)
            self.assertAlmostEqual(law[level][0, 0], .95, places=12)

    def test_near_singular_factor_refines_an_unresolved_starting_grid(self):
        for rho in (.999, 1 - 1e-12):
            with self.subTest(rho=rho):
                by_level = integrate_gaussian_law(1, (), .05, rho, (8, 16))
                self.assertEqual(set(by_level), {8, 16})
                for law in by_level.values():
                    self.assertAlmostEqual(law[1, 1], .05, places=12)
                    self.assertAlmostEqual(law[0, 0], .95, places=12)

    def test_near_singular_two_test_joint_mass_matches_the_orthant_formula(self):
        rho = .9999
        law = integrate_gaussian_law(2, (), .5, rho, (8,))[8]
        self.assertAlmostEqual(law[2, 2], .25 + asin(rho) / (2 * pi), places=12)


if __name__ == "__main__":
    unittest.main()
