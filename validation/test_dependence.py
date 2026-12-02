import unittest
from fractions import Fraction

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

    def test_capacity_is_strictly_exceeded(self):
        self.assertAlmostEqual(capacity_tails(3, 1, .5)["overload"], .5)
        self.assertAlmostEqual(capacity_tails(3, 2, .25)["overload"], 1 / 64)
        self.assertEqual(capacity_tails(3, 3, 1), {"within": 1., "overload": 0.})

    def test_calibrated_capacity_is_the_smallest_feasible_integer(self):
        self.assertEqual(minimum_capacity(3, .5, .2), 2)
        self.assertGreater(capacity_tails(3, 1, .5)["overload"], .2)
        self.assertLessEqual(capacity_tails(3, 2, .5)["overload"], .2)


if __name__ == "__main__":
    unittest.main()
