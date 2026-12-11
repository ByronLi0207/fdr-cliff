# Adjust p-values from real online experiments

An experiment analyst wants to know which treatment and metric comparisons
pass Benjamini–Hochberg (BH) at the end of each ASOS experiment.
The ASOS Digital Experiments Dataset contains cumulative summaries from real
retail experiments.
[Data and attribution](https://doi.org/10.17605/OSF.IO/64JSB) ·
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) ·
[Study and methods](https://datasets-benchmarks-proceedings.neurips.cc/paper/2021/file/274ad4786c3abca69fa097b85867d9a4-Paper-round2.pdf)

## Prepare the p-values

The source CSV was downloaded on 2026-12-10. Use R and Node.js. Start in a new folder.
Keep the latest checkpoint for each treatment and metric. Compute a two-sided
Welch p-value and the treatment-minus-control mean difference. Keep all
comparisons in each experiment as one family, including rows missing a variance.

```sh
curl -fsSL -o asos-source.csv https://osf.io/download/hq8sc/
Rscript --vanilla - <<'RS'
d <- read.csv("asos-source.csv")
d <- d[order(-d$time_since_start), ]
d <- d[!duplicated(d[c("experiment_id", "variant_id", "metric_id")]), ]
d <- d[order(d$experiment_id, d$variant_id, d$metric_id), ]
a <- d$variance_c / d$count_c
b <- d$variance_t / d$count_t
df <- (a + b)^2 / (a^2 / (d$count_c - 1) + b^2 / (d$count_t - 1))
d$mean_delta <- d$mean_t - d$mean_c
d$p_value <- 2 * pt(-abs(d$mean_delta / sqrt(a + b)), df)
write.csv(d[c("experiment_id", "variant_id", "metric_id", "mean_delta", "p_value")], "asos-tests.csv", row.names = FALSE, na = "")
RS
```

Show the overall summary and read one treatment from a family with missing
variances in the adjusted CSV.

```sh
npx github:ByronLi0207/fdr-cliff --apply asos-tests.csv --out asos-adjusted.csv \
  --group-column experiment_id --keep-missing | awk 'NR == 1 || /^Open /'
awk -F, 'NR == 1 || ($1 == "3b4300" && $2 == 1)' asos-adjusted.csv
```

```text
BH at q = 0.05 rejected 84 of 396 tests across 78 families (15 without p-values).
Open "asos-adjusted.csv" for adjusted p-values and decisions.
experiment_id,variant_id,metric_id,mean_delta,p_value,p_adjusted,rejected
3b4300,1,1,0.00124630490009148,0.0637905906694646,0.601556514211272,false
3b4300,1,2,0.00376577569198316,,,
3b4300,1,3,0.0280890373867528,,,
3b4300,1,4,19.7390222582547,,,
```

Use `rejected` for the BH decision and `mean_delta` for the observed change.
A blank decision marks an unavailable test that still counts in its family.
The target applies per experiment. Shared traffic can make the tests dependent.
The release hides the treatment and metric names. These results cannot say
which discoveries are false or whether a change is worth shipping.

## Run from a clone

Use the [data preparation steps above](#prepare-the-p-values) to make `asos-tests.csv`.
Copy it to the [cloned repository root](usage.md#open-the-interactive-example) as `data.csv`.
Run the command from that directory.

```sh
bin/fdr-cliff.js --apply data.csv --out bh.csv --group-column experiment_id --keep-missing
```

```text
BH at q = 0.05 rejected 84 of 396 tests across 78 families (15 without p-values).
Open "bh.csv" for adjusted p-values and decisions.
```

The rows in `bh.csv` match the adjusted CSV above.

Another worked case: [screen 2000 genes in colon tumor and normal tissue](case-colon.md).
For a manufacturing example, [screen gear diameters by production batch](case-gears.md).
