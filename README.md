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
| `--effects` | comma-separated effect sizes, or `0` for all nulls | required |
| `--q` | BH target level in (0, 1] | 0.05 |
| `--table` | print probabilities by discovery count to six decimal places, omitting values below 0.0000005 | |

Zero effects count as nulls. If the first effect is negative, use `--effects=-1,2`.

### Apply BH to a CSV

Download the sample CSV and adjust its p-values.

```sh
curl -fsSL -o results.csv https://raw.githubusercontent.com/ByronLi0207/fdr-cliff/main/examples/experiment-results.csv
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

All data rows belong to one testing family. The output keeps the input columns and row order and adds `p_adjusted` and `rejected`. Use a new path for `--out` on each run. CSV p-values and the target are read as JavaScript numbers. Decisions use their shortest round-trip decimals and compare before the adjusted values are rounded for output.

Use `--q` to set a target in [0, 1] and `--p-column` to select a header other than `p_value`. Header matching ignores case and surrounding spaces. UTF-8 CSV may have a BOM, CRLF line endings, and blank lines. Quote values with commas, such as `"12,480"` in a session-count column. Every data row needs a p-value in [0, 1] in decimal or scientific notation.

## In the browser

Get a local copy for the browser, JavaScript examples, and tests.

```sh
git clone https://github.com/ByronLi0207/fdr-cliff.git
cd fdr-cliff
```

Open [docs/index.html](docs/index.html) from the local copy in a browser. The sliders work without a server.

## From JavaScript

Paste this into Node.js from the repository root.

```js
const { bhLaw, gaussianCdf, bhOutcome } = require("./docs/core.js");

const m = 24, q = 0.05;
const law = bhLaw({ m, q, alternatives: [{ count: 3, cdf: gaussianCdf(m, q, 2) }] });
console.log(law.summary.reportProbability.toFixed(4)); // 0.5148

// Apply BH to observed p-values
console.log(bhOutcome([0.8, 0.029, 0.005, 0.9, 0.021], 0.05).rejectedIndices); // [1, 2, 4]
```

`law.joint` lists the occupied (discoveries, false discoveries) pairs and their masses. Custom p-value distributions and the numerical details are described in [docs/api.md](docs/api.md).

## Why "cliff"

The k-th BH cutoff is qk/m. Suppose three real signals have p-values that all fall between the same two neighbouring cutoffs, and call that position the band. With 24 tests at q = 0.05, moving the signals from band 4 to band 5 raises the average false share of the non-empty lists from 27.0% to 78.7%. The FDR is 4.375% in both cases.

![Average false share of non-empty discovery lists by signal band. It steps from 27.0% in band 4 to 78.7% in band 5, while the FDR stays at 4.375%.](docs/figures/first-view.png)

In band 4, one small null p-value is enough to pull all three signals into the list. In band 5 it takes two, so most lists that appear are opened by a null on its own. More cases are in [paper/summary.md](paper/summary.md), and the derivation is in [paper/method.md](paper/method.md).

## Limits

- The exact distribution assumes independent p-values with uniform nulls.
- The exact distribution allows up to 256 tests and 262,144 count states. Multiply (group size + 1) over the distinct effects and include the null group.
- For the exact distribution, the command line covers one-sided z-tests. Use the JavaScript API for other alternatives.
- CSV adjustment can handle families larger than 256 tests.

## Tests

Run from the repository root with Node.js, Python 3, and Make.

```sh
make test
```

This runs the Node tests and the Python reference checks, which recompute the probabilities in rational arithmetic. [validation/README.md](validation/README.md) also describes a comparison with the R package OrdStat and a simulation.

MIT license.

Developed with AI coding assistants under the author's direction.
