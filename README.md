# fdr-cliff

If you plan experiments with several metrics, use this tool to see how often Benjamini-Hochberg (BH) will find something and how many of those discoveries could be false. You give the number of independent tests and the sizes of the real effects. The tool computes the probabilities directly. It can also apply BH to a CSV of observed p-values.

BH controls the false discovery rate averaged over all screens, including the screens that find nothing. The lists someone actually reads are the non-empty ones, and their false share can be much higher than the target. This tool shows that number for a given design.

## Command line

Needs Node.js 20 or newer. There are no dependencies.

```sh
npx github:ByronLi0207/fdr-cliff --tests 24 --effects 1,2,3
```

```text
At least one discovery in 67.83% of screens.
24 tests, 3 with a true effect (z = 1, 2, 3). BH target q = 0.05.

Across all screens
  At least one true discovery                            66.78%
  At least one discovery, all of them false               1.06%
  Expected true discoveries                               0.888
  Expected false discoveries                              0.095
  Average false share (FDR, empty lists count as zero)    4.38%

Among screens with discoveries
  All discoveries false                                   1.56%
  Average false share                                     6.45%

Use --table for probabilities by discovery count.
```

The tests are one-sided z-tests. Divide each assumed true effect by its standard error. For an effect of 0.04 and a standard error of 0.02, use `--effects 2` (0.04 / 0.02). Any unlisted tests are true nulls.

| Option | Meaning | Default |
| --- | --- | --- |
| `--tests` | total number of tests, up to 256 | required |
| `--effects` | comma-separated effects in standard errors, or `0` for all nulls | required |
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
BH at q = 0.05 rejected 3 of 6 tests.
Open "adjusted.csv" for adjusted p-values and decisions.
id,metric,sessions,p_value,p_adjusted,rejected
E101,Search click-through,"12,480",0.02,0.04,true
E102,Checkout completion,"10,284",0.4,0.48,false
E103,Signup completion,"14,960",2e-3,0.012,true
E104,Help link usage,"11,720",0.54,0.54,false
E105,Item added to cart,"16,510",0.008,0.024,true
E106,Settings completion,"9,840",0.12,0.18,false
```

By default, the CSV is one testing family. The output keeps the input columns and row order and adds `p_adjusted` and `rejected`. Use a new path for `--out` on each run.

Use `rejected` near the cutoff. The tool reads p-values and `q` as JavaScript numbers, then uses the shortest decimals that reproduce those numbers. It makes decisions before rounding `p_adjusted` for output. At `--q 0.05`, the first of seven p-values can produce `0.0071428571428571435,0.05,false` when the other six p-values are 1.

Use `--q` to set a target in [0, 1] and `--p-column` to select a header other than `p_value`. Header matching ignores case and surrounding spaces. UTF-8 CSV may have a BOM, CRLF line endings, and blank lines. Quote values with commas, such as `"12,480"` in a session-count column. Every data row needs a p-value in [0, 1] in decimal or scientific notation.

### Apply BH within predefined families

Run this from the cloned repository root. The example uses synthetic experiment data.

```sh
npx github:ByronLi0207/fdr-cliff --apply examples/experiment-families.csv --out adjusted-families.csv --group-column family
```

```text
BH at q = 0.05 rejected 2 of 4 tests across 2 families.
  "search": rejected 2 of 2 tests.
  "checkout": rejected 0 of 2 tests.
Open "adjusted-families.csv" for adjusted p-values and decisions.
```

Define families before seeing the results. Choosing families afterward can invalidate FDR control. The target `q` applies within each family under the usual BH assumptions.

Every row needs a family label. Labels are case-sensitive, with surrounding spaces ignored for grouping. `--details` also prints the adjusted CSV after the summary.

## In the browser

Get a local copy for the interactive example, JavaScript examples, and tests.

```sh
git clone https://github.com/ByronLi0207/fdr-cliff.git
cd fdr-cliff
```

Open the interactive example in a browser. It uses 24 tests, and the Gaussian view uses fixed effects of 1, 2, and 3. The sliders work without a server. [docs/index.html](docs/index.html)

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
- Design calculations allow up to 256 tests. Many distinct effects can hit the calculation limit sooner. The limit is 262,144 combinations of counts. Multiply (group size + 1) across the distinct effects and the null group to check a design.
- For the exact distribution, the command line covers one-sided z-tests. Use the JavaScript API for other alternatives.
- CSV adjustment can handle families larger than 256 tests.

## Tests

Run from the repository root with Node.js, Python 3, and Make.

```sh
make test
```

This runs the Node tests and the Python reference checks, which recompute the probabilities in rational arithmetic. The report includes independent comparisons and simulations. The reproduction instructions also cover an optional OrdStat comparison. [Report](validation/results.md) · [Reproduction instructions](validation/README.md)

MIT license.

Developed with AI coding assistants under the author's direction.
