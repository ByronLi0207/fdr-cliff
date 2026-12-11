# fdr-cliff

Use this tool to plan experiments with several metrics or adjust p-values in a CSV.

The tool uses the Benjamini–Hochberg (BH) procedure to decide which results count as discoveries. A screen is one run of the tests. Its false share is the fraction of its discoveries that are false. The false discovery rate (FDR) averages that share across screens, counting an empty list as zero. When the BH assumptions hold, this average stays at or below the target. The planning command also shows the average false share among screens with discoveries.

[Open the discovery-list explorer](https://byronli0207.github.io/fdr-cliff/).

![Average false share of non-empty discovery lists by signal band. It steps from 27.0% in band 4 to 78.7% in band 5, while the FDR stays at 4.375%.](docs/figures/first-view.png)

The jump shown here assumes all three signal p-values move together from one interval between BH cutoffs to the next.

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

## More commands

Run `npx` from an empty folder. Run `bin/` commands from the [cloned repository root](docs/usage.md#open-the-interactive-example).
Use a new path for each output.

| Task | Command | Guide |
| --- | --- | --- |
| Adjust p-values | `bin/fdr-cliff.js --apply examples/experiment-results.csv --out adjusted.csv` | [CSV adjustment](docs/usage.md#apply-bh-to-a-csv) |
| Show discovery counts | `npx github:ByronLi0207/fdr-cliff --tests 3 --effects 0 --table` | [Count probabilities](docs/usage.md#show-probabilities-by-discovery-count) |
| Write a report | `bin/fdr-cliff.js --apply examples/monthly-experiments.csv --format markdown --out month.md` | [Experiment reports](docs/usage.md#write-an-experiment-report), [planned metrics and guardrails](docs/usage.md#review-planned-metrics-and-guardrails) |
| Adjust real data | Download the ASOS file and compute p-values in R, then run `bin/fdr-cliff.js --apply` (steps in the case page) | [Case study with real online experiments](docs/case-asos.md#run-from-a-clone) |

The [usage guide](docs/usage.md) gives full commands and their output, including how to [compare guardrails with planned limits](docs/usage.md#compare-guardrail-intervals-with-planned-limits), [build a weekly review](docs/usage.md#build-a-weekly-review) and [share the guardrails that need review](docs/usage.md#share-the-guardrails-that-need-review).

The guide also shows how to [open the interactive example](docs/usage.md#open-the-interactive-example), [use the tool from JavaScript](docs/usage.md#use-the-tool-from-javascript) and [why the name includes “cliff”](docs/usage.md#why-cliff).

See the [design inputs and limits](docs/usage.md#change-the-target-or-effects) and the [CSV input format](docs/usage.md#apply-bh-to-a-csv).

## Tests

Run `make test` from the repository root with Node.js, Python 3, and Make.
See the [test setup](docs/usage.md#run-the-tests), the [validation report](validation/results.md) and the [reproduction instructions](validation/README.md).

The examples use a [sample CSV](examples/experiment-results.csv) and [synthetic experiment data](examples/experiment-families.csv).

MIT license.

Developed with AI coding assistants under the author's direction.
