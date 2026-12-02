"use strict";

(function defineEngine(root) {
  const MAX_TESTS = 256;
  const MAX_STATES = 262144;
  const MIN_NORMAL = 2 ** -1022;
  const MASS_SCALE = 2 ** 512;
  const LOG_MASS_SCALE = Math.log(MASS_SCALE);
  const RARE_TRANSITION = MIN_NORMAL * MASS_SCALE;
  const INV_SQRT_TWO_PI = 1 / Math.sqrt(2 * Math.PI);
  const gaussianTails = new WeakMap();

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

  function bandCdf(m, band) {
    validateTestCount(m);
    validateBand(m, band);
    return new Float64Array(m + 1).fill(1, band);
  }

  function splitBandCdf(m, band, lateFraction) {
    validateTestCount(m);
    validateBand(m - 1, band);
    if (!Number.isFinite(lateFraction) || lateFraction < 0 || lateFraction > 1) {
      throw new RangeError("The late-band fraction must be in [0, 1].");
    }
    const cdf = new Float64Array(m + 1).fill(1, band + 1);
    cdf[band] = 1 - lateFraction;
    return cdf;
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

  function gaussianCdf(m, q, effect) {
    validateTestCount(m);
    validateTarget(q);
    if (!Number.isFinite(effect)) throw new RangeError("The Gaussian effect must be finite.");
    const cdf = new Float64Array(m + 1);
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
      cdf[rank] = lower[rank] / MASS_SCALE;
    }
    gaussianTails.set(cdf, { lower, upper });
    return cdf;
  }

  function validateGroups(m, q, alternatives) {
    if (!Array.isArray(alternatives)) throw new TypeError("Alternatives must be an array of cohorts.");
    let signals = 0;
    for (const group of alternatives) {
      if (group === null || typeof group !== "object") {
        throw new TypeError("Each alternative cohort must contain a count and a CDF.");
      }
      const { count, cdf } = group;
      if (!Number.isInteger(count) || count < 1 || count > m - signals) {
        throw new RangeError("Alternative counts must be positive integers that sum to at most m.");
      }
      if (!(Array.isArray(cdf) || cdf instanceof Float64Array) || cdf.length !== m + 1) {
        throw new RangeError("Every alternative CDF must have m + 1 entries.");
      }
      if (cdf[0] !== 0 || (q === 1 && cdf[m] !== 1)) {
        throw new RangeError("Every alternative CDF must start at zero and equal one at threshold one.");
      }
      for (let rank = 1; rank <= m; rank++) {
        if (!Number.isFinite(cdf[rank]) || cdf[rank] < cdf[rank - 1] || cdf[rank] > 1) {
          throw new RangeError("Alternative CDF values must be finite, nondecreasing and in [0, 1].");
        }
      }
      signals += count;
    }
    return [{ count: m - signals }, ...alternatives];
  }

  // Repeated Bernoulli convolution keeps each row nonnegative and works
  // without dividing by either the retained or removed probability.
  function binomialRows(maxCount, retain, remove) {
    const rows = [Float64Array.of(1)];
    for (let count = 1; count <= maxCount; count++) {
      const previous = rows[count - 1];
      const next = new Float64Array(count + 1);
      for (let kept = 0; kept < count; kept++) {
        next[kept] += previous[kept] * remove;
        next[kept + 1] += previous[kept] * retain;
      }
      rows.push(next);
    }
    return rows;
  }

  // An index encodes one active count per cohort in mixed radix. Thinning
  // one cohort changes only that digit, so the group transforms compose.
  function thinCohort(active, stride, count, retain, remove) {
    if (count === 0 || remove === 0) return active;
    const rareRetention = retain < RARE_TRANSITION;
    const rare = rareRetention || remove < RARE_TRANSITION;
    const rows = rare ? null : binomialRows(count, retain / MASS_SCALE, remove / MASS_SCALE);
    const next = new Float64Array(active.length);
    const blockSize = (count + 1) * stride;
    for (let block = 0; block < active.length; block += blockSize) {
      for (let offset = 0; offset < stride; offset++) {
        const base = block + offset;
        for (let from = 0; from <= count; from++) {
          const mass = active[base + from * stride];
          if (mass === 0) continue;
          if (rows) {
            for (let to = 0; to <= from; to++) {
              next[base + to * stride] += mass * rows[from][to];
            }
          } else {
            // At subnormal transition probabilities the common outcome
            // rounds to one. Two rare outcomes underflow even after scaling.
            next[base + (rareRetention ? 0 : from) * stride] += mass;
            if (from > 0) {
              const distance = rareRetention ? 1 : from - 1;
              const tail = rareRetention ? retain : remove;
              next[base + distance * stride] += mass * from * tail / MASS_SCALE;
            }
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

  function alternativeThinning(cdf, rank, m) {
    const tails = gaussianTails.get(cdf);
    // Reuse extra precision only at ranks that still match the returned CDF.
    const matches = index => tails && cdf[index] === tails.lower[index] / MASS_SCALE;
    const next = matches(rank) ? tails.lower[rank] : cdf[rank] * MASS_SCALE;
    const previous = rank === m ? MASS_SCALE :
      (matches(rank + 1) ? tails.lower[rank + 1] : cdf[rank + 1] * MASS_SCALE);
    if (previous === 0) return [MASS_SCALE, 0];
    let removed = previous - next;
    if (next >= MASS_SCALE / 2 && matches(rank) && (rank === m || matches(rank + 1))) {
      const previousSurvival = rank === m ? 0 : tails.upper[rank + 1];
      removed = tails.upper[rank] - previousSurvival;
    }
    return [scaledRatio(next, previous), scaledRatio(removed, previous)];
  }

  function summarize(joint) {
    let trueDiscoveryProbability = 0;
    let falseOnlyProbability = 0;
    let fdr = 0;
    let expectedTrueRejections = 0;
    let expectedFalseRejections = 0;
    for (const { rejections, falseRejections, mass } of joint) {
      if (rejections === 0) continue;
      const trueRejections = rejections - falseRejections;
      if (trueRejections > 0) trueDiscoveryProbability += mass;
      else falseOnlyProbability += mass;
      fdr += (falseRejections / rejections) * mass;
      expectedTrueRejections += trueRejections * mass;
      expectedFalseRejections += falseRejections * mass;
    }
    const positiveMass = trueDiscoveryProbability + falseOnlyProbability;
    return {
      reportProbability: Math.min(1, positiveMass / MASS_SCALE),
      trueDiscoveryProbability: Math.min(1, trueDiscoveryProbability / MASS_SCALE),
      falseOnlyProbability: Math.min(1, falseOnlyProbability / MASS_SCALE),
      falseOnlyGivenReport: positiveMass === 0 ? null : falseOnlyProbability / positiveMass,
      fdr: Math.min(1, fdr / MASS_SCALE),
      pfdr: positiveMass === 0 ? null : fdr / positiveMass,
      expectedTrueRejections: expectedTrueRejections / MASS_SCALE,
      expectedFalseRejections: expectedFalseRejections / MASS_SCALE,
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

    let active = new Float64Array(stateCount);
    // A binary power keeps the conditional ratios available when their
    // numerator and denominator would round to zero at different rates.
    active[stateCount - 1] = MASS_SCALE;
    const joint = [];
    for (let rank = m; rank >= 1; rank--) {
      for (let group = 0; group < groups.length; group++) {
        const { count, cdf } = groups[group];
        const [retain, remove] = group === 0 ? nullThinning(q, rank, m) : alternativeThinning(cdf, rank, m);
        active = thinCohort(active, strides[group], count, retain, remove);
      }
      const hits = new Float64Array(Math.min(rank, nulls) + 1);
      for (let state = 0; state < stateCount; state++) {
        const mass = active[state];
        if (mass > 0 && totals[state] >= rank) {
          // A prior rank would already have absorbed a state with more than
          // rank active values. The active null count is therefore V at R=rank.
          const falseRejections = state % (nulls + 1);
          hits[falseRejections] += mass;
          active[state] = 0;
        }
      }
      for (let falseRejections = 0; falseRejections < hits.length; falseRejections++) {
        const mass = hits[falseRejections];
        if (mass > 0) joint.push({ rejections: rank, falseRejections, mass });
      }
    }
    if (active[0] > 0) joint.push({ rejections: 0, falseRejections: 0, mass: active[0] });
    const summary = summarize(joint);
    for (const cell of joint) cell.mass /= MASS_SCALE;
    return { joint: joint.filter(cell => cell.mass > 0), summary };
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
    if (q < MIN_NORMAL * m) {
      let signals = 0;
      let singleNullRank = 0;
      for (let rank = 1; rank <= m; rank++) {
        signals += newSignals[rank];
        if (signals >= rank) return 1;
        if (signals + 1 >= rank) singleNullRank = rank;
      }
      // With one null below q, the qualifying null interval ends at the
      // last eligible cutoff. Two such nulls have unrepresentable mass.
      return q * (nulls * singleNullRank / m);
    }
    const width = q / m;
    let survivors = new Float64Array(nulls + 1);
    survivors[0] = 1;
    let earlySignals = 0;
    let crossing = 0;
    for (let rank = 1; rank <= m; rank++) {
      earlySignals += newSignals[rank];
      const entry = rank === m && q === 1 ? 1 : Math.min(1, width / (1 - bhThreshold(q, rank - 1, m)));
      const rows = binomialRows(nulls, entry, 1 - entry);
      const next = new Float64Array(nulls + 1);
      for (let before = 0; before <= nulls; before++) {
        if (survivors[before] === 0) continue;
        const row = rows[nulls - before];
        for (let added = 0; added < row.length; added++) {
          const total = before + added;
          const mass = survivors[before] * row[added];
          if (total + earlySignals >= rank) crossing += mass;
          else next[total] += mass;
        }
      }
      survivors = next;
    }
    return Math.min(1, crossing);
  }

  function bhOutcome(pvalues, q) {
    if (!(Array.isArray(pvalues) || pvalues instanceof Float64Array)) {
      throw new TypeError("p-values must be an array.");
    }
    validateTestCount(pvalues.length);
    validateTarget(q, true);
    const ordered = Array.from(pvalues);
    if (!ordered.every(p => Number.isFinite(p) && p >= 0 && p <= 1)) {
      throw new RangeError("Every p-value must be finite and in [0, 1].");
    }
    ordered.sort((left, right) => left - right);
    for (let rank = ordered.length; rank >= 1; rank--) {
      const cutoff = bhThreshold(q, rank, ordered.length);
      if (ordered[rank - 1] <= cutoff) return { rejections: rank, cutoff };
    }
    return { rejections: 0, cutoff: 0 };
  }

  const api = Object.freeze({
    bandCdf, bhLaw, bhOutcome, firstCrossingReportProbability, gaussianCdf, splitBandCdf,
  });
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.FalseDiscoveryCliff = api;
})(globalThis);
