# Summary of results

The numbers below come from [validation/key-results.json](../validation/key-results.json) and [validation/results.md](../validation/results.md).

## Review workload

The example models 24 independent tests with three alternatives. Moving the signals from band 4 to band 5 changes the expected workload and its composition. The counts below are expectations per 1,000 screens. [Exact results](../validation/key-results.json)

| Signal band | Lists to review | Lists with a true discovery | Entirely false lists | Entirely false among reviewed |
| --- | ---: | ---: | ---: | ---: |
| 4 | 162.0 | 162.0 | 0.0 | 0.00% |
| 5 | 55.6 | 20.1 | 35.5 | 63.77% |

In band 4, a null hit can unlock the signals, and every returned list includes them. In band 5, a small null $p$-value can open a list on its own, while the signals need at least two nulls to enter. The 63.77% event probability answers how many reviewed lists are entirely false. The 78.69% conditional mean also counts false discoveries on lists that include a true signal. [Exact results](../validation/key-results.json)

The expected number of items per nonempty list falls from 4.14 to 2.49. Counting every flagged item across 1,000 screens gives 670.4 in band 4 and 138.6 in band 5. These are item counts. Actual review time also depends on how long each list and item takes to review. [Item workload](../validation/results.md#items-flagged-for-review)

## Adjacent bands and fixed effects

- Split bands. Give each signal an independent chance $\pi$ of landing in the earlier of two adjacent threshold bands. The complete rejection-count law mixes the two endpoint laws with weights $\pi^s$ and $1-\pi^s$. With equal chances for the two bands, comparing split bands 4–5 with 5–6 changes pFDR from 63.50% to 94.73%. The jump is 31.22 percentage points, versus 51.68 for moving the whole cluster from band 4 to band 5. [Exact results](../validation/key-results.json)
- Fixed effects. In a synthetic A/B screen, keep the three one-sided Gaussian effects at 1, 2, and 3 standard errors as the target changes. Raising $q$ from 1% to 5% raises the chance of a list from 43.80% to 67.83%, the chance of a list containing a true discovery from 43.39% to 66.78%, and pFDR from 2.00% to 6.45%. [Exact results](../validation/key-results.json)

### Gaussian effects at a fixed target

At a 5% target, changing independent Gaussian effects from $(2,2,2)$ to $(1,2,3)$ keeps their mean fixed. The exact list probability rises from 51.48% to 67.83%, while pFDR falls from 8.50% to 6.45%. This compares two continuous effect profiles at the same FDR and target. [Fixed-target results](../validation/results.md#gaussian-effect-sensitivity-at-a-fixed-target)

Center all three Gaussian alternatives at the midpoint of either band. The centers are 0.0921 score units apart. At signal SD 0.025, about 0.27 times this spacing, the pFDR difference is 52.79 percentage points. With unit sampling noise it is 0.37 points. The narrow signal model illustrates concentration near a cutoff. It is a sensitivity case in standard-error units. [Continuous band comparison](../validation/results.md#continuous-alternatives-centered-in-adjacent-bands)

### Shared noise and review capacity

At a 5% BH target and within-screen score correlation 0.50, the synthetic Gaussian model produces 595.9 expected lists per 1,000 screens. With capacity for 600 lists, changing cross-screen score correlation from zero to 0.05 raises overload risk from 38.33% to 49.12%. Capacity for at most 5% overload rises from 621 to 747 while the single-screen distribution stays fixed. If all screens share the same factor, the risk at 600 slots rises to 53.01%, and the 5% risk capacity rises to 996. [Batch-dependence results](../validation/results.md#dependence-across-screens-in-a-batch)

A second quadrature and direct binomial tail calculation verify the capacity brackets. At 746 slots, the overload probability is 5.0074% under cross-screen correlation 0.05. Simulating raw scores for 2,000 synthetic batches gives an overload rate of 49.20% at 600 slots, compared with 49.12% by integration. The simulation checks the scale of overload risk. The numerical comparison resolves the adjacent-slot decision. [Independent check and parameter sensitivity](../validation/results.md#independent-capacity-tail-check-and-parameter-sensitivity) · [Raw batch simulation](../validation/results.md#raw-batch-simulation)

If 10% of batches share a factor fully and the remaining batches use independent screens, the cross-screen correlation stays at 0.05 and the screen law is unchanged. At 600 slots, the mixture gives 39.80% overload. Pairwise score correlation alone leaves the workload tail undetermined. [Batch mixture](../validation/results.md#batch-dependence-with-the-same-pairwise-correlation)

## Exact Benjamini–Hochberg distribution

Let $m_0$ be the number of true nulls, $s=m-m_0$, and $t_j=qj/m$. BH rejects at the largest rank $R$ whose cumulative count at or below $t_j$ is at least $j$. Let $V$ count the false rejections. For the equality $\mathrm{FDR}=q\,m_0/m$, each true-null $p$-value is uniform and independent of the whole remaining vector, including the alternative $p$-values. [Independent-null equality, Theorem 5.1](https://doi.org/10.1214/aos/1013699998)

$$
\mathrm{FDR}=E\!\left[\frac{V}{R\vee1}\right]
=q\,\frac{m_0}{m}
=\Pr(R>0)\,E[V/R\mid R>0].
$$

The explorer starts at the largest threshold and thins the active group counts downwards using binomial transitions. The first crossing encountered in this descending traversal gives BH's largest eligible rank. The ascending first-crossing probability separately checks whether a list can open at all. Summing the joint $(R,V)$ masses gives $\Pr(R>V)$, $\Pr(R=V>0)$, and conditional averages. [Technical note](method.md)

For signals together in band $b$, the small-$q$ pFDR limits for $b\le s$, $b=s+1$, and $b\ge s+2$ are $0$, $1/(s+1)$, and $1$. The first case always opens a list. In the other two cases, two or more low nulls have probability $O(q^2)$. With one low null, the threshold that opens a list is $t_{s+1}$ for the middle case and $t_1$ for the last. Using the FDR identity gives the limits. If the signals instead split between $s+1$ and $s+2$, the limit is $1/(1+s\pi^s)$. The bands scale with $q$ throughout this argument. [Proof and finite-sample mixture identity](method.md)

## Validation against exact probabilities

An independent terminal-rank factorization checks the browser engine's joint probabilities using rational arithmetic. A second rational calculation fills reverse intervals with nonnegative contributions and checks the terminal-rank factorization on selected cases. For the fixed-effect check, the Gaussian CDF grid is evaluated separately in double precision. The validation also checks the independent BH equality, the closed form at $b=s+1$, all-null and no-report cases, and a fixture with different first and last eligible ranks. The band-12 probability of selecting any signal is about $8.64\times10^{-10}$. A separate conditional simulation targets this rare event by drawing screens with enough small null p-values to admit the late signals. [Validation guide and outputs](../validation/README.md)

## Limitations

The exact explorer fixes the true-null count and assumes independent $p$-values with calibrated uniform nulls. The band model positions alternative $p$-values relative to BH thresholds, so changing $q$ also moves the alternative distributions. The Gaussian benchmark varies either the effects or the target at a time. The batch comparisons use synthetic effects and distinguish list slots from item counts. Applying them to a real queue would require observed batch workload, review times, and dependence within and across screens. [Model and data assumptions](method.md)

## Related software

The conditioning identity for pFDR and finite-sample joint-distribution formulas are established results. OrdStat provides algorithms for calculating exact order-statistic distributions, including an FDP example for BH. The qvalue package estimates error-rate quantities from observed test results. This explorer uses known model inputs to make the effect of adjacent bands and the composition of the review queue directly inspectable. [pFDR](https://genomics.princeton.edu/storeylab/papers/directfdr.pdf) · [Exact BH joint law](https://pmc.ncbi.nlm.nih.gov/articles/PMC3020656/) · [OrdStat example](https://github.com/jvschroeder/OrdStatExamples/blob/master/example_fdp.R) · [qvalue](https://github.com/StoreyLab/qvalue)
