# Screen 2000 genes in colon tumor and normal tissue

A lab analyst has expression levels for 2000 genes in 40 colon tumor samples and 22 normal samples. She wants a short list of genes whose level differs between the two groups, with the false discovery rate held at 5%.
This is one family of 2000 tests, far larger than the experiment families in the [online experiment case](case-asos.md).

The data come from a 1999 microarray study of colon tissue ([DOI 10.1073/pnas.96.12.6745](https://doi.org/10.1073/pnas.96.12.6745)).
The `Colon` data set in the CRAN package [plsgenomics](https://cran.r-project.org/package=plsgenomics) 1.5-3 carries the 62 x 2000 matrix and the labels. Package licence: GPL (>= 2).
The tarball is 1.3 MB and was downloaded on 2026-12-11. The prepared CSV is not bundled here.

## Prepare the p-values

Use R and Node.js. Start in a new folder. Take log2 of each level and run a two-sided Welch t-test per gene. `log2_ratio` is the tumor mean minus the normal mean. `probe` keeps the column order, because a few gene names repeat.

```sh
curl -fsSLO https://cran.r-project.org/src/contrib/plsgenomics_1.5-3.tar.gz
tar -xzf plsgenomics_1.5-3.tar.gz plsgenomics/data/Colon.rda
Rscript --vanilla - <<'RS'
load("plsgenomics/data/Colon.rda")
x <- log2(Colon$X)
tumor <- Colon$Y == 2
p <- apply(x, 2, function(g) t.test(g[tumor], g[!tumor])$p.value)
d <- data.frame(probe = seq_along(p), gene = Colon$gene.names,
  log2_ratio = colMeans(x[tumor, ]) - colMeans(x[!tumor, ]), p_value = p)
write.csv(d, "colon-tests.csv", row.names = FALSE)
RS
```

## Apply BH

```sh
npx github:ByronLi0207/fdr-cliff --apply colon-tests.csv --out colon-adjusted.csv
sort -t, -k4,4g colon-adjusted.csv | head -4
sort -t, -k4,4g colon-adjusted.csv | sed -n '106,107p'
awk -F, '$6 == "true" { n[$3 > 0] += 1 } END { print n[1], "higher in tumor,", n[0], "lower" }' colon-adjusted.csv
```

```text
BH at q = 0.05 rejected 105 of 2000 tests.
Open "colon-adjusted.csv" for adjusted p-values and decisions.
probe,gene,log2_ratio,p_value,p_adjusted,rejected
493,Hsa.37937,-1.53312557986898,2.5092385807738e-07,0.00050184771615476,true
1042,Hsa.549,1.3920272376093,5.11921501207509e-07,0.000511921501207509,true
513,Hsa.831,1.31512948070196,1.51507502263349e-06,0.0010100500150889934,true
590,Hsa.8010,0.959461572832467,0.00253527889399763,0.04829102655233581,true
1047,Hsa.1588,1.00345126155923,0.00268414720047739,0.05037085029050463,false
86 higher in tumor, 19 lower
```

## How to read it

105 genes pass. The second `sort` shows the cutoff: the 105th smallest p-value (0.00254) passes and the 106th (0.00268) does not.
The BH line at rank 105 is 105 x 0.05 / 2000 = 0.002625. At rank 106 it is 0.00265, just below the next p-value.
If the BH assumptions hold, the expected false share of a list like this is at most 5%. Here that is about five genes, and the tool cannot say which.

## What this case cannot answer

Genes work in groups, so the tests are correlated. BH is known to hold under some kinds of positive dependence, but not every kind.
The t-test treats the 62 samples as independent. The data set has no patient IDs, so it cannot account for tumor and normal samples taken from one patient.
A small p-value is not a large change. Use `log2_ratio` for size. The list does not show which genes cause tumors.
The `--tests` planning command stops at 256 tests, so it cannot model a 2000-gene screen.
