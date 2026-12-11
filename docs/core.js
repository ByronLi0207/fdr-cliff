"use strict";

(function defineEngine(root) {
  const MAX_TESTS = 256;
  const MAX_STATES = 262144;
  const MIN_NORMAL = 2 ** -1022;
  const MASS_SCALE_BITS = 500n;
  const MASS_SCALE = 2 ** Number(MASS_SCALE_BITS);
  const LOG_MASS_SCALE = Math.log(MASS_SCALE);
  const MIN_TAIL_LOG = -Number.MAX_VALUE / (MAX_TESTS + 1);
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

  function decimalRatio(value) {
    const [decimal, exponent = "0"] = value.toString().split(/e/i);
    const [integer, fraction = ""] = decimal.split(".");
    const digits = BigInt(integer + fraction);
    if (digits === 0n) return [0n, 1n];
    const power = Number(exponent) - fraction.length;
    return power < 0 ? [digits, 10n ** BigInt(-power)] : [digits * 10n ** BigInt(power), 1n];
  }

  // Express the ratio in units of the smallest double, then round the
  // corresponding significand to nearest, with ties to even.
  function roundedRatio(numerator, denominator) {
    const ticks = numerator << 1074n;
    const shift = Math.max(0, (ticks / denominator).toString(2).length - 53);
    const unit = denominator << BigInt(shift);
    const remainder = (ticks % unit) * 2n;
    let significand = ticks / unit;
    if (remainder > unit || (remainder === unit && significand % 2n !== 0n)) significand++;
    return Number(significand) * 2 ** (shift - 1074);
  }

  function scaledProbabilityPair(numerator, denominator) {
    return [roundedRatio(numerator << MASS_SCALE_BITS, denominator),
      roundedRatio((denominator - numerator) << MASS_SCALE_BITS, denominator)];
  }

  function decimalAdmitted(value, numerator, denominator) {
    const [p, scale] = decimalRatio(value);
    return p * denominator <= numerator * scale;
  }

  // Evaluate an atomic CDF by comparing its machine-value atoms with
  // these cutoffs. The nearest double can round above the exact rank cutoff.
  function bhCutoffs(m, q) {
    validateTestCount(m);
    validateTarget(q, true);
    const [target, scale] = decimalRatio(q);
    const denominator = scale * BigInt(m);
    const result = new Float64Array(m + 1);
    const bits = new DataView(new ArrayBuffer(8));
    for (let rank = 1; rank <= m; rank++) {
      const numerator = target * BigInt(rank);
      const cutoff = roundedRatio(numerator, denominator);
      if (decimalAdmitted(cutoff, numerator, denominator)) {
        result[rank] = cutoff;
      } else {
        bits.setFloat64(0, cutoff);
        bits.setBigUint64(0, bits.getBigUint64(0) - 1n);
        result[rank] = bits.getFloat64(0);
      }
    }
    return result;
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
    return Math.exp(-x * x / 2 + (scaled ? LOG_MASS_SCALE : 0)) *
      (INV_SQRT_TWO_PI / normalTailDenominator(x));
  }

  function normalTailDenominator(x) {
    let denominator = x;
    for (let order = 256; order >= 1; order--) {
      denominator = x + order / denominator;
    }
    return denominator;
  }

  function normalLogTail(x) {
    const log = -((x / Math.SQRT2) ** 2) + Math.log(INV_SQRT_TWO_PI) - Math.log(normalTailDenominator(x));
    // Keep positive support even for shifts whose squared size exceeds
    // the range of a binary64 log. Reserve space for products of m tails.
    return Math.max(MIN_TAIL_LOG, log);
  }

  function normalQuantile(tail, upperTail, scaled) {
    let low = 0;
    let high = 40;
    for (let step = 0; step < 60; step++) {
      const mid = (low + high) / 2;
      if (normalTail(mid, scaled) > tail) low = mid;
      else high = mid;
    }
    return (upperTail ? 1 : -1) * (low + high) / 2;
  }

  function gaussianCdf(m, q, effect, { paired = false } = {}) {
    validateTestCount(m);
    validateTarget(q);
    if (!Number.isFinite(effect)) throw new RangeError("The Gaussian effect must be finite.");
    const lower = new Float64Array(m + 1);
    const upper = new Float64Array(m + 1);
    const [target, scale] = decimalRatio(q);
    const denominator = scale * BigInt(m);
    let logTails;
    upper[0] = MASS_SCALE;
    for (let rank = 1; rank <= m; rank++) {
      const numerator = target * BigInt(rank);
      const complement = denominator - numerator;
      if (effect === 0 || complement === 0n) {
        [lower[rank], upper[rank]] = scaledProbabilityPair(numerator, denominator);
      } else {
        // Reflect the exact decimal-rational threshold before rounding.
        // A subnormal tail is scaled before converting to binary64.
        const upperTail = complement < numerator;
        const tailNumerator = upperTail ? complement : numerator;
        const probability = roundedRatio(tailNumerator, denominator);
        const scaled = probability < MIN_NORMAL;
        const argument = scaled ? roundedRatio(tailNumerator << MASS_SCALE_BITS, denominator) : probability;
        const location = normalQuantile(argument, upperTail, scaled) + effect;
        const tail = normalTail(Math.abs(location));
        let scaledTail = tail < MIN_NORMAL ? normalTail(Math.abs(location), true) : tail * MASS_SCALE;
        if (scaledTail < MIN_NORMAL) {
          logTails ??= { lower: Array(m + 1).fill(null), upper: Array(m + 1).fill(null) };
          logTails[location < 0 ? "lower" : "upper"][rank] = normalLogTail(Math.abs(location));
          scaledTail = 0;
        }
        lower[rank] = Math.max(lower[rank - 1], location < 0 ? scaledTail : MASS_SCALE - scaledTail);
        upper[rank] = Math.min(upper[rank - 1], location < 0 ? MASS_SCALE - scaledTail : scaledTail);
      }
    }
    const tails = { lower, upper, scale: MASS_SCALE, q };
    if (logTails) tails.logTails = logTails;
    return cdfResult(tails, paired);
  }

  function isCdfArray(values, m) {
    return (Array.isArray(values) || values instanceof Float64Array) && values.length === m + 1;
  }

  function logEntry(values, marks, rank, scale) {
    return marks?.[rank] ?? (Math.log(values[rank]) - Math.log(scale));
  }

  function validateLogTails({ lower, upper, scale, logTails }, m, q) {
    if (!logTails || !upper || !Array.isArray(logTails.lower) || !Array.isArray(logTails.upper) ||
        logTails.lower.length !== m + 1 || logTails.upper.length !== m + 1) {
      throw new RangeError("Extended CDF tails need two log arrays of m + 1 entries.");
    }
    for (const [values, marks, direction] of [[lower, logTails.lower, 1], [upper, logTails.upper, -1]]) {
      let previous = direction === 1 ? -Infinity : 0;
      for (let rank = 0; rank <= m; rank++) {
        const log = marks[rank];
        if (log !== null && (!Number.isFinite(log) || log < MIN_TAIL_LOG ||
            Math.exp(log) > 0 || values[rank] !== 0 || (q === 1 && rank === m))) {
          throw new RangeError("Log CDF entries must mark positive tails that round to zero.");
        }
        const current = logEntry(values, marks, rank, scale);
        if (direction * current < direction * previous) {
          throw new RangeError("Extended CDF tails must agree with the grid's ordering.");
        }
        previous = current;
      }
    }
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
    if (table.logTails !== undefined) validateLogTails(table, m, q);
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
    return { values: new Float64Array(size), blocks: new Float64Array(size) };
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

  function massFromLog(log) {
    if (log === -Infinity) return [0, 0];
    const magnitude = -Math.min(log, 0);
    const block = Math.floor(magnitude / LOG_MASS_SCALE);
    const residual = Number.isSafeInteger(block) ? magnitude - block * LOG_MASS_SCALE : magnitude % LOG_MASS_SCALE;
    return [Math.exp(-residual), block];
  }

  // Repeated Bernoulli convolution keeps each row nonnegative. The two
  // probabilities are supplied scaled, independently of one another.
  function binomialRows(maxCount, retain, remove, retainBlock = 1, removeBlock = 1) {
    const retained = massVector(2);
    for (const [index, probability, block] of [[0, remove, removeBlock], [1, retain, retainBlock]]) {
      if (probability >= 1 && block > 0) addMass(retained, index, probability * MIN_MANTISSA, block - 1);
      else addMass(retained, index, probability, block);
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
  function thinCohort(active, stride, count, totals, rank, retain, remove, retainBlock, removeBlock) {
    if (count === 0 || remove === 0) return active;
    const rows = binomialRows(count, retain, remove, retainBlock, removeBlock);
    const { values, blocks } = active;
    const next = massVector(values.length);
    const width = count + 1;
    const blockSize = width * stride;

    // Store binomial weights by destination so each dot product reads one
    // contiguous column. Collect live source counts once for each stride line.
    const columns = massVector(width * width);
    const commonWeightBlocks = new Float64Array(width).fill(-1);
    for (let to = 0; to < width; to++) {
      let commonBlock = -1;
      let uniform = true;
      for (let from = to; from < width; from++) {
        const index = to * width + from;
        const { values: rowValues, blocks: rowBlocks } = rows[from];
        const value = rowValues[to];
        const block = rowBlocks[to];
        columns.values[index] = value;
        columns.blocks[index] = block;
        if (value > 0) {
          if (commonBlock < 0) commonBlock = block;
          else if (commonBlock !== block) uniform = false;
        }
      }
      if (uniform) commonWeightBlocks[to] = commonBlock;
    }
    const sourceCounts = new Uint16Array(width);
    const { values: sourceValues, blocks: sourceBlocks } = massVector(width);
    const accumulator = massVector(1);
    const { values: outputValues, blocks: outputBlocks } = next;
    const { values: weights, blocks: weightBlocks } = columns;
    for (let block = 0; block < values.length; block += blockSize) {
      for (let offset = 0; offset < stride; offset++) {
        const base = block + offset;
        // A state with more than rank active values would have crossed at
        // an earlier (larger) rank. Thinning only decreases those counts.
        const limit = Math.min(count, rank - totals[base]);
        let size = 0;
        let sourceBlock = -1;
        let uniform = true;
        for (let from = 0; from <= limit; from++) {
          const index = base + from * stride;
          const mass = values[index];
          if (mass === 0) continue;
          sourceCounts[size] = from;
          sourceValues[size] = mass;
          sourceBlocks[size] = blocks[index];
          if (sourceBlock < 0) sourceBlock = blocks[index];
          else if (sourceBlock !== blocks[index]) uniform = false;
          size++;
        }
        if (size === 0) continue;

        let first = 0;
        const last = sourceCounts[size - 1];
        for (let to = 0; to <= last; to++) {
          while (sourceCounts[first] < to) first++;
          const column = to * width;
          const index = base + to * stride;
          const weightBlock = commonWeightBlocks[to];
          const productBlock = sourceBlock + weightBlock;
          if (uniform && weightBlock >= 0 && productBlock < Number.MAX_SAFE_INTEGER) {
            // Products of nonzero mantissas are normal and a shared
            // power-of-two scale preserves every addition in source order.
            let sum = 0;
            for (let i = first; i < size; i++) sum += sourceValues[i] * weights[column + sourceCounts[i]];
            addMass(next, index, sum, productBlock);
          } else {
            accumulator.values[0] = 0;
            for (let i = first; i < size; i++) {
              const weightIndex = column + sourceCounts[i];
              addMass(accumulator, 0, sourceValues[i] * weights[weightIndex],
                sourceBlocks[i] + weightBlocks[weightIndex]);
            }
            outputValues[index] = accumulator.values[0];
            outputBlocks[index] = accumulator.blocks[0];
          }
        }
      }
    }
    return next;
  }

  function scaledRatio(numerator, denominator) {
    return numerator < 1 ? (numerator * MASS_SCALE) / denominator : (numerator / denominator) * MASS_SCALE;
  }

  function nullThinning(targetPair, rank, m) {
    if (rank === m) return targetPair;
    // Uniform truncation depends on ranks. Taking a ratio of rounded
    // absolute cutoffs would distort it at subnormal targets.
    return [(rank / (rank + 1)) * MASS_SCALE, MASS_SCALE / (rank + 1)];
  }

  function alternativeThinning({ lower, upper, scale, logTails }, rank, m) {
    const next = lower[rank];
    const previous = rank === m ? scale : lower[rank + 1];
    if (logTails?.lower[rank] != null || logTails?.lower[rank + 1] != null) {
      const logNext = logEntry(lower, logTails.lower, rank, scale);
      const logPrevious = rank === m ? 0 : logEntry(lower, logTails.lower, rank + 1, scale);
      const logRate = Math.min(0, logNext - logPrevious);
      const [retain, block] = massFromLog(logRate);
      return [retain, -Math.expm1(logRate) * MASS_SCALE, block, 1];
    }
    if (previous === 0) return [MASS_SCALE, 0];
    let removed = previous - next;
    if (upper && next >= scale / 2) {
      if (logTails?.upper[rank] != null || logTails?.upper[rank + 1] != null) {
        const logSurvival = logEntry(upper, logTails.upper, rank, scale);
        const logPrevious = rank === m ? -Infinity : logEntry(upper, logTails.upper, rank + 1, scale);
        const logRemoved = logSurvival + Math.log(-Math.expm1(logPrevious - logSurvival));
        const [remove, block] = massFromLog(logRemoved - (Math.log(previous) - Math.log(scale)));
        return [scaledRatio(next, previous), remove, 1, block];
      }
      const previousSurvival = rank === m ? 0 : upper[rank + 1];
      removed = upper[rank] - previousSurvival;
    }
    return [scaledRatio(next, previous), scaledRatio(removed, previous)];
  }

  function summarize(joint, reportCertain) {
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
    const trueDiscoveryCertain = reportCertain && values[falseOnly] === 0;
    const probability = index => Math.min(1, roundedMass(values[index], blocks[index]));
    const logProbability = index => values[index] === 0 ? null :
      Math.min(0, Math.log(values[index]) - blocks[index] * LOG_MASS_SCALE);
    const conditional = index => values[report] === 0 ? null :
      roundedMass(values[index] / values[report], blocks[index] - blocks[report]);
    return {
      reportProbability: reportCertain ? 1 : probability(report),
      logReportProbability: reportCertain ? 0 : logProbability(report),
      trueDiscoveryProbability: trueDiscoveryCertain ? 1 : probability(truth),
      logTrueDiscoveryProbability: trueDiscoveryCertain ? 0 : logProbability(truth),
      falseOnlyProbability: probability(falseOnly),
      logFalseOnlyProbability: logProbability(falseOnly),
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
    const [target, scale] = decimalRatio(q);
    const nullTarget = scaledProbabilityPair(target, scale);
    let stateCount = 1;
    const strides = groups.map(({ count }) => {
      const stride = stateCount;
      stateCount *= count + 1;
      if (stateCount > MAX_STATES) {
        throw new RangeError("Too many combinations of counts below a BH cutoff for an exact calculation. Try fewer tests or fewer groups with distinct p-value distributions.");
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
        const transition = group === 0 ? nullThinning(nullTarget, rank, m) : alternativeThinning(cdf, rank, m);
        active = thinCohort(active, strides[group], count, totals, rank, ...transition);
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
    // Check the unrounded empty-screen mass so summation error cannot hide certainty.
    const summary = summarize(joint, active.values[0] === 0);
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
    const [target, scale] = decimalRatio(q);
    const denominator = scale * BigInt(m);
    let survivors = massVector(nulls + 1);
    survivors.values[0] = 1;
    let earlySignals = 0;
    const crossing = massVector(1);
    for (let rank = 1; rank <= m; rank++) {
      earlySignals += newSignals[rank];
      // Given a null above the preceding threshold, its entry probability
      // is q / (m - (rank - 1)q).
      const remaining = denominator - BigInt(rank - 1) * target;
      const rows = binomialRows(nulls, ...scaledProbabilityPair(target, remaining));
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
    if (survivors.values.every(mass => mass === 0)) return 1;
    return Math.min(1, roundedMass(crossing.values[0], crossing.blocks[0]));
  }

  function validatePvalueArray(pvalues) {
    if (!(Array.isArray(pvalues) || pvalues instanceof Float64Array)) {
      throw new TypeError("p-values must be an array.");
    }
  }

  function orderPvalues(pvalues) {
    const ordered = Array.from(pvalues, (value, index) => ({ value, index }));
    if (!ordered.every(({ value }) => Number.isFinite(value) && value >= 0 && value <= 1)) {
      throw new RangeError("Every p-value must be finite and in [0, 1].");
    }
    ordered.sort((left, right) => left.value - right.value);
    return ordered;
  }

  function bhOutcome(pvalues, q) {
    validatePvalueArray(pvalues);
    validateTestCount(pvalues.length);
    validateTarget(q, true);
    const ordered = orderPvalues(pvalues);
    const [target, scale] = decimalRatio(q);
    const denominator = scale * BigInt(ordered.length);
    for (let rank = ordered.length; rank >= 1; rank--) {
      const numerator = target * BigInt(rank);
      const cutoff = roundedRatio(numerator, denominator);
      const { value } = ordered[rank - 1];
      if (value > cutoff) continue;
      if (value === cutoff) {
        // A displayed equality may hide a true inequality, especially at
        // the smallest floats. Compare those round-trip decimals exactly.
        if (!decimalAdmitted(value, numerator, denominator)) continue;
      }
      // Keep the exact decision available when the display cutoff rounds up.
      const rejectedIndices = ordered.slice(0, rank).map(({ index }) => index).sort((a, b) => a - b);
      return { rejections: rank, cutoff, rejectedIndices };
    }
    return { rejections: 0, cutoff: 0, rejectedIndices: [] };
  }

  function bhAdjust(pvalues, q) {
    validatePvalueArray(pvalues);
    validateTarget(q, true);
    const ordered = orderPvalues(pvalues).map(({ value, index }) => ({ ratio: decimalRatio(value), index }));
    return adjustRatios(ordered, decimalRatio(q));
  }

  function bhAdjustDecimals(pvalues, q) {
    // The CSV reader validates the source decimals before passing them here.
    const ordered = pvalues.map((value, index) => ({ ratio: decimalRatio(value), index }));
    ordered.sort(({ ratio: [left, leftScale] }, { ratio: [right, rightScale] }) => {
      const difference = left * rightScale - right * leftScale;
      return difference < 0n ? -1 : Number(difference > 0n);
    });
    return adjustRatios(ordered, decimalRatio(q));
  }

  function adjustRatios(ordered, [target, targetScale]) {
    const count = BigInt(ordered.length);
    const results = new Array(ordered.length);
    let numerator = 1n;
    let denominator = 1n;
    let adjusted = 1;
    let rejected = target === targetScale;
    for (let rank = ordered.length; rank >= 1; rank--) {
      const { ratio: [p, scale], index } = ordered[rank - 1];
      const candidate = p * count;
      const candidateScale = scale * BigInt(rank);
      // Keep the running minimum of m * p / rank. Compare before display rounding.
      if (candidate * denominator < numerator * candidateScale) {
        numerator = candidate;
        denominator = candidateScale;
        adjusted = roundedRatio(numerator, denominator);
        rejected = numerator * targetScale <= target * denominator;
      }
      results[index] = { adjusted, rejected };
    }
    return results;
  }

  const api = Object.freeze({
    bandCdf, bhAdjust, bhCutoffs, bhLaw, bhOutcome, firstCrossingReportProbability, gaussianCdf, splitBandCdf,
  });
  if (typeof module === "object" && module.exports) module.exports = Object.freeze({ ...api, bhAdjustDecimals, decimalRatio });
  else root.FalseDiscoveryCliff = api;
})(globalThis);
