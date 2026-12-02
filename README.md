# The False-Discovery Cliff: Error rates for Benjamini–Hochberg screening

![In the 24-test example, average false share among nonempty lists rises from 27.0% to 78.7% between bands 4 and 5 while FDR stays at 4.375%.](docs/figures/first-view.png)

<sub>Exact probabilities for 24 independent tests with three true signals, using a 5% BH target.</sub>

This project computes the finite-sample distribution of total and false discoveries for Benjamini–Hochberg screens. Moving the three signals across one cutoff raises the average false share of a reviewed list from **27.01% to 78.69%** while FDR across all screens stays at **4.375%**. In the explorer, moving from band 4 to band 5 also shows how many lists contain a true discovery. [Interactive article](docs/index.html) · [Exact results](validation/key-results.json)

## Installation

The static article opens from a local checkout and runs offline. For reproduction, install the Node.js, Python and `uv` versions in [.tool-versions](.tool-versions). Make checks the executable versions and uses the standard libraries of Node.js and Python for the tests and tables. The figure build resolves pinned Matplotlib dependencies with `uv`. [Validation guide](validation/README.md)

## Usage

From the project directory, open the local article and run the reproduction command. On macOS, use the following commands.

```sh
open docs/index.html
make all
```

Use `make figures` to regenerate the [README figure](docs/figures/first-view.png), the [cover](docs/figures/cover.png) and the [technical figure](paper/figures/split-sensitivity.png) from the checked results.
If you keep several runtime versions, pass the pinned executable paths as `NODE=...`, `PYTHON=...`, or `UV=...` to Make.

## Review workload

The example models 24 independent tests with three alternatives. Moving the signals from band 4 to band 5 changes the expected workload and its composition. The counts below are expectations per 1,000 screens. [Exact results](validation/key-results.json)

| Signal band | Lists to review | Lists with a true discovery | Entirely false lists | Entirely false among reviewed |
| --- | ---: | ---: | ---: | ---: |
| 4 | 162.0 | 162.0 | 0.0 | 0.00% |
| 5 | 55.6 | 20.1 | 35.5 | 63.77% |

In band 4, a null hit can unlock the signals, and every returned list includes them. In band 5, a small null $p$-value can open a list on its own, while the signals need at least two nulls to enter. The **63.77%** event probability answers how many reviewed lists are entirely false. The **78.69%** conditional mean also counts false discoveries on lists that include a true signal. [Exact results](validation/key-results.json)

## Adjacent bands and fixed effects

- **Split bands.** Give each signal an independent chance $\pi$ of landing in the earlier of two adjacent threshold bands. The complete rejection-count law mixes the two endpoint laws with weights $\pi^s$ and $1-\pi^s$. With equal chances for the two bands, comparing split bands 4–5 with 5–6 changes pFDR from **63.50% to 94.73%**. The jump is **31.22 percentage points**, versus **51.68** for moving the whole cluster from band 4 to band 5. [Exact results](validation/key-results.json)
- **Fixed effects.** In a synthetic A/B screen, keep the three one-sided Gaussian effects at **1, 2, and 3** standard errors as the target changes. Raising $q$ from **1% to 5%** raises the chance of a list from **43.80% to 67.83%**, the chance of a list containing a true discovery from **43.39% to 66.78%**, and pFDR from **2.00% to 6.45%**. [Exact results](validation/key-results.json)

### Gaussian effects at a fixed target

At a 5% target, changing independent Gaussian effects from $(2,2,2)$ to $(1,2,3)$ keeps their mean fixed. The exact list probability rises from **51.48% to 67.83%**, while pFDR falls from **8.50% to 6.45%**. This compares two continuous effect profiles at the same FDR and target. [Fixed-target results](validation/results.md#gaussian-effect-sensitivity-at-a-fixed-target)

### Shared noise and review capacity

In a synthetic shared-factor model with correlation 0.50 within each screen, Gaussian integration gives **394.7** expected lists per 1,000 screens at a 1% BH target and **595.9** at 5%. At the 5% target, capacity for 600 lists is exceeded in **38.33%** of batches. A capacity of **621** is the smallest that limits overload to at most 5% of batches, assuming a fresh factor for each screen. The paired simulation measures the workload increase on the same screens at both targets. [Integration, paired Monte Carlo errors, and capacity](validation/results.md#shared-factor-dependence-and-review-capacity)

## Exact Benjamini–Hochberg distribution

Let $m_0$ be the number of true nulls, $s=m-m_0$, and $t_j=qj/m$. BH rejects at the **largest** rank $R$ whose cumulative count at or below $t_j$ is at least $j$. Let $V$ count the false rejections. For the equality $\mathrm{FDR}=q\,m_0/m$, each true-null $p$-value is uniform and independent of the whole remaining vector, including the alternative $p$-values. [Independent-null equality, Theorem 5.1](https://doi.org/10.1214/aos/1013699998)

$$
\mathrm{FDR}=E\!\left[\frac{V}{R\vee1}\right]
=q\,\frac{m_0}{m}
=\Pr(R>0)\,E[V/R\mid R>0].
$$

The explorer starts at the largest threshold and thins the active group counts downwards using binomial transitions. The first crossing encountered in this descending traversal gives BH's largest eligible rank. The ascending first-crossing probability separately checks whether a list can open at all. Summing the joint $(R,V)$ masses gives $\Pr(R>V)$, $\Pr(R=V>0)$, and conditional averages. [Technical note](paper/method.md)

For signals together in band $b$, the small-$q$ pFDR limits for $b\le s$, $b=s+1$, and $b\ge s+2$ are $0$, $1/(s+1)$, and $1$. The first case always opens a list. In the other two cases, two or more low nulls have probability $O(q^2)$. With one low null, the threshold that opens a list is $t_{s+1}$ for the middle case and $t_1$ for the last. Using the FDR identity gives the limits. If the signals instead split between $s+1$ and $s+2$, the limit is $1/(1+s\pi^s)$. The bands scale with $q$ throughout this argument. [Proof and finite-sample mixture identity](paper/method.md)

## Validation against exact probabilities

An independent terminal-rank factorization checks the browser engine's joint probabilities using rational arithmetic. A second rational calculation fills reverse intervals with nonnegative contributions and checks the terminal-rank factorization on selected cases. For the fixed-effect check, the Gaussian CDF grid is evaluated separately in double precision. The validation also checks the independent BH equality, the closed form at $b=s+1$, all-null and no-report cases, and a fixture with different first and last eligible ranks. Seeded simulations use sorted raw $p$-values and report Monte Carlo standard errors when they are positive. The band-12 probability of selecting any signal is about **$8.64\times10^{-10}$**. The exact reference checks this tail directly. [Validation guide and outputs](validation/README.md)

## Limitations

The exact explorer fixes the true-null count and assumes independent $p$-values with calibrated uniform nulls. The band model positions alternative $p$-values relative to BH thresholds, so changing $q$ also moves the alternative distributions. The Gaussian benchmark varies either the effects or the target at a time. The shared-noise study uses synthetic effects and assumes independence across screens for the capacity calculation. Applying its capacity probabilities to a real review queue would require estimates of the effects and dependence both within and across screens. [Model and data assumptions](paper/method.md)

## Related software

The conditioning identity for pFDR and finite-sample joint-distribution formulas are established results. OrdStat provides algorithms for calculating exact order-statistic distributions, including an FDP example for BH. The qvalue package estimates error-rate quantities from observed test results. This explorer uses known model inputs to make the effect of adjacent bands and the composition of the review queue directly inspectable. [pFDR](https://genomics.princeton.edu/storeylab/papers/directfdr.pdf) · [Exact BH joint law](https://pmc.ncbi.nlm.nih.gov/articles/PMC3020656/) · [OrdStat example](https://github.com/jvschroeder/OrdStatExamples/blob/master/example_fdp.R) · [qvalue](https://github.com/StoreyLab/qvalue)

## License and citation

[MIT](LICENSE) · [Citation](CITATION.cff)
