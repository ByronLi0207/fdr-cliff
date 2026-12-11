# Usage

## Build a weekly review

From the repository root, turn a [platform CSV export](../examples/platform-export.csv) into a Markdown readout. This sample has `Experiment Name`, `Variant`, `Metric`, `Lift %`, and `P-Value` columns. BH runs separately for each experiment.

```sh
node bin/fdr-cliff.js --apply examples/platform-export.csv --group-column 'Experiment Name' --readout --out weekly.md
```

```text
3 discoveries in 2 experiments.
P-value column: "P-Value". Group column: "Experiment Name".
Open "weekly.md" for the Markdown report.
```

Use your own CSV path, its experiment header, and a new output path each week. If the CLI is installed, run `fdr-cliff` in place of `node bin/fdr-cliff.js`.

The readout flags discoveries where BH used a p-value bound. For Checkout completion, it shows the original lift `2,4%`, an adjusted p-value of `0.005`, and `P-value censored` as `true`.

For the [library pilot results](../examples/library-pilot.csv), use a [column mapping](../examples/library-pilot-columns.json) with `metric` set to `term` and `keys` listing the contrast ID and estimate. The readout uses the named metric header and prints the extra cells as text, preserving leading zeros.

```sh
node bin/fdr-cliff.js --apply examples/library-pilot.csv --group-column 'Pilot ID' --readout \
  --report-columns examples/library-pilot-columns.json --out library-week.md
```

```markdown
| Metric | Contrast ID | estimate | Adjusted p-value |
| --- | --- | --- | --- |
| Hold pickup completion | 0007 | 0.063 | 0.008 |
| Shelf location success | 0008 | 0.035 | 0.016 |
```

### Add a guardrail plan

When the export includes guardrail roles, directions, and confidence intervals, compare those intervals with a [plan CSV](../examples/weekly-guardrail-plan.csv). Give each experiment, variant, and guardrail metric one row with a nonnegative maximum worsening and the same unit as the export.

```csv
experiment_key,variant_key,metric_key,limit,unit
CHK-001,B,payment_fail,0.30,pp
CHK-001,B,payment_latency,18,ms
```

Run the guardrail review in one command with the [checkout export](../examples/weekly-checkout.csv) and its [column mapping](../examples/weekly-checkout-columns.json).

```sh
node bin/fdr-cliff.js --apply examples/weekly-checkout.csv --p-column p_two_sided \
  --group-column experiment_key --report-columns examples/weekly-checkout-columns.json \
  --guardrail-plan examples/weekly-guardrail-plan.csv --format markdown --out weekly-review.md
```

```text
25 of 72 guardrails need review (23 crossing, 2 beyond, 0 without a complete interval). 12 discoveries in 18 experiments. 3 guardrails with BH-significant worsening. 108 planned results shown.
P-value column: "p_two_sided". Group column: "experiment_key".
Open "weekly-review.md" for the Markdown report.
```

The first guardrail in the review has an interval of `[-0.026, +0.406] pp` and an upper limit of `+0.30 pp`. The report marks it **Crosses limit**.

## Reference

- <a name="apply-bh-to-a-csv"></a>[CSV adjustment](cli-reference.md#apply-bh-to-a-csv),
  <a name="choose-a-p-value-column"></a>[p-value columns](cli-reference.md#choose-a-p-value-column), and
  <a name="apply-bh-within-predefined-families"></a>[predefined families](cli-reference.md#apply-bh-within-predefined-families)
- <a name="write-an-experiment-report"></a>[Experiment reporting](cli-reference.md#write-an-experiment-report),
  <a name="review-planned-metrics-and-guardrails"></a>[planned metrics](cli-reference.md#review-planned-metrics-and-guardrails), and
  <a name="compare-guardrail-intervals-with-planned-limits"></a>[guardrail limits](cli-reference.md#compare-guardrail-intervals-with-planned-limits)
- [Weekly variant summaries](cli-reference.md#build-a-weekly-review),
  <a name="share-the-guardrails-that-need-review"></a>[guardrail issue lists](cli-reference.md#share-the-guardrails-that-need-review), and
  <a name="record-a-run"></a>[replay commands](cli-reference.md#record-a-run)
- <a name="change-the-target-or-effects"></a>[Design inputs](cli-reference.md#change-the-target-or-effects),
  <a name="show-probabilities-by-discovery-count"></a>[discovery counts](cli-reference.md#show-probabilities-by-discovery-count), and
  <a name="why-cliff"></a>[the cliff example](cli-reference.md#why-cliff)
- <a name="open-the-interactive-example"></a>[Interactive example](cli-reference.md#open-the-interactive-example),
  <a name="use-the-tool-from-javascript"></a>[JavaScript](cli-reference.md#use-the-tool-from-javascript), and
  <a name="run-the-tests"></a>[test setup](cli-reference.md#run-the-tests)
