# Validation

Run from the repository root.

```sh
python3 -B validation/run.py
python3 -B -m unittest discover -s validation -p 'test_*.py'
```

The first command uses the locked Python and Node runtimes with standard libraries. It recalculates the reference probabilities, checks the production browser kernel, regenerates the seeded screens, and writes the evidence below. The unit tests cover a closed-form null case, a report determined by a later rank, and complete labeled enumerations with moving-band and unequal alternatives.

- [Readable results](results.md) shows report composition, spread sensitivity, fixed-effect results, and numerical agreement.
- [Sensitivity figure](sensitivity.svg) plots the computed scenarios. Points mark calculated settings, and lines connect adjacent points.
- [Point-by-point comparison](comparison.csv) lists every joint cell with positive mass in either implementation, the requested scalars, and the Gaussian CDF grid checks.
- [Monte Carlo estimates](simulation.csv) includes seeds, replicate counts, eligible denominators, estimates, and Monte Carlo standard errors.
- [Result data](key-results.json) includes the complete moving-band curve, the spread and fixed-effect grids, small-target cases, and the exact rational tail probability.

## Independent reference law

For a candidate terminal rank $r$, choose the identities of the rejected observations and multiply their CDF values at the rank threshold. The remaining observations must all exceed that threshold. Their order statistics must also clear every later threshold. This factorization gives the joint mass of the total and false rejection counts. See the [published exact average-power calculation, §2.3](https://pmc.ncbi.nlm.nih.gov/articles/PMC3020656/#S5), the [fixed-mixture formula, Eq. 5.6 and Theorem 3](https://www3.stat.sinica.edu.tw/statistica/oldpdf/A24n11.pdf#page=15), and the [OrdStat worked example](https://github.com/jvschroeder/OrdStatExamples/blob/master/example_fdp.R).

The reference uses the [terminal-rank recurrence](../paper/method.md#independent-reference) to compute the remaining order-statistic probability. It subtracts disjoint later-rank events at every state in exact rational arithmetic. The browser walks thresholds downward and thins active counts by conditional binomials. The Gaussian probabilities in the reference are rational representations of independently computed, double-precision CDF grid values. The band calculations use rational inputs throughout. The shifted-threshold check uses [Lemma 4.2, Eq. 4.4 at zero rejections](https://projecteuclid.org/journals/annals-of-statistics/volume-30/issue-1/Multiple-hypotheses-testing-and-expected-number-of-type-I-errors/10.1214/aos/1015362191.pdf#page=12).

The comparison sums probabilities of rare true-signal inclusion directly from the joint cells. It checks absolute and relative error for nonzero true-signal inclusion probabilities. The reference identities, including the adjacent-band mixture law, are tested as exact equalities. The simulation independently generates raw p-values or Gaussian scores and applies BH to the sorted p-values. Monte Carlo standard errors use the sample variance of the per-screen statistic and the number of screens in the relevant denominator. For conditional metrics that denominator is the observed number of nonempty reports.

## Optional package cross-check

The supplemental [OrdStat check](check_ordstat.R) calls the upstream fixed-configuration FDP routine for the moving-band and split-band examples, including the rare band tail and the small target. It compares the entire joint law and sums reporting and true-discovery probabilities from their cells. Run `Rscript --vanilla validation/check_ordstat.R` with the pinned OrdStat source built in a project-local R library. The browser and standard-library reproduction have no R dependency. [Pinned upstream source](https://github.com/jvschroeder/OrdStat/tree/c1dc42db765b50906ce20e5584542f4efbf20306)

## Data and permission

The inputs are theoretical CDFs and synthetic draws created by [the generator](simulate.py). No dataset download, private records, accounts, or external assets are required. The Gaussian benchmark draws independent unit-variance scores with standardized effects recorded in [the result data](key-results.json). The first group has zero effect. Moving-band and spread cases generate uniform null p-values and uniform draws inside each assigned alternative band. These fulfill a design question where the true effects must be known. The code is provided under [the repository MIT license](../LICENSE).
