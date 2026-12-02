"""Small checks for the independent terminal-rank implementation."""

import itertools
import unittest
from collections import defaultdict
from fractions import Fraction as Q
from math import log, prod

from reference import band_cdf, gaussian_cdf, split_cdf, terminal_law


def labeled_law(cdfs, nulls):
    m = len(cdfs)
    categories = []
    for cdf in cdfs:
        probabilities = [cdf[j] - cdf[j - 1] for j in range(1, m + 1)] + [1 - cdf[-1]]
        categories.append([(i, probability) for i, probability in enumerate(probabilities, 1) if probability])

    law = defaultdict(Q)
    for occupied in itertools.product(*categories):
        cells, probabilities = zip(*occupied)
        rank = max((j for j in range(1, m + 1) if sum(cell <= j for cell in cells) >= j), default=0)
        false = sum(cell <= rank for cell in cells[:nulls])
        law[rank, false] += prod(probabilities)
    return dict(law)


class TerminalRankTests(unittest.TestCase):
    def test_subnormal_gaussian_grid_keeps_the_first_positive_threshold(self):
        q = Q.from_float(5e-324)
        self.assertEqual(gaussian_cdf(2, q, 0), (0, q / 2, q))
        cdf = gaussian_cdf(2, q, 2)
        self.assertLess(0, cdf[1])
        self.assertLess(cdf[1], cdf[2])
        # R's log-probability qnorm and pnorm, using log(2)*(-1075,-1074).
        self.assertAlmostEqual(log(float(cdf[1])), -670.10911145356181, places=10)
        self.assertAlmostEqual(log(float(cdf[2])), -669.45194416459697, places=10)

    def test_gaussian_grid_preserves_an_interior_threshold_rounded_to_one(self):
        q = 1 - Q(1, 10**18)
        self.assertEqual(float(q), 1.0)
        self.assertLess(gaussian_cdf(1, q, -1)[1], 1)

    def test_all_null_two_test_closed_form(self):
        q = Q(1, 10)
        self.assertEqual(terminal_law(2, q, ()), {(0, 0): 1 - q, (1, 1): q * (1 - q), (2, 2): q**2})

    def test_later_eligible_rank_determines_composition(self):
        q = Q(1, 10)
        law = terminal_law(2, q, ((1, band_cdf(2, 2)),))
        self.assertEqual(law, {(0, 0): 1 - q, (2, 1): q})

    def test_direct_labeled_enumeration_for_unequal_signals(self):
        m = 4
        q = Q(1, 8)
        cdfs = [tuple(q * j / m for j in range(m + 1))] * 2
        cdfs += [split_cdf(m, 2, Q(1, 3)), band_cdf(m, 3)]
        observed = terminal_law(m, q, ((1, cdfs[2]), (1, cdfs[3])))
        self.assertEqual(observed, labeled_law(cdfs, 2))

    def test_moving_band_grid_by_labeled_enumeration(self):
        for m in range(2, 6):
            for signals in range(m):
                nulls = m - signals
                for band in range(1, m + 1):
                    alternative = band_cdf(m, band)
                    for q in (Q(1, 20), Q(3, 20)):
                        with self.subTest(m=m, signals=signals, band=band, q=q):
                            null_cdf = tuple(q * j / m for j in range(m + 1))
                            cdfs = [null_cdf] * nulls + [alternative] * signals
                            groups = ((signals, alternative),) if signals else ()
                            self.assertEqual(terminal_law(m, q, groups), labeled_law(cdfs, nulls))


if __name__ == "__main__":
    unittest.main()
