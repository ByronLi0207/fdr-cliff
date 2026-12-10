# fdr-cliff

Computes the exact distribution of the number of discoveries, and of false discoveries, when the Benjamini-Hochberg (BH) procedure is applied to independent tests. You give the number of tests and the size of the real effects. It returns the chance of any discovery, the expected numbers of true and false discoveries, and how often a list of discoveries is entirely false. Nothing is simulated.

BH controls the false discovery rate averaged over all screens, including the screens that find nothing. The lists someone actually reads are the non-empty ones, and their false share can be much higher than the target. This tool shows that number for a given design.

## Command line

Needs Node.js 20 or newer. There are no dependencies.

```sh
npx github:ByronLi0207/fdr-cliff --tests 24 --effects 1,2,3
```

```text
24 tests, BH at q = 0.05, 3 with a true effect (z = 1, 2, 3)

At least one discovery                           67.83%
At least one true discovery                      66.78%
Discoveries made, all of them false               1.06%
Expected true discoveries                         0.888
Expected false discoveries                        0.095
FDR (a screen with no discoveries counts as 0)    4.38%
Average false share when there are discoveries    6.45%
```

The tests are one-sided z-tests. Each number in `--effects` is the true effect of one test in standard errors; the remaining tests are true nulls.

| Option | Meaning | Default |
| --- | --- | --- |
| `--tests` | total number of tests, up to 256 | required |
| `--effects` | effect sizes of the non-null tests, comma separated | required |
| `--q` | BH target level | 0.05 |
| `--table` | also print the probability of each number of discoveries | |

### Apply BH to a CSV

With [examples/experiment-results.csv](examples/experiment-results.csv) saved as `results.csv`:

```sh
npx github:ByronLi0207/fdr-cliff --apply results.csv --out adjusted.csv
cat adjusted.csv
```

```text
BH at q = 0.05: rejected 3 of 6 tests.
id,metric,sessions,p_value,p_adjusted,rejected
E101,Search click-through,"12,480",0.02,0.04,true
E102,Checkout completion,"10,284",0.4,0.48,false
E103,Signup completion,"14,960",2e-3,0.012,true
E104,Help link usage,"11,720",0.54,0.54,false
E105,Item added to cart,"16,510",0.008,0.024,true
E106,Settings completion,"9,840",0.12,0.18,false
```

All data rows belong to one testing family. The output keeps the input columns and row order and adds `p_adjusted` and `rejected`. Decisions compare the unrounded adjustment with the target.

Use `--q` to change the target from 0.05 and `--p-column` to select a header other than `p_value`. Headers are matched without regard to case. UTF-8 CSV may have a BOM, CRLF line endings, blank lines, and quoted values such as `"12,480"` in other columns. P-values use decimal or scientific notation.

## In the browser

[docs/index.html](docs/index.html) is a page where the design can be changed with sliders. It runs from a local copy without a server.

## From JavaScript

```js
const { bhLaw, gaussianCdf, bhOutcome } = require("./docs/core.js");

const m = 24, q = 0.05;
const law = bhLaw({ m, q, alternatives: [{ count: 3, cdf: gaussianCdf(m, q, 2) }] });
console.log(law.summary.reportProbability.toFixed(4)); // 0.5148

// Apply BH to observed p-values
console.log(bhOutcome([0.8, 0.029, 0.005, 0.9, 0.021], 0.05).rejectedIndices); // [1, 2, 4]
```

`law.joint` lists the probability of every (discoveries, false discoveries) pair. Custom p-value distributions and the numerical details are described in [docs/api.md](docs/api.md).

## Why "cliff"

The k-th BH cutoff is qk/m. Suppose three real signals have p-values that all fall between the same two neighbouring cutoffs, and call that position the band. With 24 tests at q = 0.05, moving the signals from band 4 to band 5 raises the average false share of the non-empty lists from 27.0% to 78.7%. The FDR is 4.375% in both cases.

![Average false share of non-empty discovery lists by signal band. It steps from 27.0% in band 4 to 78.7% in band 5, while the FDR stays at 4.375%.](docs/figures/first-view.png)

In band 4, one small null p-value is enough to pull all three signals into the list. In band 5 it takes two, so most lists that appear are opened by a null on its own. More cases are in [paper/summary.md](paper/summary.md), and the derivation is in [paper/method.md](paper/method.md).

## Limits

- Independent p-values, with uniform nulls.
- At most 256 tests, and at most 262,144 count states. The number of states is the product of (group size + 1) over groups of tests with the same effect, so designs with a few distinct effect sizes are fine and designs with many are not.
- The command line covers one-sided z-tests. Other alternatives need the JavaScript API.

## Tests

```sh
make test
```

This runs the Node tests and the Python reference checks, which recompute the probabilities in rational arithmetic. [validation/README.md](validation/README.md) also describes a comparison with the R package OrdStat and a simulation.

MIT license.

Developed with AI coding assistants under the author's direction.
