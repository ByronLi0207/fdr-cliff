#!/usr/bin/env Rscript

# Run from the repository root with OrdStat installed in a local library.
# Reference source: https://github.com/jvschroeder/OrdStat/tree/c1dc42db765b50906ce20e5584542f4efbf20306
# This optional check uses only the synthetic model settings below.

if (!file.exists("docs/core.js")) stop("Run this check from the repository root.")
if (dir.exists(".ordstat/library")) .libPaths(c(".ordstat/library", .libPaths()))
if (!requireNamespace("OrdStat", quietly = TRUE)) {
  stop("OrdStat is required. Run sh validation/install_ordstat.sh, or see validation/README.md for other platforms.")
}

engine_code <- r"(
const { bandCdf, bhLaw, splitBandCdf } = require('./docs/core.js');
const [m, signals, q, band, late] = process.argv.slice(1).map(Number);
const cdf = late === 0 ? bandCdf(m, band) : splitBandCdf(m, band, late);
const { joint } = bhLaw({ m, q, alternatives: [{ count: signals, cdf }] });
console.log('R\tV\tp');
for (const { rejections, falseRejections, mass } of joint) {
  console.log([rejections, falseRejections, mass].join('\t'));
}
)"

check_case <- function(m, signals, q, band, late) {
  arguments <- format(c(m, signals, q, band, late), scientific = FALSE, trim = TRUE)
  engine_output <- system2("node", c("-e", shQuote(engine_code), arguments), stdout = TRUE)
  if (!is.null(attr(engine_output, "status"))) stop("The browser engine probe failed.")
  engine <- read.delim(text = engine_output)

  thresholds <- q * (0:m) / m
  one_band <- function(p, index) {
    lower <- thresholds[index]
    upper <- thresholds[index + 1L]
    pmin(1, pmax(0, (p - lower) / (upper - lower)))
  }
  alternative_cdf <- function(p) {
    if (late == 0) return(one_band(p, band))
    (1 - late) * one_band(p, band) + late * one_band(p, band + 1L)
  }
  reference <- OrdStat::dfd_fm(
    thresholds[-1L], alternative_cdf, m - signals, m,
    parallel = FALSE, progress = FALSE, quick = FALSE
  )
  if (any(!is.finite(reference$p)) || any(!is.finite(engine$p))) {
    stop("The joint law contains nonfinite probability mass.")
  }
  paired <- merge(reference, engine, by = c("R", "V"), all = TRUE,
                  suffixes = c("_ordstat", "_browser"))
  paired$p_ordstat[is.na(paired$p_ordstat)] <- 0
  paired$p_browser[is.na(paired$p_browser)] <- 0
  if (any(paired$p_ordstat < 0) || any(paired$p_browser < 0)) {
    stop("The joint law contains negative probability mass.")
  }

  report <- paired$R > 0
  true <- paired$R > paired$V
  false_only <- report & paired$R == paired$V
  fdp <- paired$V / pmax(1, paired$R)
  a <- paired$p_ordstat
  b <- paired$p_browser
  report_a <- sum(a[report])
  report_b <- sum(b[report])
  true_a <- sum(a[true])
  true_b <- sum(b[true])
  fdr_a <- sum(a * fdp)
  fdr_b <- sum(b * fdp)
  joint_error <- max(abs(a - b))
  report_relative_error <- abs(report_a - report_b) / report_a
  true_relative_error <- abs(true_a - true_b) / true_a
  pfdr_error <- abs(fdr_a / report_a - fdr_b / report_b)
  # The reference rounds 1 - t before using a threshold t. The relative
  # tolerance accounts for the resulting loss of digits at very small q.
  relative_tolerance <- if (q < 1e-4) 2e-6 else 1e-11
  stopifnot(abs(sum(a) - 1) < 2e-12, abs(sum(b) - 1) < 2e-12,
            joint_error < 2e-12, abs(fdr_a - fdr_b) < 2e-12,
            report_relative_error < relative_tolerance,
            true_relative_error < relative_tolerance, pfdr_error < relative_tolerance)
  data.frame(
    m = m, signals = signals, q = q, band = band, late_fraction = late,
    joint_cells = nrow(paired), max_joint_abs_error = joint_error,
    report_ordstat = report_a, report_browser = report_b, report_relative_error,
    true_ordstat = true_a, true_browser = true_b, true_relative_error,
    false_only_given_report_ordstat = sum(a[false_only]) / report_a,
    false_only_given_report_browser = sum(b[false_only]) / report_b,
    fdr_ordstat = fdr_a, fdr_browser = fdr_b,
    pfdr_ordstat = fdr_a / report_a, pfdr_browser = fdr_b / report_b, pfdr_error
  )
}

cases <- expand.grid(band = c(3L, 4L, 5L, 12L), q = c(0.05, 1e-8), late = 0)
cases <- rbind(cases, data.frame(band = 4L, q = c(0.05, 1e-8), late = 0.5))
results <- Map(function(band, q, late) check_case(24L, 3L, q, band, late),
               cases$band, cases$q, cases$late)
write.table(do.call(rbind, results), file = stdout(), sep = "\t",
            row.names = FALSE, quote = FALSE)
