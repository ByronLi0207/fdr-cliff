"use strict";

(function defineEngine(root) {
  const MAX_TESTS = 256;
  const MAX_STATES = 262144;
  const MIN_NORMAL = 2 ** -1022;
  const MASS_SCALE = 2 ** 500;
  const LOG_MASS_SCALE = Math.log(MASS_SCALE);
  const MIN_MANTISSA = 1 / MASS_SCALE;
  const INV_SQRT_TWO_PI = 1 / Math.sqrt(2 * Math.PI);
  const cdfTails = new WeakMap();

  function validateTestCount(m) {
    if (!Number.isInteger(m) || m < 1 || m > MAX_TESTS) {
      throw new RangeError(`Test count must be an integer from 1 to ${MAX_TESTS}.`);
    }
  }

  function validateTarget(q, allowZero = false) {
    if (!Number.isFinite(q) || q < 0 || q > 1 || (!allowZero && q === 0)) {
      throw new RangeError(`The BH target must be in ${allowZero ? "[0, 1]" : "(0, 1]"}.`);
    }
  }

  function validateBand(m, band) {
    if (!Number.isInteger(band) || band < 1 || band > m) {
      throw new RangeError(`The band index must be an integer from 1 to ${m}.`);
    }
  }

  function bhThreshold(q, rank, count) {
    return q * (rank / count);
  }

  function decimalRatio(value) {
    const [decimal, exponent = "0"] = value.toString().split("e");
    const [integer, fraction = ""] = decimal.split(".");
    const digits = BigInt(integer + fraction);
    const power = Number(exponent) - fraction.length;
    return power < 0 ? [digits, 10n ** BigInt(-power)] : [digits * 10n ** BigInt(power), 1n];
  }

  // Express the ratio in units of the smallest double, then round the
  // corresponding significand to nearest, with ties to even.
  function roundedCutoff(numerator, denominator) {
    const ticks = numerator << 1074n;
    const shift = Math.max(0, (ticks / denominator).toString(2).length - 53);
    const unit = denominator << BigInt(shift);
    const remainder = (ticks % unit) * 2n;
    let significand = ticks / unit;
    if (remainder > unit || (remainder === unit && significand % 2n !== 0n)) significand++;
    return Number(significand) * 2 ** (shift - 1074);
  }

  function bandCdf(m, band) {
    validateTestCount(m);
    validateBand(m, band);
    return new Float64Array(m + 1).fill(1, band);
  }

  function attachTails(cdf, tails) {
    cdfTails.set(cdf, tails);
    Object.defineProperty(cdf, "slice", { value: sliceCdf, writable: true, configurable: true });
    return cdf;
  }

  function sliceCdf(start, end) {
    const copy = Float64Array.prototype.slice.call(this, start, end);
    const tails = cdfTails.get(this);
    return tails && copy.length === this.length ? attachTails(copy, tails) : copy;
  }

  // Full typed-array slices retain the tails. Use the explicit pair to
  // keep both tails when serializing or copying by generic array methods.
  function cdfResult(tails, paired) {
    const { lower, upper, scale } = tails;
    if (paired) return { ...tails, lower: Array.from(lower), upper: Array.from(upper) };
    return attachTails(Float64Array.from(lower, value => value / scale), tails);
  }

  function splitBandCdf(m, band, lateFraction, { paired = false } = {}) {
    validateTestCount(m);
    validateBand(m - 1, band);
    if (!Number.isFinite(lateFraction) || lateFraction < 0 || lateFraction > 1) {
      throw new RangeError("The late-band fraction must be in [0, 1].");
    }
    const lower = new Float64Array(m + 1).fill(1, band + 1);
    const upper = new Float64Array(m + 1).fill(1, 0, band);
    lower[band] = 1 - lateFraction;
    upper[band] = lateFraction;
    return cdfResult({ lower, upper, scale: 1 }, paired);
  }

  // P(Z > x) evaluated directly for x >= 0. Near zero, integrate the
  // power series of the Gaussian density. In the tail, use the Mills
  // ratio continued fraction (DLMF 7.9.1 after the normal rescaling).
  function normalTail(x, scaled = false) {
    if (x < 1.5) {
      const scale = -x * x / 2;
      let term = x;
      let sum = x;
      for (let order = 1; ; order++) {
        term *= scale / order;
        const next = sum + term / (2 * order + 1);
        if (sum === next) return (0.5 - INV_SQRT_TWO_PI * sum) * (scaled ? MASS_SCALE : 1);
        sum = next;
      }
    }
    let denominator = x;
    for (let order = 256; order >= 1; order--) {
      denominator = x + order / denominator;
    }
    return Math.exp(-x * x / 2 + (scaled ? LOG_MASS_SCALE : 0)) * (INV_SQRT_TWO_PI / denominator);
  }

  function normalQuantile(p, scaledLowerTail) {
    const tail = scaledLowerTail ? p : Math.min(p, 1 - p);
    let low = 0;
    let high = 40;
    for (let step = 0; step < 60; step++) {
      const mid = (low + high) / 2;
      if (normalTail(mid, scaledLowerTail) > tail) low = mid;
      else high = mid;
    }
    return (scaledLowerTail || p < 0.5 ? -1 : 1) * (low + high) / 2;
  }

  function gaussianCdf(m, q, effect, { paired = false } = {}) {
    validateTestCount(m);
    validateTarget(q);
    if (!Number.isFinite(effect)) throw new RangeError("The Gaussian effect must be finite.");
    const lower = new Float64Array(m + 1);
    const upper = new Float64Array(m + 1);
    upper[0] = MASS_SCALE;
    for (let rank = 1; rank <= m; rank++) {
      const threshold = bhThreshold(q, rank, m);
      if (effect === 0 || threshold === 1) {
        lower[rank] = bhThreshold(q * MASS_SCALE, rank, m);
        upper[rank] = MASS_SCALE - lower[rank];
      } else {
        // Scale the left-tail argument before dividing by m so even q/2
        // at Number.MIN_VALUE reaches the inverse without quantization.
        const scaled = threshold < MIN_NORMAL;
        const argument = scaled ? bhThreshold(q * MASS_SCALE, rank, m) : threshold;
        const location = normalQuantile(argument, scaled) + effect;
        const tail = normalTail(Math.abs(location));
        const scaledTail = tail < MIN_NORMAL ? normalTail(Math.abs(location), true) : tail * MASS_SCALE;
        lower[rank] = Math.max(lower[rank - 1], location < 0 ? scaledTail : MASS_SCALE - scaledTail);
        upper[rank] = Math.min(upper[rank - 1], location < 0 ? MASS_SCALE - scaledTail : scaledTail);
      }
    }
    return cdfResult({ lower, upper, scale: MASS_SCALE, q }, paired);
  }

  function isCdfArray(values, m) {
    return (Array.isArray(values) || values instanceof Float64Array) && values.length === m + 1;
  }

  function resolveCdf(cdf, m, q) {
    const paired = !isCdfArray(cdf, m);
    const table = paired ? cdf : { lower: cdf, scale: 1 };
    if (!table || !isCdfArray(table.lower, m)) {
      throw new RangeError("Every alternative CDF must have m + 1 entries.");
    }
    const { lower, upper, scale } = table;
    if (!Number.isFinite(scale) || scale <= 0 || scale > MASS_SCALE || (paired && !isCdfArray(upper, m))) {
      throw new RangeError("A paired CDF needs two arrays of m + 1 entries and a scale in (0, 2^500].");
    }
    const precise = cdfTails.get(cdf);
    const gridTarget = precise?.q ?? table.q;
    if (gridTarget !== undefined && gridTarget !== q) {
      throw new RangeError("The alternative CDF target must match the BH target.");
    }
    if (q === 1 && (lower[m] !== scale || (upper && upper[m] !== 0))) {
      throw new RangeError("At threshold one the alternative CDF must equal one with zero survival mass.");
    }
    // The first grid entry is F(0), which can include a point mass at zero.
    let previousLower = 0;
    let previousUpper = scale;
    for (let rank = 0; rank <= m; rank++) {
      if (!Number.isFinite(lower[rank]) || lower[rank] < previousLower || lower[rank] > scale) {
        throw new RangeError("Alternative CDF values must be finite, nondecreasing and within their scale.");
      }
      if (upper && (!Number.isFinite(upper[rank]) || upper[rank] > previousUpper || upper[rank] < 0 ||
          Math.abs(lower[rank] / scale + upper[rank] / scale - 1) > 4 * Number.EPSILON)) {
        throw new RangeError("Survival values must be nonincreasing and agree with the CDF.");
      }
      previousLower = lower[rank];
      if (upper) previousUpper = upper[rank];
    }
    return precise && lower.every((value, rank) => value === precise.lower[rank] / precise.scale) ? precise : table;
  }

  function validateGroups(m, q, alternatives) {
    if (!Array.isArray(alternatives)) throw new TypeError("Alternatives must be an array of cohorts.");
    const nullGroup = { count: m };
    const groups = [nullGroup];
    let signals = 0;
    for (const group of alternatives) {
      if (group === null || typeof group !== "object") {
        throw new TypeError("Each alternative cohort must contain a count and a CDF.");
      }
      const { count, cdf } = group;
      if (!Number.isInteger(count) || count < 1 || count > m - signals) {
        throw new RangeError("Alternative counts must be positive integers that sum to at most m.");
      }
      groups.push({ count, cdf: resolveCdf(cdf, m, q) });
      signals += count;
    }
    nullGroup.count -= signals;
    return groups;
  }

  function massVector(size) {
    return { values: new Float64Array(size), blocks: new Uint16Array(size) };
  }

  // Each mass is value * 2^(-500 * block), with a nonzero value at least
  // 2^-500. Products of two such mantissas are normal before rescaling.
  // A gap of two blocks cannot affect the larger mantissa's last bit.
  function addMass({ values, blocks }, index, value, block) {
    if (value === 0) return;
    while (value < MIN_MANTISSA) {
      value *= MASS_SCALE;
      block++;
    }
    const before = values[index];
    const beforeBlock = blocks[index];
    if (before === 0 || block < beforeBlock) {
      values[index] = value + (beforeBlock === block + 1 ? before * MIN_MANTISSA : 0);
      blocks[index] = block;
    } else if (block === beforeBlock) {
      values[index] += value;
    } else if (block === beforeBlock + 1) {
      values[index] += value * MIN_MANTISSA;
    }
  }

  // Round only at the output boundary. Normalize ratios that may exceed
  // one in mantissa units before computing their final binary64 value.
  function roundedMass(value, block) {
    if (value === 0) return 0;
    if (value > 1 && block > 0) {
      value *= MIN_MANTISSA;
      block--;
    }
    return value * MIN_MANTISSA ** block;
  }

  // Repeated Bernoulli convolution keeps each row nonnegative. The two
  // probabilities are supplied scaled, independently of one another.
  function binomialRows(maxCount, retain, remove) {
    const retained = massVector(2);
    for (const [index, probability] of [remove, retain].entries()) {
      if (probability < 1) addMass(retained, index, probability, 1);
      else addMass(retained, index, probability * MIN_MANTISSA, 0);
    }
    const { values: factors, blocks: factorBlocks } = retained;
    const first = massVector(1);
    first.values[0] = 1;
    const rows = [first];
    for (let count = 1; count <= maxCount; count++) {
      const { values, blocks } = rows[count - 1];
      const next = massVector(count + 1);
      for (let kept = 0; kept < count; kept++) {
        addMass(next, kept, values[kept] * factors[0], blocks[kept] + factorBlocks[0]);
        addMass(next, kept + 1, values[kept] * factors[1], blocks[kept] + factorBlocks[1]);
      }
      rows.push(next);
    }
    return rows;
  }

  // An index encodes one active count per cohort in mixed radix. Thinning
  // one cohort changes only that digit, so the group transforms compose.
  function thinCohort(active, stride, count, retain, remove) {
    if (count === 0 || remove === 0) return active;
    const rows = binomialRows(count, retain, remove);
    const { values, blocks } = active;
    const next = massVector(values.length);
    const blockSize = (count + 1) * stride;
    for (let block = 0; block < values.length; block += blockSize) {
      for (let offset = 0; offset < stride; offset++) {
        const base = block + offset;
        for (let from = 0; from <= count; from++) {
          const index = base + from * stride;
          const mass = values[index];
          if (mass === 0) continue;
          const row = rows[from];
          for (let to = 0; to <= from; to++) {
            addMass(next, base + to * stride, mass * row.values[to], blocks[index] + row.blocks[to]);
          }
        }
      }
    }
    return next;
  }

  function scaledRatio(numerator, denominator) {
    return numerator < 1 ? (numerator * MASS_SCALE) / denominator : (numerator / denominator) * MASS_SCALE;
  }

  function nullThinning(q, rank, m) {
    if (rank === m) return [q * MASS_SCALE, (1 - q) * MASS_SCALE];
    // Uniform truncation depends on ranks. Taking a ratio of rounded
    // absolute cutoffs would distort it at subnormal targets.
    return [(rank / (rank + 1)) * MASS_SCALE, MASS_SCALE / (rank + 1)];
  }

  function alternativeThinning({ lower, upper, scale }, rank, m) {
    const next = lower[rank];
    const previous = rank === m ? scale : lower[rank + 1];
    if (previous === 0) return [MASS_SCALE, 0];
    let removed = previous - next;
    if (upper && next >= scale / 2) {
      const previousSurvival = rank === m ? 0 : upper[rank + 1];
      removed = upper[rank] - previousSurvival;
    }
    return [scaledRatio(next, previous), scaledRatio(removed, previous)];
  }

  function summarize(joint) {
    const tally = massVector(6);
    const report = 0;
    const truth = 1;
    const falseOnly = 2;
    const fdr = 3;
    const trueCount = 4;
    const falseCount = 5;
    for (const { rejections, falseRejections, mass, block } of joint) {
      if (rejections === 0) continue;
      const trueRejections = rejections - falseRejections;
      addMass(tally, trueRejections > 0 ? truth : falseOnly, mass, block);
      addMass(tally, fdr, (falseRejections / rejections) * mass, block);
      addMass(tally, trueCount, trueRejections * mass, block);
      addMass(tally, falseCount, falseRejections * mass, block);
    }
    const { values, blocks } = tally;
    addMass(tally, report, values[truth], blocks[truth]);
    addMass(tally, report, values[falseOnly], blocks[falseOnly]);
    const probability = index => Math.min(1, roundedMass(values[index], blocks[index]));
    const conditional = index => values[report] === 0 ? null :
      roundedMass(values[index] / values[report], blocks[index] - blocks[report]);
    return {
      reportProbability: probability(report),
      trueDiscoveryProbability: probability(truth),
      falseOnlyProbability: probability(falseOnly),
      falseOnlyGivenReport: conditional(falseOnly),
      fdr: probability(fdr),
      pfdr: conditional(fdr),
      expectedTrueRejections: roundedMass(values[trueCount], blocks[trueCount]),
      expectedFalseRejections: roundedMass(values[falseCount], blocks[falseCount]),
    };
  }

  // Groups are independent. Each alternative CDF is indexed by the rank
  // of the BH threshold, starting at zero. The implicit null group is uniform.
  // The joint output lists occupied (R, V) cells in descending order of R.
  function bhLaw({ m, q, alternatives }) {
    validateTestCount(m);
    validateTarget(q);
    const groups = validateGroups(m, q, alternatives);
    const nulls = groups[0].count;
    let stateCount = 1;
    const strides = groups.map(({ count }) => {
      const stride = stateCount;
      stateCount *= count + 1;
      if (stateCount > MAX_STATES) {
        throw new RangeError(`The cohort counts exceed the ${MAX_STATES}-state budget.`);
      }
      return stride;
    });
    const totals = Uint16Array.from({ length: stateCount }, (_, state) => {
      let total = 0;
      for (let group = 0; group < groups.length; group++) {
        total += Math.floor(state / strides[group]) % (groups[group].count + 1);
      }
      return total;
    });

    let active = massVector(stateCount);
    active.values[stateCount - 1] = 1;
    const joint = [];
    for (let rank = m; rank >= 1; rank--) {
      for (let group = 0; group < groups.length; group++) {
        const { count, cdf } = groups[group];
        const [retain, remove] = group === 0 ? nullThinning(q, rank, m) : alternativeThinning(cdf, rank, m);
        active = thinCohort(active, strides[group], count, retain, remove);
      }
      const hits = massVector(Math.min(rank, nulls) + 1);
      for (let state = 0; state < stateCount; state++) {
        const mass = active.values[state];
        if (mass > 0 && totals[state] >= rank) {
          // A prior rank would already have absorbed a state with more than
          // rank active values. The active null count is therefore V at R=rank.
          const falseRejections = state % (nulls + 1);
          addMass(hits, falseRejections, mass, active.blocks[state]);
          active.values[state] = 0;
        }
      }
      for (let falseRejections = 0; falseRejections < hits.values.length; falseRejections++) {
        const mass = hits.values[falseRejections];
        if (mass > 0) joint.push({ rejections: rank, falseRejections, mass, block: hits.blocks[falseRejections] });
      }
    }
    const summary = summarize(joint);
    if (active.values[0] > 0) {
      joint.push({ rejections: 0, falseRejections: 0, mass: active.values[0], block: active.blocks[0] });
    }
    const rounded = joint.map(({ rejections, falseRejections, mass, block }) => ({
      rejections, falseRejections, mass: roundedMass(mass, block),
    }));
    return { joint: rounded.filter(cell => cell.mass > 0), summary };
  }

  // The ascending scan is sufficient for the event that some rank crosses.
  // Its first crossing has no role in determining the actual rejection count.
  function firstCrossingReportProbability({ m, q, bands }) {
    validateTestCount(m);
    validateTarget(q);
    if (!Array.isArray(bands) || bands.length > m) {
      throw new RangeError("The array of signal bands must contain at most m entries.");
    }
    const newSignals = new Uint16Array(m + 1);
    for (const band of bands) {
      validateBand(m, band);
      newSignals[band]++;
    }
    const nulls = m - bands.length;
    const width = q * MASS_SCALE / m;
    let survivors = massVector(nulls + 1);
    survivors.values[0] = 1;
    let earlySignals = 0;
    const crossing = massVector(1);
    for (let rank = 1; rank <= m; rank++) {
      earlySignals += newSignals[rank];
      const entry = rank === m && q === 1 ? MASS_SCALE :
        Math.min(MASS_SCALE, width / (1 - bhThreshold(q, rank - 1, m)));
      const rows = binomialRows(nulls, entry, MASS_SCALE - entry);
      const next = massVector(nulls + 1);
      for (let before = 0; before <= nulls; before++) {
        if (survivors.values[before] === 0) continue;
        const row = rows[nulls - before];
        for (let added = 0; added < row.values.length; added++) {
          const total = before + added;
          const mass = survivors.values[before] * row.values[added];
          const block = survivors.blocks[before] + row.blocks[added];
          if (total + earlySignals >= rank) addMass(crossing, 0, mass, block);
          else addMass(next, total, mass, block);
        }
      }
      survivors = next;
    }
    return Math.min(1, roundedMass(crossing.values[0], crossing.blocks[0]));
  }

  function bhOutcome(pvalues, q) {
    if (!(Array.isArray(pvalues) || pvalues instanceof Float64Array)) {
      throw new TypeError("p-values must be an array.");
    }
    validateTestCount(pvalues.length);
    validateTarget(q, true);
    const ordered = Array.from(pvalues, (value, index) => ({ value, index }));
    if (!ordered.every(({ value }) => Number.isFinite(value) && value >= 0 && value <= 1)) {
      throw new RangeError("Every p-value must be finite and in [0, 1].");
    }
    ordered.sort((left, right) => left.value - right.value);
    const [target, scale] = decimalRatio(q);
    const denominator = scale * BigInt(ordered.length);
    for (let rank = ordered.length; rank >= 1; rank--) {
      const numerator = target * BigInt(rank);
      const cutoff = roundedCutoff(numerator, denominator);
      const { value } = ordered[rank - 1];
      if (value > cutoff) continue;
      if (value === cutoff) {
        // A displayed equality may hide a true inequality, especially at
        // the smallest floats. Compare those round-trip decimals exactly.
        const [p, pScale] = decimalRatio(value);
        if (p * denominator > numerator * pScale) continue;
      }
      // Keep the exact decision available when the display cutoff rounds up.
      const rejectedIndices = ordered.slice(0, rank).map(({ index }) => index).sort((a, b) => a - b);
      return { rejections: rank, cutoff, rejectedIndices };
    }
    return { rejections: 0, cutoff: 0, rejectedIndices: [] };
  }

  const api = Object.freeze({
    bandCdf, bhLaw, bhOutcome, firstCrossingReportProbability, gaussianCdf, splitBandCdf,
  });
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.FalseDiscoveryCliff = api;
})(globalThis);
