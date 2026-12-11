# Command-line reference

For a weekly Markdown report from an experiment export, see the [quick start](usage.md#build-a-weekly-review).

## Change the target or effects

The tool computes discovery probabilities for Benjamini-Hochberg (BH). The exact distribution assumes independent p-values with uniform nulls. Use the [main example](../README.md#command-line) to get started.

The command line uses upper-tail z-tests for design calculations. Use the [JavaScript API](api.md) for other alternatives. Divide each assumed true effect by its standard error. For an effect of 0.04 and a standard error of 0.02, use `--effects 2` (0.04 / 0.02). Any unlisted tests have zero effect.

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

Run the first command below in an empty folder to download the sample as `results.csv`.

```sh
curl -fsSL -o results.csv https://raw.githubusercontent.com/ByronLi0207/fdr-cliff/main/examples/experiment-results.csv
npx github:ByronLi0207/fdr-cliff --apply results.csv --out adjusted.csv
cat adjusted.csv
```

```text
BH at q = 0.05 rejected 3 of 6 tests.
P-value column: "p_value".
Open "adjusted.csv" for adjusted p-values and decisions.
id,metric,sessions,p_value,p_adjusted,rejected
E101,Search click-through,"12,480",0.02,0.04,true
E102,Checkout completion,"10,284",0.4,0.48,false
E103,Signup completion,"14,960",2e-3,0.012,true
E104,Help link usage,"11,720",0.54,0.54,false
E105,Item added to cart,"16,510",0.008,0.024,true
E106,Settings completion,"9,840",0.12,0.18,false
```

By default, the CSV is one testing family. A CSV family can contain more than 256 tests. The output keeps the input columns and row order and adds `p_adjusted` and `rejected`. Use a new path for `--out` on each run.

Use the `rejected` column near the cutoff. The tool uses the source precision of the p-values and target to decide which tests to reject before rounding `p_adjusted` for the CSV. With seven tests at `--q 0.05`, a p-value of `0.0071428571428571435` shows `p_adjusted` of `0.05` and `rejected` of `false` when the other six p-values are `1`.

Use `--q` to set a target in [0, 1]. The tool uses `p_value` when present and otherwise accepts a single alias (`p.value`, `p-value`, or `p value`). If multiple aliases are present, use `--p-column` to choose the intended header. Header matching ignores case and surrounding spaces. UTF-8 CSV may have CRLF line endings and blank lines. The adjusted CSV keeps the input's UTF-8 BOM for Excel. Quote values with commas, such as `"12,480"` in a session-count column. Give p-values in [0, 1] in decimal or scientific notation.

The CLI detects comma and semicolon delimiters and accepts decimal commas in semicolon-delimited p-values. If both delimiters fit, quote headers containing the other delimiter or add `sep=,` or `sep=;` on the first line to specify the delimiter. For `<`, `<=`, or `≤`, it uses the stated bound for BH and adds `p_value_censored` when any row has a bound, preserving the original cell text in comma-delimited output.

Use `--tsv` to adjust a UTF-8 tab-delimited export with decimal points, such as the [wafer split results](../examples/wafer-splits.tsv). The adjusted file is comma-delimited and keeps source IDs such as `0007` unchanged.

```sh
node bin/fdr-cliff.js --apply examples/wafer-splits.tsv --tsv --p-column 'Prob>|t|' --group-column Module --out wafer-week.csv
```

```text
BH at q = 0.05 rejected 3 of 6 tests across 2 families.
P-value column: "Prob>|t|". Group column: "Module".
Open "wafer-week.csv" for adjusted p-values and decisions.
```

```sh
node bin/fdr-cliff.js --apply examples/platform-export.csv --group-column 'Experiment Name' --details --out platform-adjusted.csv
```

The output starts with these lines.

```text
BH at q = 0.05 rejected 3 of 8 tests across 2 families.
P-value column: "P-Value". Group column: "Experiment Name".
Open "platform-adjusted.csv" for adjusted p-values and decisions.

Experiment Name,Variant,Metric,Lift %,P-Value,p_adjusted,rejected,p_value_censored
Checkout,B,Checkout completion,"2,4%","<0,001",0.005,true,true
Checkout,B,Orders per visitor,"1,2%","0,018",0.045,true,false
```

Use `--keep-missing` if a predefined test has an empty p-value cell or the literal `NA` written by R's CSV export.
For example, keep all six planned tests in a [basin trend screen](../examples/basin-trends.csv) while adjusting within each catchment.

```sh
node bin/fdr-cliff.js --apply examples/basin-trends.csv --group-column Catchment --keep-missing --out basin-adjusted.csv
```

```text
BH at q = 0.05 rejected 1 of 6 tests across 2 families (2 without p-values).
P-value column: "p.value". Group column: "Catchment".
Open "basin-adjusted.csv" for adjusted p-values and decisions.
```
The row counts toward its family size. Its adjusted p-value and decision stay empty.
Missing p-values cause an error by default. See the [online experiment case](case-asos.md).


## Choose a p-value column

Run the first command below in an empty folder to create `custom.csv` with a `p` header.

```sh
printf 'metric,p\nclicks,0.01\nsales,0.10\n' > custom.csv
npx github:ByronLi0207/fdr-cliff --apply custom.csv --out adjusted-custom.csv --p-column p --q 0.02
cat adjusted-custom.csv
```

```text
BH at q = 0.02 rejected 1 of 2 tests.
P-value column: "p".
Open "adjusted-custom.csv" for adjusted p-values and decisions.
metric,p,p_adjusted,rejected
clicks,0.01,0.02,true
sales,0.10,0.1,false
```

## Apply BH within predefined families

Run this example from the clone. With your own files, replace `node bin/fdr-cliff.js` or `bin/fdr-cliff.js` with the GitHub `npx` command above in the examples below. Quote headers that contain spaces, as in `--group-column "Experiment ID"`.

```sh
node bin/fdr-cliff.js --apply examples/experiment-families.csv --out adjusted-families.csv --group-column family
```

```text
BH at q = 0.05 rejected 2 of 4 tests across 2 families.
P-value column: "p_value". Group column: "family".
Open "adjusted-families.csv" for adjusted p-values and decisions.
```

Define families before seeing the results. Choosing families afterward can invalidate FDR control. The target `q` applies within each family under the usual BH assumptions.

Put the family labels in a separate column. Every row needs a label. The tool
ignores spaces at the start and end of each label. Capitalization and accents
must match. The same accented letter matches whether the accent is stored with
the letter or separately. The output CSV keeps the original cell text.

Add `--details` to print the adjusted rows after the summary. This also works without `--group-column`.

## Write an experiment report

Run from the cloned repository root with the included [monthly experiments CSV](../examples/monthly-experiments.csv). It has 96 tests in 12 experiments. Rates are percentages. Changes and marginal confidence limits are in percentage points. The input p-values are two-sided.

```sh
bin/fdr-cliff.js --apply examples/monthly-experiments.csv --format markdown --out month.md
```

```text
7 discoveries in 12 experiments. 3 guardrails with BH-significant worsening.
P-value column: "p_value". Group column: "experiment_id".
Open "month.md" for the Markdown report.
```

CO241 in `month.md` has 2 discoveries out of 8 tests.

Change units are pp.

Control users per row: 9,920. Variant users per row: 9,971.

| Metric | Role | Guardrail status | Change (95% CI) | Adjusted p-value |
| --- | --- | --- | --- | --- |
| Payment error rate | guardrail | Worsened | +1.01 \[+0.40, +1.62\] | 0.00506 |
| Checkout completion | primary |  | +2.32 \[+1.06, +3.58\] | 0.00244 |

Each experiment shows its test and discovery counts. Its table puts significant worsening guardrails first and keeps input order within each part of the table. Each change is variant minus control. The report copies the source intervals. Set `--ci-level` if those intervals use a level other than 95%. The adjusted p-values in the report use three significant digits.

Add `--include-planned` to show primary metrics and guardrails with no discovery or no p-value. Compare their intervals with planned limits separately.

An arm's user count appears above the table when it is the same for every displayed row.
When the counts differ, that arm keeps its own column.
When all displayed changes use the same unit, the report lists it once above the experiments.

To report from saved decisions, first use the CSV adjustment command below to create `monthly-bh.csv`. Give `--report` the target and family column from that adjustment.

```sh
node bin/fdr-cliff.js --apply examples/monthly-experiments.csv --group-column experiment_id --q 0.05 --out monthly-bh.csv
node bin/fdr-cliff.js --report monthly-bh.csv --group-column experiment_id --q 0.05 --out rerendered.md
```

Both report commands default to `--group-column experiment_id`. Set `metric_role` to `guardrail` for a guardrail. Set `bad_direction` to `higher` or `lower` for the direction that is worse. Give the unit on each discovery row, such as `pp` for percentage points. Quote grouped numbers such as `"9,920"` and use a decimal point. Headers ignore case and surrounding spaces, and blank lines are skipped.

Use `--report-columns columns.json` to map other headers. The default mapping is below. Keep only the entries you need to change. List extra ID or date headers under `keys` to show their cell text. A `readout_date` or `Readout date` shared by all rows of an experiment appears under its heading. The table keeps row dates when they differ and omits an empty date column. Other keys stay in the table. Dates can use ISO or your export's date format.

```json
{
  "metric": "metric", "role": "metric_role", "direction": "bad_direction",
  "control": "control_users", "variant": "variant_users", "effect": "delta_pp",
  "unit": "unit", "low": "ci_low_pp", "high": "ci_high_pp", "keys": []
}
```

For the full spreadsheet, use the [adjusted CSV command](#apply-bh-within-predefined-families). It keeps the original cell text and order.

### Review planned metrics and guardrails

Run from the cloned repository root with the included [checkout CSV](../examples/checkout-review.csv) and [column mapping](../examples/checkout-review-columns.json). The export has eight tests from two variants of one experiment. The mapping keeps the original variant key, metric key, and readout date.

Add `--include-planned` to a Markdown report to show every `primary` and `guardrail` row. Roles ignore case and surrounding spaces. Other roles appear when BH finds a discovery. BH still uses all tests in each experiment's family.

```sh
node bin/fdr-cliff.js --apply examples/checkout-review.csv --p-column p_two_sided --group-column experiment_key --report-columns examples/checkout-review-columns.json --format markdown --include-planned --out checkout-review.md
```

```text
3 discoveries in 1 experiment. 1 guardrail with BH-significant worsening. 6 planned results shown.
P-value column: "p_two_sided". Group column: "experiment_key".
Open "checkout-review.md" for the Markdown report.
```

Experiment `CO-NOV-01` shows payment guardrails for both variants.

Readout date 2026-11-30.

| Metric | Role | Change (95% CI) | Adjusted p-value | BH result | arm\_key | metric\_key |
| --- | --- | --- | --- | --- | --- | --- |
| Payment failure rate | guardrail | +1.302 \[+0.798, +1.805\] pp | 0.00000321 | Discovery (worsened) | C | payment\_fail |
| Payment failure rate | guardrail | +0.278 \[-0.194, +0.751\] pp | 0.334 | No discovery | B | payment\_fail |

Compare each guardrail interval with the limit in the experiment plan. Variant B's payment interval reaches +0.751 percentage points, above the example limit of +0.30. This example uses two-sided tests of zero change. The team uses its planned limits to decide whether to ship.

The source export holds the arm sizes and baseline means. The planned report needs no `control` or `variant` mappings. Use `--keep-missing` with `--apply` to show an unavailable planned test as `No p-value`. Add `--include-planned` to `--report` to use stored BH decisions with the same table layout.

### Compare guardrail intervals with planned limits

Run from the cloned repository root. The [synthetic checkout export](../examples/weekly-checkout.csv) has 144 results from 18 experiments with two variants and four metrics each. It uses percentage points (`pp`) for rate changes, milliseconds (`ms`) for payment latency, and US dollars per user (`USD/user`) for revenue. Use its [column mapping](../examples/weekly-checkout-columns.json) and [synthetic guardrail plan](../examples/weekly-guardrail-plan.csv).

```sh
node bin/fdr-cliff.js --apply examples/weekly-checkout.csv --p-column p_two_sided --group-column experiment_key --report-columns examples/weekly-checkout-columns.json --guardrail-plan examples/weekly-guardrail-plan.csv --format markdown --out weekly-review.md
```

```text
25 of 72 guardrails need review (23 crossing, 2 beyond, 0 without a complete interval). 12 discoveries in 18 experiments. 3 guardrails with BH-significant worsening. 108 planned results shown.
P-value column: "p_two_sided". Group column: "experiment_key".
Open "weekly-review.md" for the Markdown report.
```

The **Guardrails to review** table opens the report. Here are three rows from that table.

| Experiment key | Variant key | Metric key | Interval (95% CI) | Planned limit | Limit check |
| --- | --- | --- | --- | --- | --- |
| CHK-001 | B | payment\_fail | \[-0.026, +0.406\] pp | ≤ +0.30 | Crosses limit |
| CHK-001 | B | payment\_latency | \[+1.070, +19.730\] ms | ≤ +18 | Crosses limit |
| CHK-002 | C | revenue\_user | \[-1.061, -0.499\] USD/user | ≥ -0.35 | Beyond limit |

Each experiment shows the limit check for every guardrail. For CHK-001 B, the BH result for `payment_fail` is `No discovery` and the interval still crosses its limit. The checks use the source marginal intervals. Their confidence levels apply to individual intervals. Set `--ci-level` to the source level if it differs from 95%. The team makes the release decision.

Save the plan as a local UTF-8 CSV with the headers `experiment_key,variant_key,metric_key,limit,unit`. Give each guardrail in the readout exactly one plan row. Include only guardrails in that readout. Use `limit` for the maximum worsening as a number at or above zero. The report shows a signed limit on the variant-minus-control scale.

Plans also accept `Experiment key`, `Variant key`, and `Metric key` for each corresponding underscore header that is absent.

An interval is **Within limit** when its worse end is at or inside the limit. It is **Beyond limit** when both ends are strictly beyond the limit. It **Crosses limit** when only the worse end is beyond the limit. A blank endpoint gives **No interval** and goes to the review list.

Headers ignore case and surrounding spaces. When matching keys, the tool ignores spaces at the start and end. Capitalization and accents must match. The same accented letter matches whether the accent is stored with the letter or separately. Use `--group-column` to select the experiment key in the readout. Set `variantKey` or `metricKey` in `--report-columns` if your export uses headers other than `variant_key` or `metric_key`. Use the same units in the readout and plan. The `pp` unit ignores case. Quote numbers with thousands separators, such as `"1,250"`, and use a decimal point.

For a spreadsheet, omit `--format markdown` and use `--out weekly-review.csv`. The CSV lists every guardrail with its original keys. Excel can open the UTF-8 file. To retain leading zeros in a numeric-looking key, import that column as Text. To use stored BH decisions, give `--report` the adjusted CSV and its original `--q`. With `--report`, add `--format csv` for a spreadsheet.

Generate reports directly from semicolon-delimited readouts with decimal commas. When the comma-delimited archive keeps those original cells, add `--report-decimal-comma` to `--report`. Use decimal commas or points without thousands separators for source measurements and counts, and keep the stored adjusted p-values as written by `--apply`.

```sh
node bin/fdr-cliff.js --apply examples/transit-readout.csv --guardrail-plan examples/transit-limits.csv --format markdown --out transit-week.md
```

The signal priority pilot reports `0.080` to `0.150` seconds of cross-street delay as within the `0.2`-second limit and the missed green interval as crossing its limit.

Archive the [heating trial](../examples/heat-pilot.csv) before rebuilding a handoff against its [planned limits](../examples/heat-limits.csv).

```sh
node bin/fdr-cliff.js --apply examples/heat-pilot.csv --group-column experiment_id --q 0.05 --out heat-bh.csv
node bin/fdr-cliff.js --report heat-bh.csv --q 0.05 --report-decimal-comma \
  --report-columns examples/heat-columns.json --guardrail-plan examples/heat-limits.csv --format csv --out heat-handoff.csv
```

```text
1 of 2 guardrails needs review (1 crossing, 0 beyond, 0 without a complete interval).
Open "heat-handoff.csv" for the guardrail CSV.
```

Reports accept R's `NA` for source changes and confidence limits where a blank is allowed. In the [picking pilot](../examples/picking-readout.csv), `--keep-missing` retains the pending audit in the BH family, and the [planned limits](../examples/picking-limits.csv) put that audit on the review list as **No interval**.

```sh
node bin/fdr-cliff.js --apply examples/picking-readout.csv --group-column experiment_id --keep-missing --out picking-bh.csv
node bin/fdr-cliff.js --report picking-bh.csv --q 0.05 --guardrail-plan examples/picking-limits.csv --out picking-bh.md
```

```text
2 of 3 guardrails need review (1 crossing, 0 beyond, 1 without a complete interval). 1 discovery in 1 experiment. 0 guardrails with BH-significant worsening. 4 planned results shown.
Open "picking-bh.md" for the Markdown report.
```

### Build a weekly review

Run from the cloned repository root. The [synthetic readout](../examples/weekly-readout.csv) has 216 rows for 18 checkout experiments, with two variants and six metrics per variant. The [synthetic register](../examples/guardrail-register.csv) also covers six experiments still in progress. Use the included [column mapping](../examples/weekly-readout-columns.json).

First, keep every planned guardrail for each experiment and variant in this week's export. The filter keeps the register's row order and populated fields. It checks that every guardrail result has exactly one planned limit.

```sh
node bin/fdr-cliff.js --apply examples/weekly-readout.csv --guardrail-plan examples/guardrail-register.csv --report-columns examples/weekly-readout-columns.json --filter-plan --out batch-plan.csv
```

```text
Kept 108 of 144 plan rows for this readout.
Open "batch-plan.csv" for the batch plan CSV.
```

The [player rollout register](../examples/player-register.csv) uses spreadsheet key headings and keeps both current guardrails for the [readout](../examples/player-readout.csv).

```sh
node bin/fdr-cliff.js --apply examples/player-readout.csv --guardrail-plan examples/player-register.csv --filter-plan --out player-batch.csv
```

```text
Kept 2 of 3 plan rows for this readout.
Open "player-batch.csv" for the batch plan CSV.
```

Then write one row per variant. The summary stops and identifies the plan row if a planned guardrail result is missing. Keep one source row marked `primary` per variant. The summary uses that row's change, interval, owner, and readout date. For empty owner or date fields, it uses the first populated value for that variant. Dates keep their source format.

```sh
node bin/fdr-cliff.js --apply examples/weekly-readout.csv --guardrail-plan batch-plan.csv --report-columns examples/weekly-readout-columns.json --weekly-summary --out week.csv
```

```text
23 of 36 variants need review.
Open "week.csv" for the weekly CSV.
Source intervals: 95% confidence. Primary change unit: pp. Readout: weekly-readout.csv. Plan: batch-plan.csv. Columns: weekly-readout-columns.json. fdr-cliff 0.1.0.
```

Here are the header and two rows from `week.csv`.

```csv
Experiment key,Variant key,Review status,Owner,Readout date,Primary metric key,Primary metric,Primary change,Interval low,Interval high,Change unit,Crossing limit,Beyond limit,No interval,Planned guardrails,Source CI level
PAY-001,B,Review guardrails,Checkout Flow,2026-12-07,checkout_rate,Checkout completion rate,1.280,0.771,1.789,pp,1,0,0,3,95%
PAY-002,B,All guardrails within limits,Payment Routing,12/08/2026,checkout_rate,Checkout completion rate,-0.268,-0.720,0.184,pp,0,0,0,3,95%
```

The checkout metric uses percentage points. The plan covers payment failures in percentage points, latency in milliseconds, and revenue in US dollars per user. A variant needs review when a guardrail crosses or exceeds its limit, an interval is incomplete, the primary readout is incomplete, or there are no planned guardrails. Use the team's criteria for release decisions. The summary uses source intervals and limits. P-values are optional in this export.

The owner and date headers default to `owner_team` and `readout_date`. Map other headers with `owner` and `date` in the column mapping. The primary label comes from `metric`, or the header mapped to it when supplied. Headers ignore case and surrounding spaces. Quote grouped numbers such as `"1,250"` and use a decimal point. For Excel, import numeric-looking keys as Text to keep leading zeros.

The weekly commands also accept semicolon-delimited readouts and plans, with or without a first-line `sep=;` directive. In those files, use a decimal comma or point and omit thousands separators. The filtered plan keeps its original delimiter and limit cell text.

For a meeting handoff in Markdown, add `--format markdown` and use `--out week.md` in place of the CSV options. The Markdown report shows shared units, the source confidence level, and file names above the table. The CSV includes a `Source CI level` column. Use `--ci-level` to label the intervals supplied in the readout. For example, use `--ci-level 90` for a readout with 90% intervals. The command compares the supplied endpoints as written.

### Share the guardrails that need review

Run from the cloned repository root. The [synthetic readout](../examples/seller-onboarding.csv) has 240 results for 20 seller onboarding experiments, with two variants and six metrics per variant. It uses percentage points (`pp`), milliseconds (`ms`) and support tickets per 1,000 applicants (`tickets/1k`). Use its [column mapping](../examples/seller-onboarding-columns.json) and [synthetic plan](../examples/seller-onboarding-plan.csv). The plan also covers four experiments still in progress.

Confirm that the readout includes every variant expected this week, then filter the plan to those variants.

```sh
node bin/fdr-cliff.js --apply examples/seller-onboarding.csv --group-column experiment_code --report-columns examples/seller-onboarding-columns.json --guardrail-plan examples/seller-onboarding-plan.csv --filter-plan --out seller-batch-plan.csv
```

```text
Kept 120 of 144 plan rows for this readout.
Open "seller-batch-plan.csv" for the batch plan CSV.
```

Write one Markdown file with the weekly variant table and a list of guardrails to follow up on. The weekly summary requires a matching result for every row in the supplied plan.

```sh
node bin/fdr-cliff.js --apply examples/seller-onboarding.csv --group-column experiment_code --report-columns examples/seller-onboarding-columns.json --guardrail-plan seller-batch-plan.csv --weekly-summary --review-details --format markdown --out seller-week.md
```

```text
25 of 40 variants need review. 30 of 120 guardrails need review.
Open "seller-week.md" for the weekly Markdown report.
```

The report labels the source intervals as 95% confidence. Two rows in its **Guardrails to review** table show where the full interval is beyond the limit.

| Experiment key | Variant key | Guardrail | Owner | Interval | Planned limit | Limit check |
| --- | --- | --- | --- | --- | --- | --- |
| SELL-007 | C | Verification API p95 latency (verify\_p95) | Marketplace Support | \[+39.988, +68.212\] ms | ≤ +30 | Beyond limit |
| SELL-012 | B | Support tickets per 1,000 applicants (support\_tickets) | Marketplace Support | \[+2.732, +5.894\] tickets/1k | ≤ +2.5 | Beyond limit |

For an Excel handoff, run this command to write one row per guardrail that needs review.

```sh
node bin/fdr-cliff.js --apply examples/seller-onboarding.csv --group-column experiment_code --report-columns examples/seller-onboarding-columns.json --guardrail-plan examples/seller-onboarding-plan.csv --review-details --out seller-issues.csv
```

```text
30 of 120 guardrails need review.
Open "seller-issues.csv" for the guardrail review CSV.
Source intervals: 95% confidence. Readout: seller-onboarding.csv. Plan: seller-onboarding-plan.csv. Columns: seller-onboarding-columns.json. fdr-cliff 0.1.0.
```

```csv
Experiment key,Variant key,Metric key,Metric,Owner,Interval low,Interval high,Planned limit,Worse when,Unit,Limit check,Source CI level
SELL-007,C,verify_p95,Verification API p95 latency,Marketplace Support,39.988,68.212,30,Higher,ms,Beyond limit,95%
```

The issue list includes intervals that cross a limit, intervals fully beyond a limit, and rows with an incomplete interval. It uses the owner from each guardrail row and falls back to the variant owner when that cell is blank. When you run `--review-details` on its own, the plan may include variants absent from the readout. Each planned guardrail for a variant in the readout must have a matching result row. To get the issue list alone in Markdown, use `--format markdown` and `--out seller-issues.md` in the last command.

List source headers under `keys` in the column mapping to carry values such as inspection lot IDs into the issue table. Import those columns as Text in Excel to keep leading zeros.

Weekly reviews also treat R's `NA` in source changes and confidence limits as missing. The picking pilot's issue CSV sends the pending wrong-item pick audit to Quality Audit.

```sh
node bin/fdr-cliff.js --apply examples/picking-readout.csv --guardrail-plan examples/picking-limits.csv --review-details --out picking-issues.csv
```

```csv
Experiment key,Variant key,Metric key,Metric,Owner,Interval low,Interval high,Planned limit,Worse when,Unit,Limit check,Source CI level
000421,Zone routing,short_pick,Short-pick rate,Inventory Control,0.03,0.63,0.3,Higher,pp,Crosses limit,95%
000421,Zone routing,mispick,Wrong-item pick rate,Quality Audit,,,0.2,Higher,pp,No interval,95%
```

#### Review a packaging line trial

Use the semicolon-delimited [seal trial readout](../examples/seal-readout.csv), [guardrail register](../examples/seal-register.csv), and [column mapping](../examples/seal-readout-columns.json).

```sh
node bin/fdr-cliff.js --apply examples/seal-readout.csv --group-column 'Trial ID' \
  --report-columns examples/seal-readout-columns.json --guardrail-plan examples/seal-register.csv \
  --filter-plan --out seal-batch.csv
node bin/fdr-cliff.js --apply examples/seal-readout.csv --group-column 'Trial ID' \
  --report-columns examples/seal-readout-columns.json --guardrail-plan seal-batch.csv \
  --weekly-summary --review-details --format markdown --out seal-week.md
node bin/fdr-cliff.js --apply examples/seal-readout.csv --group-column 'Trial ID' \
  --report-columns examples/seal-readout-columns.json --guardrail-plan seal-batch.csv \
  --review-details --out seal-issues.csv
```

```text
Kept 4 of 5 plan rows for this readout.
Open "seal-batch.csv" for the batch plan CSV.
1 of 2 variants need review. 2 of 4 guardrails need review.
Open "seal-week.md" for the weekly Markdown report.
2 of 4 guardrails need review.
Open "seal-issues.csv" for the guardrail review CSV.
Source intervals: 95% confidence. Readout: seal-readout.csv. Plan: seal-batch.csv. Columns: seal-readout-columns.json. fdr-cliff 0.1.0.
```

The issue CSV gives lot `000832` for the leak reject interval that crosses its limit and lot `000833` for the cycle time interval beyond its limit.

### Record a run

Add `--replay` to a Markdown guardrail report or weekly review from a Git checkout. The report records the source's full commit ID and a command to run from the checkout root. Relative file paths in the command are based on that root, even when you create the report from another directory. Use the same source checkout and saved input files to repeat the run. Keep a copy of the source when the report says it used local changes.

```sh
node bin/fdr-cliff.js --apply examples/weekly-readout.csv --p-column p_two_sided --report-columns examples/weekly-readout-columns.json --guardrail-plan batch-plan.csv --q 0.05 --ci-level 95 --format markdown --replay --out weekly-detail.md
```

The example uses the `batch-plan.csv` created in the [weekly review](#build-a-weekly-review). Use a fresh output path each time you run the saved command.

To repeat a run with the same tool version, put the saved commit ID after `#` in the `npx` address. Run this example from the cloned repository root.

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

Below the chart, open **Try your own design**. Enter the number of tests, comma-separated effects in standard errors, and a decimal BH target. Choose **Calculate**. With 12 tests, effects `1.5,1.5,0`, and target `0.08`, 36.18% of screens have a discovery. The mean false share among those lists is 18.42%. The CLI gives the same results with `--tests 12 --effects 1.5,1.5,0 --q 0.08`.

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

The [main example](../README.md#command-line) uses Gaussian effects. If you only review screens with discoveries, 6.45% is the average false share of those lists over repeated screens. The plot below puts signal p-values in fixed intervals.

The k-th BH cutoff is qk/m. Suppose three real signals have p-values that all fall between the same two neighbouring cutoffs, and call that position the band. With 24 tests at q = 0.05, moving the signals from band 4 to band 5 raises the average false share of the non-empty lists from 27.0% to 78.7%. The FDR is 4.375% in both cases.

When independent Gaussian signal z-scores have a standard deviation of 1, moving their centers from band 4 to band 5 raises that average by 0.37 percentage points in this example ([sensitivity analysis](../validation/results.md#continuous-alternatives-centered-in-adjacent-bands)).

![Average false share of non-empty discovery lists by signal band. It steps from 27.0% in band 4 to 78.7% in band 5, while the FDR stays at 4.375%.](figures/first-view.png)

In band 4, one small null p-value is enough to pull all three signals into the list. In band 5 it takes two, so most lists that appear are opened by a null on its own. See the [validation results](../validation/results.md#moving-bands) for the review counts and other scenarios, and the [technical note](../paper/method.md) for the derivation.

## Run the tests

Run from the [cloned repository root](#open-the-interactive-example) with
Node.js, Python 3, and Make.

```sh
make test
```

This runs the Node tests and the Python reference checks, which recompute the probabilities in rational arithmetic. The report includes independent comparisons and simulations. The reproduction instructions also cover an optional OrdStat comparison. See the [report](../validation/results.md) and [reproduction instructions](../validation/README.md).
