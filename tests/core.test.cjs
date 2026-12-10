"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  bandCdf,
  bhCutoffs,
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
  assert.deepEqual(result.rejectedIndices, [1, 2, 3]);
  assert.deepEqual(input, [0.9, 0.039, 0.001, 0.041]);
});

test("BH accepts p-values exactly on a critical threshold", () => {
  assert.deepEqual(bhOutcome([0.025, 0.025, 0.9, 0.9], 0.05), {
    rejections: 2, cutoff: 0.025, rejectedIndices: [0, 1],
  });
  assert.deepEqual(bhOutcome([0, 0.5], 0), { rejections: 1, cutoff: 0, rejectedIndices: [0] });
});

test("BH retains q exactly as the last cutoff for a tied screen", () => {
  assert.deepEqual(bhOutcome(Array(11).fill(0.03), 0.03), {
    rejections: 11, cutoff: 0.03, rejectedIndices: Array.from({ length: 11 }, (_, index) => index),
  });
});

test("BH rounds the interior decimal cutoff once, preserving exact ties", () => {
  const screen = value => [...Array(7).fill(value), 1, 1, 1];
  assert.deepEqual(bhOutcome(screen(0.007), 0.01), {
    rejections: 7, cutoff: 0.007, rejectedIndices: [0, 1, 2, 3, 4, 5, 6],
  });
  assert.deepEqual(bhOutcome(screen(0.007000000000000001), 0.01), {
    rejections: 0, cutoff: 0, rejectedIndices: [],
  });
});

test("rounding an interior cutoff to a subnormal value does not admit a larger p-value", () => {
  const q = Number.MIN_VALUE;
  assert.deepEqual(bhOutcome([q, q, 1], q), { rejections: 0, cutoff: 0, rejectedIndices: [] });
  assert.deepEqual(bhOutcome([q, q, q], q), { rejections: 3, cutoff: q, rejectedIndices: [0, 1, 2] });
});

test("BH supplies selected input indices when the displayed cutoff rounds up", () => {
  const q = Number.MIN_VALUE;
  const values = new Float64Array([0, q, 1, 0, 0]);
  const result = bhOutcome(values, q);
  assert.equal(result.rejections, 3);
  assert.equal(result.cutoff, q);
  assert.deepEqual(result.rejectedIndices, [0, 3, 4]);
  assert.deepEqual([...values], [0, q, 1, 0, 0]);
});

test("admission cutoffs agree with BH outcomes for alternative atoms", () => {
  for (const [m, q, rank, atom] of [[3, .1, 2, .1 * 2 / 3], [7, .05, 1, .05 / 7]]) {
    const cutoffs = bhCutoffs(m, q);
    assert.ok(cutoffs[rank] < atom);
    assert.equal(cutoffs[0], 0);
    assert.equal(cutoffs[m], q);
    for (const point of [atom, cutoffs[rank]]) {
      const raw = bhOutcome([...Array(rank).fill(point), ...Array(m - rank).fill(.9)], q);
      const alternatives = [
        { count: rank, cdf: cutoffs.map(cutoff => Number(point <= cutoff)) },
        { count: m - rank, cdf: cutoffs.map(cutoff => Number(.9 <= cutoff)) },
      ];
      assert.deepEqual(bhLaw({ m, q, alternatives }).joint,
        [{ rejections: raw.rejections, falseRejections: 0, mass: 1 }]);
      assert.equal(raw.rejections, point === atom ? 0 : rank);
    }
  }
  const smallest = Number.MIN_VALUE;
  assert.deepEqual([...bhCutoffs(3, smallest)], [0, 0, 0, smallest]);
  assert.deepEqual([...bhCutoffs(3, 0)], [0, 0, 0, 0]);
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

test("the absence of an empty screen gives probability one exactly", () => {
  const m = 24, q = 0.05;
  const summaryFor = cdf => bhLaw({ m, q, alternatives: [{ count: 3, cdf }] }).summary;
  for (const cdf of [bandCdf(m, 1), splitBandCdf(m, 2, 0.5)]) {
    const summary = summaryFor(cdf);
    assert.equal(summary.reportProbability, 1);
    assert.equal(summary.logReportProbability, 0);
    assert.equal(summary.trueDiscoveryProbability, 1);
    assert.equal(summary.logTrueDiscoveryProbability, 0);
    close(summary.pfdr, summary.fdr);
  }
  assert.ok(summaryFor(bandCdf(m, 4)).reportProbability < 1);
  assert.equal(firstCrossingReportProbability({ m, q: 1e-8, bands: [3, 3, 3] }), 1);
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

test("three grouped populations retain the positive joint support across ranks", () => {
  const m = 18;
  const ranks = Array.from({ length: m + 1 }, (_, j) => j);
  const { joint, summary } = bhLaw({ m, q: 0.1, alternatives: [
    { count: 6, cdf: ranks.map(j => j / 20) },
    { count: 6, cdf: ranks.map(j => j * j / 400) },
  ] });
  // Independently enumerated by the rational terminal-rank factorization.
  const masses = jointMap(joint);
  assert.equal(masses.size, 91);
  close(masses.get("0,0"), 0.6281104345641347);
  close(masses.get("6,3"), 8.044889701710237e-5, 1e-18);
  close(masses.get("17,5"), 2.1767898516028695e-6, 1e-20);
  close(masses.get("18,6"), 1.5009463529699913e-7, 1e-21);
  close(summary.reportProbability, 0.37188956543586527);
  close(summary.fdr, 1 / 30);
});

test("raw and paired CDFs admit alternative point masses at zero", () => {
  assert.deepEqual(bhLaw({ m: 1, q: 0.05, alternatives: [{ count: 1, cdf: [1, 1] }] }).joint,
    [{ rejections: 1, falseRejections: 0, mass: 1 }]);
  const lower = [0.4, 0.4, 0.4];
  const upper = [0.6, 0.6, 0.6];
  for (const cdf of [lower, { lower, upper, scale: 1 }]) {
    const { joint } = bhLaw({ m: 2, q: 0.2, alternatives: [{ count: 1, cdf }] });
    const masses = jointMap(joint);
    assert.equal(masses.size, 4);
    close(masses.get("2,1"), 2 / 25);
    close(masses.get("1,1"), 3 / 50);
    close(masses.get("1,0"), 8 / 25);
    close(masses.get("0,0"), 27 / 50);
  }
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

test("identical alternative groups have the same law merged or split at a subnormal target", () => {
  const cdf = [0, 0, 1e-162, 1e-162];
  const q = Number.MIN_VALUE;
  // For the decimal target 5e-324, FDR = q/3. The report mass is
  // p^2 plus q/3 times P(X = 0) + 2P(X = 1) for X ~ Binomial(2, p).
  for (const counts of [[2], [1, 1]]) {
    const { summary } = bhLaw({ m: 3, q, alternatives: counts.map(count => ({ count, cdf })) });
    assert.equal(summary.reportProbability, q);
    close(summary.pfdr, 0.625, 2e-15);
  }
});

test("summing several tiny binomial paths can produce a representable report mass", () => {
  const cdf = [0, 0, 1e-162, 1e-162];
  const { joint, summary } = bhLaw({ m: 3, q: 0.05, alternatives: [{ count: 3, cdf }] });
  // Three ways to have two signals below rank 2 make report mass about 3e-324.
  assert.equal(jointMap(joint).get("2,0"), Number.MIN_VALUE);
  assert.equal(summary.reportProbability, Number.MIN_VALUE);
  assert.equal(summary.pfdr, 0);
});

test("the conditional ratio survives even when all joint report cells round to zero", () => {
  const cdf = [0, 0, 1e-200, 1e-200];
  const { joint, summary } = bhLaw({ m: 3, q: 0.05, alternatives: [{ count: 3, cdf }] });
  assert.deepEqual(joint, [{ rejections: 0, falseRejections: 0, mass: 1 }]);
  assert.equal(summary.reportProbability, 0);
  assert.equal(summary.pfdr, 0);
});

test("a large binomial cohort retains tiny but collectively representable report mass", () => {
  const q = Number.MIN_VALUE;
  const cdf = new Float64Array(257).fill(9e-164, 2);
  const { summary } = bhLaw({ m: 256, q, alternatives: [{ count: 255, cdf }] });
  // Exactly sum the Binomial(255, 9e-164) tail and the null's crossings
  // with zero or one early signal, using the decimal target 5e-324.
  assert.equal(summary.reportProbability, 2.6e-322);
  close(summary.pfdr, 7.4450699759149e-5, 4e-19);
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

test("a small late-band fraction still contributes to false-only lists", () => {
  const late = 1e-20;
  for (const cdf of [splitBandCdf(3, 2, late), splitBandCdf(3, 2, late, { paired: true })]) {
    const { summary } = bhLaw({ m: 3, q: 0.3, alternatives: [{ count: 1, cdf }] });
    // Conditional on a late signal, one of two nulls below .1 and the
    // other above .3 gives false-only probability 2*.1*.7.
    close(summary.falseOnlyProbability, 1.4e-21, 2e-36);
  }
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

test("the Gaussian inverse uses the decimal complement of a target near one", () => {
  const q = 0.9999999999999999;
  const cdf = gaussianCdf(1, q, -8);
  const { summary } = bhLaw({ m: 1, q, alternatives: [{ count: 1, cdf }] });
  // Phi(-Phi^-1(1e-16) - 8) from the independent decimal-grid reference.
  close(summary.reportProbability, 0.5878750591648516, 2e-14);
});

test("Gaussian rank probabilities use the shortest decimal of the smallest positive target", () => {
  const cdf = gaussianCdf(2, Number.MIN_VALUE, 12);
  // The independent reference inverts 2.5e-324 and 5e-324 on the log scale.
  close(cdf[1], 7.196048146272343e-155, 2e-166);
  close(cdf[2], 1.1598265956630586e-154, 3e-166);
});

test("Gaussian zero shifts and uniform nulls retain the decimal survival at high targets", () => {
  const q = 0.9999999999999999;
  const cdf = gaussianCdf(1, q, 0, { paired: true });
  assert.equal(cdf.upper[1] / cdf.scale, 1e-16);
  for (const alternatives of [[], [{ count: 1, cdf }]]) {
    const { joint } = bhLaw({ m: 1, q, alternatives });
    assert.equal(jointMap(joint).get("0,0"), 1e-16);
  }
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

test("a serialized paired Gaussian CDF preserves its survival probabilities", () => {
  const q = 0.05;
  const cdf = JSON.parse(JSON.stringify(gaussianCdf(2, q, 12, { paired: true })));
  const { joint, summary } = bhLaw({ m: 2, q, alternatives: [{ count: 1, cdf }] });
  close(summary.falseOnlyProbability, 4.95724379118603e-27, 3e-40);
  close(jointMap(joint).get("0,0"), 4.832716701858864e-24, 3e-37);
});

test("a full Gaussian CDF slice preserves its survival probabilities", () => {
  const q = 0.05;
  const cdf = gaussianCdf(2, q, 12).slice().slice(0, 3);
  assert.ok(cdf instanceof Float64Array);
  const { summary } = bhLaw({ m: 2, q, alternatives: [{ count: 1, cdf }] });
  close(summary.falseOnlyProbability, 4.95724379118603e-27, 3e-40);
});

test("extended Gaussian lower tails survive direct, sliced, and serialized grids", () => {
  // Independent R pnorm(qnorm(q) + effect, log.p=TRUE).
  for (const [q, effect, expected] of [[.05, -45, -1092.6331451617771],
    [.5, -47, -1109.2695383172531], [.05, -50, -1338.4591567345826]]) {
    const direct = gaussianCdf(1, q, effect);
    const paired = JSON.parse(JSON.stringify(gaussianCdf(1, q, effect, { paired: true })));
    for (const cdf of [direct, direct.slice(), paired]) {
      const { summary } = bhLaw({ m: 1, q, alternatives: [{ count: 1, cdf }] });
      assert.equal(summary.reportProbability, 0);
      close(summary.logReportProbability, expected, 2e-12);
      assert.equal(summary.pfdr, 0);
    }
  }
});

test("extended Gaussian tails survive intermediate thinning and upper-tail subtraction", () => {
  const q = .05;
  const lower = gaussianCdf(2, q, -50);
  const weak = bhLaw({ m: 2, q, alternatives: [{ count: 2, cdf: lower }] }).summary;
  // P(R > 0) = 2F(q/2) (1 - F(q)) + F(q)^2. Its latter term is
  // negligible on the log scale at this effect.
  close(weak.logReportProbability, Math.log(2) - 1354.7887107194802, 2e-12);
  assert.equal(weak.pfdr, 0);

  const upper = JSON.parse(JSON.stringify(gaussianCdf(2, q, 50, { paired: true })));
  const strong = bhLaw({ m: 2, q, alternatives: [{ count: 1, cdf: upper }] }).summary;
  close(strong.logFalseOnlyProbability, Math.log(q / 2) - 1173.9080287883098, 2e-12);
  assert.equal(strong.falseOnlyProbability, 0);
});

test("Gaussian CDF grids retain the target that generated them", () => {
  const grids = [gaussianCdf(2, 0.05, 0), gaussianCdf(2, 0.05, 0).slice(),
    JSON.parse(JSON.stringify(gaussianCdf(2, 0.05, 0, { paired: true })))];
  for (const cdf of grids) {
    const alternatives = [{ count: 1, cdf }];
    assert.throws(() => bhLaw({ m: 2, q: 0.5, alternatives }), /target.*match/i);
    close(bhLaw({ m: 2, q: 0.05, alternatives }).summary.reportProbability, 0.05);
  }
});

test("a Gaussian signal uses the first cutoff even below the smallest double", () => {
  // Independent qnorm with log.p, then pnorm after adding the shift.
  const cdf = gaussianCdf(3, 1e-323, 12);
  close(cdf[1], 8.772759505045912e-155, 5e-167);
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
  assert.throws(() => bhLaw({ m: 257, q: 0.1, alternatives: [] }), /256/);
  assert.throws(() => bhLaw({ m: 24, q: 0.1, alternatives:
    Array.from({ length: 18 }, () => ({ count: 1, cdf: bandCdf(24, 4) })),
  }), /Too many combinations of counts below a BH cutoff/);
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

test("expected rejection counts can exceed one", () => {
  const { summary } = bhLaw({ m: 2, q: 1, alternatives: [] });
  assert.equal(summary.reportProbability, 1);
  assert.equal(summary.expectedFalseRejections, 2);
});
