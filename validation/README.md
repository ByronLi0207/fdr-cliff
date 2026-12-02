# Validation

Run from the repository root.

```sh
make all
```

The command checks the executable versions in `.tool-versions`. It runs the unit tests, recalculates the reference probabilities, checks the production browser kernel, regenerates the seeded screens, and writes the evidence below. Use `make test` for the tests alone or `make reproduce` for the evidence and figures. The unit tests cover a closed-form null case, a report determined by a later rank, and complete labeled enumerations with moving-band and unequal alternatives.

- [Readable results](results.md) shows report composition, spread sensitivity, fixed-effect results, and numerical agreement.
- [Sensitivity figure](sensitivity.svg) plots the computed scenarios. Points mark calculated settings, and lines connect adjacent points.
- [Point-by-point comparison](comparison.csv) lists every joint cell with positive mass in either implementation, the requested scalars, and the Gaussian CDF grid checks.
- [Monte Carlo estimates](simulation.csv) includes seeds, replicate counts, eligible denominators, estimates, Monte Carlo standard errors, and the reference binomial tails for event counts.
- [Result data](key-results.json) includes the complete moving-band curve, the spread and fixed-effect grids, extreme Gaussian grid checks, and the conditional rare-event simulation.
- [Article data](../docs/validation-data.js) carries the displayed sensitivity estimates, independent capacity benchmark, and comparison table into the offline article.

## Independent reference law

For a candidate terminal rank $r$, choose the identities of the rejected observations and multiply their CDF values at the rank threshold. The remaining observations must all exceed that threshold. Their order statistics must also clear every later threshold. This factorization gives the joint mass of the total and false rejection counts. See the [published exact average-power calculation, §2.3](https://pmc.ncbi.nlm.nih.gov/articles/PMC3020656/#S5), the [fixed-mixture formula, Eq. 5.6 and Theorem 3](https://www3.stat.sinica.edu.tw/statistica/oldpdf/A24n11.pdf#page=15), and the [OrdStat worked example](https://github.com/jvschroeder/OrdStatExamples/blob/master/example_fdp.R).

The reference uses the [terminal-rank recurrence](../paper/method.md#independent-reference) to compute the remaining order-statistic probability. It subtracts disjoint later-rank events at every state in exact rational arithmetic. A [nonnegative reverse interval recurrence](nonnegative_reference.py) independently reproduces representative joint laws with exact equality. The browser walks thresholds downward and thins active counts by conditional binomials. The Gaussian probabilities in the reference are rational representations of independently computed, double-precision CDF grid values. The band calculations use rational inputs throughout. The shifted-threshold check uses [Lemma 4.2, Eq. 4.4 at zero rejections](https://projecteuclid.org/journals/annals-of-statistics/volume-30/issue-1/Multiple-hypotheses-testing-and-expected-number-of-type-I-errors/10.1214/aos/1015362191.pdf#page=12).

For Gaussian thresholds below binary64's normal range, the reference inverts the normal tail at the logarithm of the rational threshold. This preserves the mathematical cutoff even if its rounded representation is zero. The Gaussian CDF itself is still tabulated in double precision, with a separate log reference for the extreme one-test tail checks.

The comparison sums probabilities of rare true-signal inclusion directly from the joint cells. It checks absolute and relative error for nonzero true-signal inclusion probabilities. The reference identities, including the adjacent-band mixture law, are tested as exact equalities. The simulation generates raw p-values or Gaussian scores and applies BH to the sorted p-values. Monte Carlo standard errors use the sample variance and the number of observations in the relevant denominator. For conditional metrics the denominator is the observed number of nonempty reports. With zero eligible draws, the estimate and Monte Carlo standard error are unavailable. One draw supplies an estimate. A standard error requires at least two observations.

A standardized error requires a positive Monte Carlo standard error. For Bernoulli metrics, verify the count $x$ against $X\sim\operatorname{Bin}(n,p)$ at the reference probability $p$, with $n$ the number of eligible draws. Accept when both $\Pr(X\le x)$ and $\Pr(X\ge x)$ meet the one-sided standard normal five-sigma tail probability. This uses the binomial distribution directly, including at zero hits. A standardized difference is descriptive for these metrics.

When every eligible observation of a bounded statistic $Y\in[0,1]$ is zero, the simulation reports the one-sided 95% upper bound $1-0.05^{1/n}$ for $\Pr(Y>0)$. This also bounds $E[Y]$ because $E[Y]\le\Pr(Y>0)$. For acceptance at zero variance, use $\alpha=\Phi(-5)$ and require that the reference mean lie below $1-\alpha^{1/n}$ in the all-zero case. For a positive constant $y$, fix $y$ from the first observation and use the remaining $n-1$ observations to obtain $u=1-\alpha^{1/(n-1)}$ for $\Pr(Y\ne y)$. Check the reference mean against $[y(1-u),y+(1-y)u]$. With positive variance the non-Bernoulli check uses the five-MCSE rule as an approximation. [Simulation estimates](simulation.csv)

The ordinary band-12 simulation observes zero hits. A separate conditional run draws screens from the event that enough null p-values fall below the target for a true discovery to be possible. It rescales the conditional hit estimate and the standard error by the exact binomial mass of that event. [Rare-event check](results.md#conditional-simulation-of-the-band-12-tail)

## Effect and dependence sensitivity

The fixed-target scenarios change the independent Gaussian effect profile with the target held at 5%. The smooth-band comparison also varies the signal score standard deviation around each of two adjacent p-value midpoints. Both rational recursions check its joint law for each tabulated CDF grid. [Continuous band results](results.md#continuous-alternatives-centered-in-adjacent-bands)

The shared-factor scenarios reuse the same synthetic noise draws at two targets and several correlations. A positive-term recurrence through ascending threshold intervals computes the grouped terminal-count law conditional on a Gaussian factor value. The integrator refines nested Simpson grids where transitions are resolved and splits Gauss–Legendre panels around the narrow transitions of near-singular factors. Joint-cell refinement and total mass are checked before returning. A one-test calculation also checks the known marginal, and the independent case compares against the rational terminal-rank law. [Conditional integration](dependence.py) · [Sensitivity results](results.md#shared-factor-dependence-and-review-capacity)

Capacity calibration compares independent screens with screens sharing some or all of their common-factor noise. It integrates a conditional binomial list-count distribution over the batch factor. The second calculation uses different quadrature and conditional binomial tails to verify the decision at each selected capacity and its predecessor. One sensitivity analysis varies the assumed cross-screen correlation. Another keeps that correlation fixed and changes the distribution of the sharing regime. [Overload and capacity calculations](results.md#independent-capacity-tail-check-and-parameter-sensitivity) · [Matched-correlation batch models](results.md#batch-dependence-with-the-same-pairwise-correlation)

For nearly shared factors the two integrations change variables to resolve narrow conditional distributions. The batch routine checks tail refinement and capacity stability, and a zero-risk decision follows the support. A third check draws raw Gaussian scores for whole batches and counts overloads directly. Each estimate uses independent batches. [Raw batch simulation](results.md#raw-batch-simulation)

## JavaScript kernel benchmark

Run the benchmark from the project directory.

```sh
node validation/benchmark-core.cjs
```

The benchmark uses a 5% BH target with three cohorts of 63 tests. It reports runtime, hardware, and a SHA-256 of the joint law and summary. It accepts a path to a comparison engine as its first argument. In the historical optimization comparison, three alternating runs per engine gave median times of 11.410 seconds at `e5a43d1` and 2.569 seconds after the change on macOS arm64. All runs in that comparison yielded the same hash. Timing depends on the machine and workload. [Benchmark source](benchmark-core.cjs)

## Optional package cross-check

The supplemental [OrdStat check](check_ordstat.R) compares the joint law and directly sums reporting and true-discovery probabilities. The [bootstrap](install_ordstat.sh) uses the pinned upstream source, versioned CRAN binaries and a project-local library. On arm64 macOS with R 4.5 and a C++ toolchain, run these commands from the project root.

```sh
sh validation/install_ordstat.sh
Rscript --vanilla validation/check_ordstat.R
```

The checker discovers `.ordstat/library` from the project root. On other platforms, build the pinned source against compatible releases of Rcpp, RcppParallel and RcppThread in a local library. For recent TBB headers, set `R_MAKEVARS_USER` to a local Makevars file with `CXX11FLAGS += -include tbb/enumerable_thread_specific.h` before installing. The ordinary build and browser have no R dependency. [Pinned upstream source](https://github.com/jvschroeder/OrdStat/tree/c1dc42db765b50906ce20e5584542f4efbf20306)

## Data and permission

The inputs are theoretical CDFs and synthetic draws created by [the generator](simulate.py). No dataset download, private records, accounts, or external assets are required. The Gaussian benchmark draws independent unit-variance scores with standardized effects recorded in [the result data](key-results.json). The first group has zero effect. Moving-band and spread cases generate uniform null p-values and uniform draws inside each assigned alternative band. These fulfill a design question where the true effects must be known. The code is provided under [the repository MIT license](../LICENSE).
