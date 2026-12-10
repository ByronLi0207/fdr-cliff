# JavaScript API

The same module runs in Node.js and exposes `FalseDiscoveryCliff` when loaded as a browser script.

Run this example in Node.js from the `docs/` directory.

```js
const { bandCdf, bhLaw, bhOutcome } = require('./core.js');

const law = bhLaw({
  m: 24, q: 0.05,
  alternatives: [{ count: 3, cdf: bandCdf(24, 5) }],
});
console.log(law.summary.pfdr.toFixed(4)); // 0.7869

const selection = bhOutcome([0.8, 0.029, 0.005, 0.9, 0.021], 0.05);
console.log(selection.rejectedIndices); // [1, 2, 4]
```

`bhLaw` takes a target in $(0,1]$ and independent alternative groups. The unlisted tests form a group of uniform nulls. The engine accepts $1\le m\le256$ and at most 262,144 count states, computed as the product of each group size plus one, including the null group. Grouping identical alternative CDFs reduces that product. Each custom grid has $m+1$ entries for $t_j=qj/m$, including any point mass at zero. `gaussianCdf(m, q, effect, { paired: true })` serializes both tails and the originating target. Use the same target in `bhLaw`.

In the historical optimization benchmark, median runtime for 189 tests in three groups of 63 fell from 11.410 to 2.569 seconds on an Apple M4 Pro with Node.js 24.16.0. All six benchmark runs returned the same serialized joint law and summary. [Benchmark command](../validation/README.md#javascript-kernel-benchmark)

`joint` contains `(rejections, falseRejections, mass)` cells. In `summary`, probability and false-share fields are on the 0–1 scale. `expectedTrueRejections` and `expectedFalseRejections` are counts and can exceed one. The `logReportProbability`, `logTrueDiscoveryProbability`, and `logFalseOnlyProbability` fields retain natural log masses when the ordinary probabilities round to zero. The Gaussian grid caps log-tail magnitudes at `Number.MAX_VALUE / 257`. Values beyond that represent the capped calculation. Conditional summaries are `null` when the conditioning event has zero mass. [Numerical representation](../paper/method.md#joint-distribution-of-rejections)

`bhOutcome` takes raw p-values and allows a target in $[0,1]$. It returns the rejection count, zero-based `rejectedIndices` in input order, and a rounded `cutoff` for display. Use the indices to recover the selected tests. For numeric inputs, the rule compares the shortest round-trip decimal of each p-value with the exact rational cutoff from the target's shortest decimal. A p-value computed with binary64 arithmetic can be above the exact cutoff even if the rounded cutoff display matches it.

When constructing a custom CDF with atoms stored as JavaScript numbers, use `bhCutoffs(m, q)`. Entry $j$ is the largest input number accepted at rank $j$ by `bhOutcome`. For an atom at `p`, `bhCutoffs(m, q).map(cutoff => Number(p <= cutoff))` builds a consistent CDF. The analytic Gaussian and null laws also use the exact decimal BH grid before rounding. At $m=7$ and $q=.05$, a raw p-value computed as `.05 / 7` falls just above the exact first cutoff. R's `p.adjust(..., "BH")` rounds the adjusted result to `.05` in this example, so it includes that test when compared with the target.
