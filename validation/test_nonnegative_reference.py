import unittest
from fractions import Fraction as Q

from nonnegative_reference import nonnegative_terminal_law
from reference import band_cdf, gaussian_cdf, split_cdf, terminal_law


class NonnegativeReferenceTests(unittest.TestCase):
    def test_matches_subtractive_reference_exactly(self):
        m = 24
        q = Q(1, 20)
        alternatives = (
            ("all null", ()),
            ("band 4", ((3, band_cdf(m, 4)),)),
            ("band 5", ((3, band_cdf(m, 5)),)),
            ("band 12", ((3, band_cdf(m, 12)),)),
            ("split", ((3, split_cdf(m, 4, Q(1, 2))),)),
            ("Gaussian", tuple((1, gaussian_cdf(m, q, delta)) for delta in (1, 2, 3))),
        )
        for scenario, groups in alternatives:
            with self.subTest(scenario=scenario):
                result = nonnegative_terminal_law(m, q, groups)
                reference = terminal_law(m, q, groups)
                self.assertEqual(result, {cell: mass for cell, mass in reference.items() if mass})
                self.assertEqual(sum(result.values()), 1)

    def test_preserves_tiny_joint_mass_in_exact_arithmetic(self):
        tiny = Q(1, 10**162)
        result = nonnegative_terminal_law(3, Q(1, 20), ((3, (0, 0, tiny, tiny)),))
        self.assertEqual(result[(2, 0)], 3 * tiny**2 * (1 - tiny))
        self.assertEqual(result[(3, 0)], tiny**3)
