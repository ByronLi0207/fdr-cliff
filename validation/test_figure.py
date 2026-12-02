"""Check that the adjacent-band plot uses the nonlinear probability mixture."""

import unittest
from fractions import Fraction

import figure
from reference import band_cdf, split_cdf, summarize, terminal_law


class SplitCurveTests(unittest.TestCase):
    def test_between_tabulated_points_matches_the_rational_joint_law(self):
        m, signals = 24, 3
        q = Fraction(1, 20)
        moving_rows = [
            {"band": band, "summary": summarize(terminal_law(m, q, ((signals, band_cdf(m, band)),)))}
            for band in (4, 5, 6)
        ]
        results = {"setup": {"signals": signals}, "moving_band": moving_rows}
        curves = figure.build_split_curves(results)

        early = Fraction(371, 1000)
        for band in (4, 5):
            with self.subTest(band=band):
                row = next(row for row in curves[str(band)] if row["early_fraction"] == float(early))
                model = ((signals, split_cdf(m, band, early)),)
                expected = summarize(terminal_law(m, q, model))["pfdr"]
                self.assertAlmostEqual(row["summary"]["pfdr"], float(expected), places=14)
