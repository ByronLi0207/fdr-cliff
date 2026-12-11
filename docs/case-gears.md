# Screen gear diameters by production batch

A quality engineer wants to know which batches may have shifted away from a target diameter.
The NIST/SEMATECH handbook shares a July 1990 file with ten gear diameters from each of ten batches.
The download is 2,839 bytes. NIST permits reuse of material without a copyright notice and asks for credit.
[Handbook example](https://www.itl.nist.gov/div898/handbook/eda/section3/eda357.htm)
[NIST reuse terms](https://www.nist.gov/copyrights-disclaimers#use-of-nist-information)

## Prepare the p-values

Use R and Node.js 20 or newer. Run from the [cloned repository root](usage.md#open-the-interactive-example).
Use 1.000 on the file's scale as an example target. Run one two-sided t-test per batch.
Each test asks whether the batch mean differs from that target.

```sh
curl -fsSL -o gear.dat https://www.itl.nist.gov/div898/handbook/datasets/GEAR.DAT
Rscript --vanilla - <<'RS'
d <- read.table("gear.dat", skip = 25, col.names = c("diameter", "batch"))
x <- split(d$diameter, d$batch)
p <- vapply(x, function(y) t.test(y, mu = 1)$p.value, numeric(1))
d <- data.frame(batch = names(x), mean_diameter = vapply(x, mean, numeric(1)), p.value = p)
write.csv(d, "gear-tests.csv", row.names = FALSE)
RS
```

## Apply BH across all ten batches

The tool reads R's `p.value` header directly. Use a new path for `--out` on a repeat run.

```sh
bin/fdr-cliff.js --apply gear-tests.csv --out gear-adjusted.csv
awk -F, 'NR == 1 || $5 == "true"' gear-adjusted.csv
```

```text
BH at q = 0.05 rejected 3 of 10 tests.
Open "gear-adjusted.csv" for adjusted p-values and decisions.
batch,mean_diameter,p.value,p_adjusted,rejected
3,0.9954,0.0052600414120338,0.0406417515282246,true
5,0.9919,0.00812835030564492,0.0406417515282246,true
10,0.9948,0.0130209777779967,0.043403259259989,true
```

## Read the results

Batches 3, 5, and 10 pass the 5% BH cutoff. All three sample means are below 1.000.
The t-tests assume independent measurements and roughly normal diameters within each batch.
The usual BH guarantee applies if the batch tests are independent.

## Limits

The file gives neither a unit nor a production tolerance. The tool screens means.
It cannot tell whether an individual gear meets specs or what caused a shift.
