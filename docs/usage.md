# Usage

## Change the target or effects

The tool computes the probabilities directly. Use the [main example](../README.md#command-line) to get started.

The tests are upper-tail z-tests. Divide each assumed true effect by its standard error. For an effect of 0.04 and a standard error of 0.02, use `--effects 2` (0.04 / 0.02). Any unlisted tests have zero effect.

| Option | Meaning | Default |
| --- | --- | --- |
| `--tests` | total number of tests, up to 256 | required |
| `--effects` | comma-separated effects in standard errors, or `0` for all nulls | required |
| `--q` | BH target level in (0, 1] | 0.05 |
| `--table` | print probabilities by discovery count to six decimal places, omitting values below 0.0000005 | |

The tool uses a point null at zero to label discoveries true or false. For an
upper-tail test of H0 (effect ≤ 0), rejections at negative effects are false.
With that null and negative effects, use the total discovery probability and
the discovery-count table.

- Design calculations allow up to 256 tests. Many distinct effects can hit the calculation limit sooner. The limit is 262,144 combinations of counts. Multiply (group size + 1) across the distinct effects and the null group to check a design.

This example uses one negative effect and sets the target to 0.1.
Use the equals sign when the first effect is negative.

```sh
npx github:ByronLi0207/fdr-cliff --tests 24 --effects=-1,2 --q 0.1
```

```text
At least one discovery in 33.69% of screens.
24 tests, 2 with a true effect (z = -1, 2). BH target q = 0.1.

True and false counts use a point null at zero.
For an upper-tail test of H0 (effect <= 0), rejections at negative effects are
false. With that null and negative effects, use only the total discovery results.

Across all screens
  At least one true discovery                            27.86%
  At least one discovery, all of them false               5.84%
  Expected true discoveries                               0.279
  Expected false discoveries                              0.147
  Average false share (FDR, empty lists count as zero)    9.17%

Among screens with discoveries
  All discoveries false                                  17.32%
  Average false share                                    27.21%

Use --table for probabilities by discovery count.
```

## Show probabilities by discovery count

Use `--table` to print the probability of each discovery count. With all effects
zero, every discovery is false.

```sh
npx github:ByronLi0207/fdr-cliff --tests 3 --effects 0 --table
```

```text
At least one discovery in 5.00% of screens.
3 tests, 0 with a true effect. BH target q = 0.05.

Across all screens
  At least one true discovery                             0.00%
  At least one discovery, all of them false               5.00%
  Expected true discoveries                               0.000
  Expected false discoveries                              0.053
  Average false share (FDR, empty lists count as zero)    5.00%

Among screens with discoveries
  All discoveries false                                 100.00%
  Average false share                                   100.00%

Discoveries  Probability
          0  0.950000
          1  0.046708
          2  0.003167
          3  0.000125
```

## Apply BH to a CSV

Download the sample CSV into an empty folder and adjust its p-values.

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

Use `--q` to set a target in [0, 1] and `--p-column` to select a header other than `p_value`. Header matching ignores case and surrounding spaces. UTF-8 CSV may have a BOM, CRLF line endings, and blank lines. Quote values with commas, such as `"12,480"` in a session-count column. Give p-values in [0, 1] in decimal or scientific notation.

Use `--keep-missing` if a predefined test has an empty p-value cell.
The row counts toward its family size. Its adjusted p-value and decision stay empty.
Missing p-values cause an error by default. See the [online experiment case](case-asos.md).


## Choose a p-value column

Use `p` as the p-value header and set the BH target to 0.02.

```sh
printf 'metric,p\nclicks,0.01\nsales,0.10\n' > custom.csv
npx github:ByronLi0207/fdr-cliff --apply custom.csv --out adjusted-custom.csv --p-column p --q 0.02
cat adjusted-custom.csv
```

```text
BH at q = 0.02 rejected 1 of 2 tests.
Open "adjusted-custom.csv" for adjusted p-values and decisions.
metric,p,p_adjusted,rejected
clicks,0.01,0.02,true
sales,0.10,0.1,false
```

## Apply BH within predefined families

Download the synthetic sample and adjust p-values within each family.

```sh
curl -fsSL -o experiment-families.csv https://raw.githubusercontent.com/ByronLi0207/fdr-cliff/main/examples/experiment-families.csv
npx github:ByronLi0207/fdr-cliff --apply experiment-families.csv --out adjusted-families.csv --group-column family
```

```text
BH at q = 0.05 rejected 2 of 4 tests across 2 families.
  "search": rejected 2 of 2 tests.
  "checkout": rejected 0 of 2 tests.
Open "adjusted-families.csv" for adjusted p-values and decisions.
```

Define families before seeing the results. Choosing families afterward can invalidate FDR control. The target `q` applies within each family under the usual BH assumptions.

Put the family labels in a separate column. Every row needs a label. Grouping
trims surrounding spaces and compares labels in Unicode NFC with case preserved.
The output CSV keeps the original cell text.

## Print the adjusted rows

Use `--details` to show the rows in the terminal and save them to a CSV.
It also works for a single family with no `--group-column`.
First run [Apply BH within predefined families](#apply-bh-within-predefined-families)
in the same folder.

```sh
npx github:ByronLi0207/fdr-cliff --apply experiment-families.csv --out detailed-families.csv --group-column family --details
```

```text
BH at q = 0.05 rejected 2 of 4 tests across 2 families.
  "search": rejected 2 of 2 tests.
  "checkout": rejected 0 of 2 tests.
Open "detailed-families.csv" for adjusted p-values and decisions.

family,id,metric,sessions,p_value,p_adjusted,rejected
search,E201,Search result click-through,"12,480",0.02,0.03,true
checkout,E202,Checkout completion,"10,284",0.12,0.2,false
search,E203,Search to product view,"12,480",0.03,0.03,true
checkout,E204,Payment authorization,"10,284",0.20,0.2,false
```

## Write an experiment report

Run from the cloned repository root. The [synthetic checkout example](../examples/monthly-experiments.csv) has 96 tests in 12 experiments. Rates are percentages. Changes and marginal confidence limits are in percentage points. The input p-values are two-sided.

```sh
node bin/fdr-cliff.js --apply examples/monthly-experiments.csv --format markdown --out monthly.md
```

```text
7 discoveries in 12 experiments. 3 worsening guardrails.
Open "monthly.md" for the Markdown report.
```

CO241 in `monthly.md` has 2 discoveries out of 8 tests.

| Metric | Role | Guardrail status | Control users | Variant users | Change (95% CI) | Unit | Adjusted p-value |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Payment error rate | guardrail | Worsened | 9,920 | 9,971 | +1.01 \[+0.40, +1.62\] | percentage points | 0.00506 |
| Checkout completion | primary |  | 9,920 | 9,971 | +2.32 \[+1.06, +3.58\] | percentage points | 0.00244 |

Each experiment shows its test and discovery counts. Its table puts significant worsening guardrails first and keeps input order within each part of the table. Each change is variant minus control. The report copies the source intervals. Set `--ci-level` if those intervals use a level other than 95%. The adjusted p-values in the report use three significant digits.

You can also report an existing adjusted CSV. Give the target and family column used for its adjustment. The report uses the stored `rejected` decisions.

```sh
node bin/fdr-cliff.js --report monthly-bh.csv --group-column experiment_id --q 0.05 --out monthly.md
```

Both report commands default to `--group-column experiment_id`. Set `metric_role` to `guardrail` for a guardrail. Set `bad_direction` to `higher` or `lower` for the direction that is worse. Give the unit on each discovery row, such as `pp` for percentage points. Quote grouped numbers such as `"9,920"` and use a decimal point. Headers ignore case and surrounding spaces, and blank lines are skipped.

Use `--report-columns columns.json` to map other headers. The default mapping is below. Keep only the entries you need to change. List extra ID or date headers under `keys` to copy their cell text into the table. Dates can use ISO or your export's date format.

```json
{
  "metric": "metric", "role": "metric_role", "direction": "bad_direction",
  "control": "control_users", "variant": "variant_users", "effect": "delta_pp",
  "unit": "unit", "low": "ci_low_pp", "high": "ci_high_pp", "keys": []
}
```

For the full spreadsheet, use the [adjusted CSV command](#apply-bh-within-predefined-families). It keeps the original cell text and order.

### Record a run

From a clean checkout, pass its full Git SHA to `--record-run`. The command prints one `Run record` line with the CSV path, group column, target, and supplied SHA. Keep that line with the input and result.

```sh
node bin/fdr-cliff.js --apply examples/experiment-families.csv --group-column family --q 0.05 --out adjusted.csv --record-run "$(git rev-parse HEAD)"
```

To rerun an archived adjustment, put its recorded SHA after `#` in the GitHub package name. This example pins a revision tested with the grouped CSV example.

```sh
npx 'github:ByronLi0207/fdr-cliff#3b1d2c4ee7e96a61ade734f353cdc00531375ebd' --apply examples/experiment-families.csv --group-column family --q 0.05 --out rerun.csv
```

## Open the interactive example

Get a local copy for the interactive example, JavaScript examples, and tests.

```sh
git clone https://github.com/ByronLi0207/fdr-cliff.git
cd fdr-cliff
```

On macOS, open the interactive example from the repository root.

```sh
open docs/index.html
```

You can also open the file in your browser. The sliders work without a server.
The example uses 24 tests. The Gaussian view uses fixed effects of 1, 2, and 3.

## Use the tool from JavaScript

Run this from the [cloned repository root](#open-the-interactive-example).

```sh
node - <<'JS'
const { bhLaw, gaussianCdf, bhOutcome } = require("./docs/core.js");

const m = 24, q = 0.05;
const law = bhLaw({ m, q, alternatives: [{ count: 3, cdf: gaussianCdf(m, q, 2) }] });
console.log(law.summary.reportProbability.toFixed(4));

// Apply BH to observed p-values
console.log(bhOutcome([0.8, 0.029, 0.005, 0.9, 0.021], 0.05).rejectedIndices);
JS
```

```text
0.5148
[ 1, 2, 4 ]
```

`law.joint` lists the occupied (discoveries, false discoveries) pairs and their masses. Custom p-value distributions and the numerical details are described in [docs/api.md](api.md).

## Why "cliff"

BH controls the false discovery rate averaged over all screens, including the screens that find nothing. The lists someone actually reads are the non-empty ones, and their false share can be much higher than the target. This tool shows that number for a given design.

The k-th BH cutoff is qk/m. Suppose three real signals have p-values that all fall between the same two neighbouring cutoffs, and call that position the band. With 24 tests at q = 0.05, moving the signals from band 4 to band 5 raises the average false share of the non-empty lists from 27.0% to 78.7%. The FDR is 4.375% in both cases.

![Average false share of non-empty discovery lists by signal band. It steps from 27.0% in band 4 to 78.7% in band 5, while the FDR stays at 4.375%.](figures/first-view.png)

In band 4, one small null p-value is enough to pull all three signals into the list. In band 5 it takes two, so most lists that appear are opened by a null on its own. More cases are in [paper/summary.md](../paper/summary.md), and the derivation is in [paper/method.md](../paper/method.md).

## Run the tests

Run from the [cloned repository root](#open-the-interactive-example) with
Node.js, Python 3, and Make.

```sh
make test
```

This runs the Node tests and the Python reference checks, which recompute the probabilities in rational arithmetic. The report includes independent comparisons and simulations. The reproduction instructions also cover an optional OrdStat comparison. [Report](../validation/results.md) · [Reproduction instructions](../validation/README.md)
