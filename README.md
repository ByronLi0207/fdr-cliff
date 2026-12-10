# fdr-cliff

Use this tool to plan experiments with several metrics or adjust p-values in a CSV.
For planning, give the number of independent tests and the sizes of the real
effects. The tool shows how often Benjamini-Hochberg (BH) will find something
and how many of those discoveries could be false.

![Average false share of non-empty discovery lists by signal band. It steps from 27.0% in band 4 to 78.7% in band 5, while the FDR stays at 4.375%.](docs/figures/first-view.png)

The plot puts signal p-values in fixed intervals. The command below uses Gaussian effects.

## Command line

Needs Node.js 20 or newer. There are no npm dependencies.
The GitHub command also needs `npx` (from npm) and Git on your `PATH`.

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

If you only review screens with discoveries, 6.45% is the average false share
of those lists over repeated screens.

## More commands

For `npx`, start in an empty folder and follow the linked guide to get any input CSV.
Run the `node` commands from the [cloned repository root](docs/usage.md#open-the-interactive-example). Use a new path for each output.

| Task | Command | Guide |
| --- | --- | --- |
| Try a negative effect with a point null at zero | `npx github:ByronLi0207/fdr-cliff --tests 24 --effects=-1,2 --q 0.1` | [Change the target or effects](docs/usage.md#change-the-target-or-effects) |
| See the chances of different discovery counts with no real effects | `npx github:ByronLi0207/fdr-cliff --tests 3 --effects 0 --table` | [Show probabilities by discovery count](docs/usage.md#show-probabilities-by-discovery-count) |
| Adjust the p-values in a CSV | `npx github:ByronLi0207/fdr-cliff --apply results.csv --out adjusted.csv` | [Apply BH to a CSV](docs/usage.md#apply-bh-to-a-csv) |
| Use a different p-value header and target | `npx github:ByronLi0207/fdr-cliff --apply custom.csv --out adjusted-custom.csv --p-column p --q 0.02` | [Choose a p-value column](docs/usage.md#choose-a-p-value-column) |
| Adjust each predefined family on its own | `node bin/fdr-cliff.js --apply examples/experiment-families.csv --out adjusted-families.csv --group-column family` | [Apply BH within predefined families](docs/usage.md#apply-bh-within-predefined-families) |
| Write an experiment report with worsening guardrails first | `node bin/fdr-cliff.js --apply examples/monthly-experiments.csv --format markdown --out monthly.md` | [Write an experiment report](docs/usage.md#write-an-experiment-report) |
| Review all planned experiment metrics and guardrails | `node bin/fdr-cliff.js --apply examples/checkout-review.csv --p-column p_two_sided --group-column experiment_key --report-columns examples/checkout-review-columns.json --format markdown --include-planned --out checkout-review.md` | [Review planned metrics and guardrails](docs/usage.md#review-planned-metrics-and-guardrails) |

[Open the interactive example](docs/usage.md#open-the-interactive-example) ·
[Use the tool from JavaScript](docs/usage.md#use-the-tool-from-javascript) ·
[Why the name includes “cliff”](docs/usage.md#why-cliff)

[Case study with real online experiments](docs/case-asos.md)

## Input format

- Use `--tests` for the total and `--effects` for a comma-separated list in
  standard errors. Use `--effects 2` for an effect of two standard errors.
- True and false counts use a point null at zero. Use `--effects 0` for all
  nulls. For an upper-tail test of H0 (effect ≤ 0), rejections at negative
  effects are false. With that null and negative effects, use only the total
  discovery results.
- Use UTF-8 CSV with a `p_value` header by default and p-values in [0, 1].
- Set `--out` to a new path. Grouped input needs a separate family column
  with a label on every row.

## Limits

- The exact distribution assumes independent p-values with uniform nulls.
- Design calculations allow up to 256 tests and 262,144 combinations of counts.
  [Check the count limit](docs/usage.md#change-the-target-or-effects)
- For the exact distribution, the command line covers upper-tail z-tests. Use the JavaScript API for other alternatives.
- CSV adjustment can handle families larger than 256 tests.
- Define families before seeing the results. The BH target applies within each
  family under the usual BH assumptions.

## Tests

Run `make test` from the repository root with Node.js, Python 3, and Make.
[Test setup](docs/usage.md#run-the-tests) · [Report](validation/results.md) ·
[Reproduction instructions](validation/README.md)

[Sample CSV](examples/experiment-results.csv) ·
[Synthetic experiment data](examples/experiment-families.csv)

MIT license.

Developed with AI coding assistants under the author's direction.
