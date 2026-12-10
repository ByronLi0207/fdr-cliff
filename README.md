# fdr-cliff

If you plan experiments with several metrics, use this tool to see how often
Benjamini-Hochberg (BH) will find something and how many of those discoveries
could be false. You give the number of independent tests and the sizes of the
real effects.

![Average false share of non-empty discovery lists by signal band. It steps from 27.0% in band 4 to 78.7% in band 5, while the FDR stays at 4.375%.](docs/figures/first-view.png)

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

In this design, BH finds something in 67.83% of screens. The average false
share is 4.38% across all screens, counting empty lists as zero. It is 6.45%
among screens with discoveries.

## More commands

The tool can also apply BH to a CSV of observed p-values.
The [usage guide](docs/usage.md) has the setup and output for each example.

| Task | Command | Guide |
| --- | --- | --- |
| Try a negative effect at a different target | `npx github:ByronLi0207/fdr-cliff --tests 24 --effects=-1,2 --q 0.1` | [Change the target or effects](docs/usage.md#change-the-target-or-effects) |
| See the chances of different discovery counts with no real effects | `npx github:ByronLi0207/fdr-cliff --tests 3 --effects 0 --table` | [Show probabilities by discovery count](docs/usage.md#show-probabilities-by-discovery-count) |
| Download the sample CSV | `curl -fsSL -o results.csv https://raw.githubusercontent.com/ByronLi0207/fdr-cliff/main/examples/experiment-results.csv` | [Apply BH to a CSV](docs/usage.md#apply-bh-to-a-csv) |
| Adjust p-values in a CSV | `npx github:ByronLi0207/fdr-cliff --apply results.csv --out adjusted.csv` | [Apply BH to a CSV](docs/usage.md#apply-bh-to-a-csv) |
| Read the adjusted CSV in the terminal | `cat adjusted.csv` | [Apply BH to a CSV](docs/usage.md#apply-bh-to-a-csv) |
| Use a different p-value header and target | `npx github:ByronLi0207/fdr-cliff --apply custom.csv --out adjusted-custom.csv --p-column p --q 0.02` | [Choose a p-value column](docs/usage.md#choose-a-p-value-column) |
| Adjust each predefined family on its own | `npx github:ByronLi0207/fdr-cliff --apply examples/experiment-families.csv --out adjusted-families.csv --group-column family` | [Apply BH within predefined families](docs/usage.md#apply-bh-within-predefined-families) |
| Print the adjusted rows after the family summary | `npx github:ByronLi0207/fdr-cliff --apply examples/experiment-families.csv --out detailed-families.csv --group-column family --details` | [Print the adjusted rows](docs/usage.md#print-the-adjusted-rows) |
| Get a local copy for the browser example, JavaScript, and tests | `git clone https://github.com/ByronLi0207/fdr-cliff.git`<br>`cd fdr-cliff` | [Open the interactive example](docs/usage.md#open-the-interactive-example) |
| Calculate the probabilities from JavaScript | `node -` | [Use the tool from JavaScript](docs/usage.md#use-the-tool-from-javascript) |
| Run the tests | `make test` | [Run the tests](docs/usage.md#run-the-tests) |

[Why the name includes “cliff”](docs/usage.md#why-cliff)

## Input format

- Use `--tests` for the total and `--effects` for a comma-separated list in
  standard errors. Use `--effects 2` for an effect of two standard errors.
- Unlisted tests and zero effects are nulls. Use `--effects 0` for all nulls.
- Use UTF-8 CSV with a `p_value` header by default and p-values in [0, 1].
- Set `--out` to a new path. Grouped input needs a family label on every row.

## Limits

- The exact distribution assumes independent p-values with uniform nulls.
- Design calculations allow up to 256 tests and 262,144 combinations of counts.
  [Check the count limit](docs/usage.md#change-the-target-or-effects)
- For the exact distribution, the command line covers one-sided z-tests. Use the JavaScript API for other alternatives.
- CSV adjustment can handle families larger than 256 tests.
- Define families before seeing the results. The BH target applies within each
  family under the usual BH assumptions.

## Tests

Run `make test` from the repository root with Node.js, Python 3, and Make.
[Report](validation/results.md) · [Reproduction instructions](validation/README.md)

[Sample CSV](examples/experiment-results.csv) ·
[Synthetic experiment data](examples/experiment-families.csv)

MIT license.

Developed with AI coding assistants under the author's direction.
