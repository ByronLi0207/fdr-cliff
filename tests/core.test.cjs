"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  bandCdf,
  bhLaw,
  bhOutcome,
  firstCrossingReportProbability,
  gaussianCdf,
  splitBandCdf,
} = require("../docs/core.js");

function close(actual, expected, tolerance = 1e-14) {
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `expected ${actual} to be within ${tolerance} of ${expected}`);
}

function jointMap(joint) {
  return new Map(joint.map(({ rejections, falseRejections, mass }) => [
    `${rejections},${falseRejections}`, mass,
  ]));
}

test("BH selects the last eligible rank after a skipped threshold", () => {
  const input = [0.9, 0.039, 0.001, 0.041];
  const result = bhOutcome(input, 0.06);
  assert.equal(result.rejections, 3);
  close(result.cutoff, 0.045);
  assert.deepEqual(input, [0.9, 0.039, 0.001, 0.041]);
});

test("BH accepts p-values exactly on a critical threshold", () => {
  assert.deepEqual(bhOutcome([0.025, 0.025, 0.9, 0.9], 0.05), {
    rejections: 2, cutoff: 0.025,
  });
  assert.deepEqual(bhOutcome([0, 0.5], 0), { rejections: 1, cutoff: 0 });
});

test("BH retains q exactly as the last cutoff for a tied screen", () => {
  assert.deepEqual(bhOutcome(Array(11).fill(0.03), 0.03), {
    rejections: 11, cutoff: 0.03,
  });
});

test("null-only and true-signal reports contribute to different event probabilities", () => {
  // With one signal in band 3, two nulls below .3 admit all three tests.
  // One null below .1 and the other above .3 is a false-only report.
  const { joint, summary } = bhLaw({
    m: 3, q: 0.3, alternatives: [{ count: 1, cdf: bandCdf(3, 3) }],
  });
  const masses = jointMap(joint);
  assert.equal(masses.size, 3);
  close(masses.get("0,0"), 0.77);
  close(masses.get("1,1"), 0.14);
  close(masses.get("3,2"), 0.09);
  close(summary.reportProbability, 0.23);
  close(summary.trueDiscoveryProbability, 0.09);
  close(summary.falseOnlyProbability, 0.14);
  close(summary.falseOnlyGivenReport, 14 / 23);
  close(summary.fdr, 0.2);
  close(summary.pfdr, 20 / 23);
  close(summary.expectedTrueRejections, 0.09);
  close(summary.expectedFalseRejections, 0.32);
});

test("different independent alternative CDFs keep their own conditional thinning", () => {
  // Both values fall below q with probability .4 * .7. For a single
  // rejection one must fall below q/2 and the other must exceed q.
  const { joint } = bhLaw({ m: 2, q: 0.2, alternatives: [
    { count: 1, cdf: [0, 0.2, 0.4] },
    { count: 1, cdf: new Float64Array([0, 0.5, 0.7]) },
  ] });
  const masses = jointMap(joint);
  close(masses.get("2,0"), 0.28);
  close(masses.get("1,0"), 0.36);
  close(masses.get("0,0"), 0.36);
});

test("all-null FDR and report probability equal q, even at a tiny q", () => {
  for (const q of [0.05, 1e-10, 1]) {
    const { summary } = bhLaw({ m: 24, q, alternatives: [] });
    close(summary.reportProbability, q, q * 1e-13);
    close(summary.fdr, q, q * 1e-13);
    close(summary.pfdr, 1);
    close(summary.falseOnlyGivenReport, 1);
    assert.equal(summary.trueDiscoveryProbability, 0);
  }
});

test("conditional means are unavailable when no report can occur", () => {
  const { joint, summary } = bhLaw({
    m: 2, q: 0.05, alternatives: [{ count: 2, cdf: [0, 0, 0] }],
  });
  assert.deepEqual(joint, [{ rejections: 0, falseRejections: 0, mass: 1 }]);
  assert.equal(summary.fdr, 0);
  assert.equal(summary.pfdr, null);
  assert.equal(summary.falseOnlyGivenReport, null);
});

test("the rare true-signal mass is preserved below the scale of report roundoff", () => {
  const q = 1e-20;
  const { summary } = bhLaw({
    m: 3, q, alternatives: [{ count: 1, cdf: bandCdf(3, 3) }],
  });
  close(summary.trueDiscoveryProbability, 1e-40, 1e-54);
  close(summary.falseOnlyProbability, 2e-20 / 3, 1e-33);
});

test("subnormal targets retain the conditional false share", () => {
  const q = Number.MIN_VALUE;
  const { joint, summary } = bhLaw({
    m: 2, q, alternatives: [{ count: 1, cdf: bandCdf(2, 2) }],
  });
  assert.equal(jointMap(joint).get("2,1"), q);
  assert.equal(summary.reportProbability, q);
  assert.equal(summary.pfdr, 0.5);
});

test("ascending first crossing preserves a subnormal report probability", () => {
  const q = Number.MIN_VALUE;
  assert.equal(firstCrossingReportProbability({ m: 2, q, bands: [2] }), q);
  assert.equal(firstCrossingReportProbability({ m: 2, q, bands: [1] }), 1);
});

test("the first crossing reproduces the independent band-boundary closed form", () => {
  const m = 24;
  const q = 0.05;
  const bands = [4, 4, 4];
  const expected = 1 - (1 - q) * (1 - 3 * q / m) ** 20;
  close(firstCrossingReportProbability({ m, q, bands }), expected);
  close(bhLaw({ m, q, alternatives: [{ count: 3, cdf: bandCdf(m, 4) }] })
    .summary.reportProbability, expected);
});

test("a mixture across adjacent bands mixes joint laws with the all-early weight", () => {
  const m = 8;
  const q = 0.05;
  const count = 3;
  const late = 0.35;
  const earlyWeight = (1 - late) ** count;
  const solve = cdf => jointMap(bhLaw({ m, q, alternatives: [{ count, cdf }] }).joint);
  const early = solve(bandCdf(m, 4));
  const later = solve(bandCdf(m, 5));
  const split = solve(splitBandCdf(m, 4, late));
  for (const key of new Set([...early.keys(), ...later.keys(), ...split.keys()])) {
    const expected = earlyWeight * (early.get(key) ?? 0) + (1 - earlyWeight) * (later.get(key) ?? 0);
    close(split.get(key) ?? 0, expected);
  }
});

test("split-band CDF endpoints match the corresponding homogeneous bands", () => {
  assert.deepEqual([...splitBandCdf(5, 2, 0)], [...bandCdf(5, 2)]);
  assert.deepEqual([...splitBandCdf(5, 2, 1)], [...bandCdf(5, 3)]);
  assert.deepEqual([...splitBandCdf(5, 2, 0.5)], [0, 0, 0.5, 1, 1, 1]);
});

test("the fixed-effect one-sided Gaussian CDF agrees with independent normal evaluations", () => {
  // References use NormalDist().inv_cdf and erfc, independent of the engine.
  const cdf = gaussianCdf(2, 0.1, 2);
  close(cdf[0], 0);
  close(cdf[1], 0.6387600313123352);
  close(cdf[2], 0.7637595841058831);
  close(gaussianCdf(1, 0.95, -2)[1], 0.3612399686876645);
  close(gaussianCdf(1, 1e-10, -5)[1], 3.256854136311238e-30, 2e-43);
  assert.equal(gaussianCdf(4, 1, 3)[4], 1);
});

test("Gaussian survival probabilities preserve false-only and empty lists", () => {
  const q = 0.05;
  const { joint, summary } = bhLaw({
    m: 2, q, alternatives: [{ count: 1, cdf: gaussianCdf(2, q, 12) }],
  });
  // Independently evaluated Gaussian survival S(t): false-only = q/2*S(q).
  // The empty probability is (1-q)*S(q/2) + q/2*S(q).
  close(summary.falseOnlyProbability, 4.95724379118603e-27, 3e-40);
  close(jointMap(joint).get("0,0"), 4.832716701858864e-24, 3e-37);
});

test("a Gaussian signal uses the first cutoff even below the smallest double", () => {
  // Independent qnorm with log.p, then pnorm after adding the shift.
  const cdf = gaussianCdf(2, Number.MIN_VALUE, 12);
  close(cdf[1], 7.137118039420965e-155, 5e-167);
});

test("a zero-shift Gaussian cohort retains uniform thinning at a subnormal target", () => {
  const q = Number.MIN_VALUE;
  const { summary } = bhLaw({
    m: 2, q, alternatives: [{ count: 1, cdf: gaussianCdf(2, q, 0) }],
  });
  assert.equal(summary.reportProbability, q);
  assert.equal(summary.pfdr, 0.5);
  assert.equal(summary.falseOnlyGivenReport, 0.5);
});

test("invalid model geometry and nonmonotone CDFs are rejected", () => {
  assert.throws(() => bhLaw({ m: 0, q: 0.1, alternatives: [] }), RangeError);
  assert.throws(() => bhLaw({ m: 2, q: 0, alternatives: [] }), RangeError);
  assert.throws(() => bhLaw({ m: 2, q: 0.1, alternatives: [
    { count: 3, cdf: [0, 0.2, 1] },
  ] }), RangeError);
  assert.throws(() => bhLaw({ m: 2, q: 0.1, alternatives: [
    { count: 1, cdf: [0, 0.8, 0.7] },
  ] }), RangeError);
  assert.throws(() => bhLaw({ m: 2, q: 0.1, alternatives: [
    { count: 1, cdf: [0, , 0.7] },
  ] }), RangeError);
  assert.throws(() => splitBandCdf(3, 3, 0.5), RangeError);
  assert.throws(() => firstCrossingReportProbability({ m: 3, q: 0.05, bands: [1, 4] }), RangeError);
  assert.throws(() => bhOutcome([0.4, NaN], 0.05), RangeError);
});
