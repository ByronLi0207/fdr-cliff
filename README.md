# The False-Discovery Cliff

Explore the exact finite-sample behavior of Benjamini–Hochberg screens that send nonempty discovery lists to review. At a 5% target, moving three true signals across one cutoff raises the average false share of a reviewed list from **27.01% to 78.69%** while FDR across all screens stays at **4.375%**. Open the explorer, move from band 4 to band 5, and compare how many lists contain a true discovery. [Open the explorer](docs/index.html) · [Exact results](validation/key-results.json)

![The pFDR curve jumps between bands 4 and 5 while FDR stays flat. Expected review lists fall from 162.0 to 55.6 per 1,000 screens.](validation/first-view.svg)

## Quick start

Open [the explorer](docs/index.html) in a browser from a local checkout. The static page runs offline and `docs/` can serve as a GitHub Pages source. On macOS, use the first command below. The second command regenerates the result files and runs the tests.

```sh
open docs/index.html
make all
```

The reference runtimes are pinned in [.tool-versions](.tool-versions). The project uses browser APIs and the standard libraries of Node.js and Python. [Validation guide](validation/README.md)

## What goes to review

The example models 24 independent tests with three alternatives. Moving the signals from band 4 to band 5 changes the expected workload and its composition. The counts below are expectations per 1,000 screens. [Exact results](validation/key-results.json)

| Signal band | Lists to review | Lists with a true discovery | Entirely false lists | Entirely false among reviewed |
| --- | ---: | ---: | ---: | ---: |
| 4 | 162.0 | 162.0 | 0.0 | 0.00% |
| 5 | 55.6 | 20.1 | 35.5 | 63.77% |

In band 4, a null hit can unlock the signals, and every returned list includes them. In band 5, a small null $p$-value can open a list on its own, while the signals need at least two nulls to enter. The **63.77%** event probability answers how many reviewed lists are entirely false. The **78.69%** conditional mean also counts false discoveries on lists that include a true signal. [Exact results](validation/key-results.json)

## What happens when signals spread

- **Split bands.** Give each signal an independent chance $\pi$ of landing in the earlier of two adjacent threshold bands. The complete rejection-count law mixes the two endpoint laws with weights $\pi^s$ and $1-\pi^s$. With equal chances for the two bands, comparing split bands 4–5 with 5–6 changes pFDR from **63.50% to 94.73%**. The jump is **31.22 percentage points**, versus **51.68** for moving the whole cluster from band 4 to band 5. [Exact results](validation/key-results.json)
- **Fixed effects.** In a synthetic A/B screen, keep the three one-sided Gaussian effects at **1, 2, and 3** standard errors as the target changes. Raising $q$ from **1% to 5%** raises the chance of a list from **43.80% to 67.83%**, the chance of a list containing a true discovery from **43.39% to 66.78%**, and pFDR from **2.00% to 6.45%**. [Exact results](validation/key-results.json)

## Method

Let $m_0$ be the number of true nulls, $s=m-m_0$, and $t_j=qj/m$. BH rejects at the **largest** rank $R$ whose cumulative count below $t_j$ is at least $j$. Let $V$ count the false rejections. Under independent uniform true-null $p$-values,

$$
\mathrm{FDR}=E\!\left[\frac{V}{R\vee1}\right]
=q\,\frac{m_0}{m}
=\Pr(R>0)\,E[V/R\mid R>0].
$$

The explorer starts at the largest threshold and thins the active group counts downwards using binomial transitions. The first crossing encountered in this descending traversal gives BH's largest eligible rank. The ascending first-crossing probability separately checks whether a list can open at all. Summing the joint $(R,V)$ masses gives $\Pr(R>V)$, $\Pr(R=V>0)$, and conditional averages. [Technical note](paper/method.md)

For signals together in band $b$, the small-$q$ pFDR limits for $b\le s$, $b=s+1$, and $b\ge s+2$ are $0$, $1/(s+1)$, and $1$. The first case always opens a list. In the other two cases, two or more low nulls have probability $O(q^2)$. With one low null, the threshold that opens a list is $t_{s+1}$ for the middle case and $t_1$ for the last. Using the FDR identity gives the limits. If the signals instead split between $s+1$ and $s+2$, the limit is $1/(1+s\pi^s)$. The bands scale with $q$ throughout this argument. [Proof and finite-sample mixture identity](paper/method.md)

## Verification

An independent terminal-rank factorization checks the browser engine's joint probabilities against exact rational band calculations and high-precision fixed-effect calculations. The validation also checks the independent BH equality, the closed form at $b=s+1$, all-null and no-report cases, and a fixture with different first and last eligible ranks. Seeded simulations use sorted raw $p$-values and report Monte Carlo standard errors for the quantities they can resolve. The band-12 probability of selecting any signal is about **$8.64\times10^{-10}$**. The exact reference checks this tail directly. [Validation guide and outputs](validation/README.md)

## Scope and related software

The models fix the true-null count and assume independent, calibrated null $p$-values. The band model deliberately places alternative $p$-values relative to BH thresholds. Changing $q$ there also moves the alternative distributions. The Gaussian screen keeps effects fixed for comparison. Its inputs are simulated and its proportions describe repeated screens under the specified model. Real experiment metrics can be correlated, and truth labels and effects are generally unknown. [Model and data assumptions](paper/method.md)

The conditioning identity for pFDR and finite-sample joint-distribution formulas are established results. OrdStat provides algorithms for calculating exact order-statistic distributions, including an FDP example for BH. The qvalue package estimates error-rate quantities from observed test results. This explorer uses known model inputs to make the effect of adjacent bands and the composition of the review queue directly inspectable. [pFDR](https://genomics.princeton.edu/storeylab/papers/directfdr.pdf) · [Exact BH joint law](https://pmc.ncbi.nlm.nih.gov/articles/PMC3020656/) · [OrdStat example](https://github.com/jvschroeder/OrdStatExamples/blob/master/example_fdp.R) · [qvalue](https://github.com/StoreyLab/qvalue)

## License

[MIT](LICENSE) · [Citation](CITATION.cff)
