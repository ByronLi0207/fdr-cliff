"use strict";

const { readFileSync } = require("node:fs");
const core = require("../docs/core.js");
const { cases, witness, log_tail_cases = [], gaussian_grid_cases = [] } = JSON.parse(readFileSync(0, "utf8"));

const results = cases.map(({ id, kind, m, q, signals, band, early_fraction, effects }) => {
  let alternatives = [];
  if (kind === "moving") {
    alternatives = [{ count: signals, cdf: core.bandCdf(m, band) }];
  } else if (kind === "split") {
    alternatives = [{ count: signals, cdf: core.splitBandCdf(m, band, 1 - early_fraction) }];
  } else if (kind === "gaussian") {
    alternatives = effects.map(effect => ({ count: 1, cdf: core.gaussianCdf(m, q, effect) }));
  }
  const result = { id, ...core.bhLaw({ m, q, alternatives }) };
  if (kind === "moving" || kind === "null") {
    result.first = core.firstCrossingReportProbability({ m, q, bands: Array(signals).fill(band) });
  }
  if (kind === "gaussian") {
    result.cdfs = alternatives.map(({ cdf }) => Array.from(cdf));
  }
  return result;
});

const log_tails = log_tail_cases.map(({ id, q, effect }) => {
  const cdf = JSON.parse(JSON.stringify(core.gaussianCdf(1, q, effect, { paired: true })));
  const { summary } = core.bhLaw({ m: 1, q, alternatives: [{ count: 1, cdf }] });
  return { id, report: summary.reportProbability, log_report: summary.logReportProbability, pfdr: summary.pfdr };
});

const gaussian_grid = gaussian_grid_cases.map(({ id, m, q, effect }) => ({
  id, cdf: core.gaussianCdf(m, q, effect)[1],
}));

process.stdout.write(JSON.stringify({ results, witness: core.bhOutcome(witness.pvalues, witness.q), log_tails, gaussian_grid }));
