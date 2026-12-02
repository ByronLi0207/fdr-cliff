"use strict";

(function defineEngine(root) {
  const MAX_TESTS = 256;
  const MAX_STATES = 262144;
  const INV_SQRT_TWO_PI = 1 / Math.sqrt(2 * Math.PI);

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
  function normalTail(x) {
    if (x < 1.5) {
      const scale = -x * x / 2;
      let term = x;
      let sum = x;
      for (let order = 1; ; order++) {
        term *= scale / order;
        const next = sum + term / (2 * order + 1);
        if (sum === next) return 0.5 - INV_SQRT_TWO_PI * sum;
        sum = next;
      }
    }
    let denominator = x;
    for (let order = 256; order >= 1; order--) {
      denominator = x + order / denominator;
    }
    return Math.exp(-x * x / 2) * (INV_SQRT_TWO_PI / denominator);
  }

  function normalQuantile(p) {
    const tail = Math.min(p, 1 - p);
    let low = 0;
    let high = 40;
    for (let step = 0; step < 60; step++) {
      const mid = (low + high) / 2;
      if (normalTail(mid) > tail) low = mid;
      else high = mid;
    }
    return (p < 0.5 ? -1 : 1) * (low + high) / 2;
  }

  function gaussianCdf(m, q, effect) {
    validateTestCount(m);
    validateTarget(q);
    if (!Number.isFinite(effect)) throw new RangeError("The Gaussian effect must be finite.");
    const cdf = new Float64Array(m + 1);
    for (let rank = 1; rank <= m; rank++) {
      const threshold = q * rank / m;
      if (effect === 0 || threshold === 0 || threshold === 1) {
        cdf[rank] = threshold;
      } else {
        const location = normalQuantile(threshold) + effect;
        const tail = normalTail(Math.abs(location));
        cdf[rank] = Math.max(cdf[rank - 1], location < 0 ? tail : 1 - tail);
      }
    }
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
    const uniform = Float64Array.from({ length: m + 1 }, (_, rank) => q * rank / m);
    return [{ count: m - signals, cdf: uniform }, ...alternatives];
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
  function thinCohort(active, stride, count, nextCdf, previousCdf) {
    if (count === 0 || nextCdf === previousCdf) return active;
    const retain = nextCdf / previousCdf;
    const remove = (previousCdf - nextCdf) / previousCdf;
    const rows = binomialRows(count, retain, remove);
    const next = new Float64Array(active.length);
    const blockSize = (count + 1) * stride;
    for (let block = 0; block < active.length; block += blockSize) {
      for (let offset = 0; offset < stride; offset++) {
        const base = block + offset;
        for (let from = 0; from <= count; from++) {
          const mass = active[base + from * stride];
          if (mass === 0) continue;
          for (let to = 0; to <= from; to++) {
            next[base + to * stride] += mass * rows[from][to];
          }
        }
      }
    }
    return next;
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
      reportProbability: Math.min(1, positiveMass),
      trueDiscoveryProbability: Math.min(1, trueDiscoveryProbability),
      falseOnlyProbability: Math.min(1, falseOnlyProbability),
      falseOnlyGivenReport: positiveMass === 0 ? null : falseOnlyProbability / positiveMass,
      fdr: Math.min(1, fdr),
      pfdr: positiveMass === 0 ? null : fdr / positiveMass,
      expectedTrueRejections,
      expectedFalseRejections,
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
    active[stateCount - 1] = 1;
    const joint = [];
    for (let rank = m; rank >= 1; rank--) {
      for (let group = 0; group < groups.length; group++) {
        const { count, cdf } = groups[group];
        const previous = rank === m ? 1 : cdf[rank + 1];
        active = thinCohort(active, strides[group], count, cdf[rank], previous);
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
    return { joint, summary: summarize(joint) };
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
    const width = q / m;
    let survivors = new Float64Array(nulls + 1);
    survivors[0] = 1;
    let earlySignals = 0;
    let crossing = 0;
    for (let rank = 1; rank <= m; rank++) {
      earlySignals += newSignals[rank];
      const entry = rank === m && q === 1 ? 1 : Math.min(1, width / (1 - q * (rank - 1) / m));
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
      const cutoff = q * rank / ordered.length;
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
