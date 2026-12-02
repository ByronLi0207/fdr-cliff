"use strict";

const { readFileSync } = require("node:fs");
const core = require("../docs/core.js");
const { cases, witness } = JSON.parse(readFileSync(0, "utf8"));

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

process.stdout.write(JSON.stringify({ results, witness: core.bhOutcome(witness.pvalues, witness.q) }));
