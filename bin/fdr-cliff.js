#!/usr/bin/env node
"use strict";
const { parseArgs } = require("node:util");
const { bhLaw, gaussianCdf } = require("../docs/core.js");
const { applyCsv } = require("./apply-csv.js");

const usage = `Usage:
  fdr-cliff --tests <m> --effects <z1,z2,...> [--q 0.05] [--table]
  fdr-cliff --apply <input.csv> --out <output.csv> [--p-column p_value] [--q 0.05]

Exact distribution of Benjamini-Hochberg discoveries for m independent
one-sided z-tests. The tests listed in --effects have a true effect of that
many standard errors; all other tests are true nulls.

Options:
  --tests <m>      total number of tests (1 to 256)
  --effects <...>  comma-separated effect sizes in standard errors, one per non-null test
  --q <q>          BH target level (default 0.05)
  --table          also print the probability of each number of discoveries
  --apply <path>   read observed p-values from a CSV file
  --out <path>     write adjusted p-values and decisions to a new CSV file
  --p-column <name>  input p-value header (default p_value, case-insensitive)
  --help           show this message
`;

function fail(message, showUsage = true) {
  console.error(`fdr-cliff: ${message}${showUsage ? `\n\n${usage}` : ""}`);
  process.exit(2);
}

let values;
try {
  ({ values } = parseArgs({
    options: {
      tests: { type: "string" }, effects: { type: "string" },
      q: { type: "string", default: "0.05" },
      table: { type: "boolean", default: false },
      help: { type: "boolean", default: false },
      apply: { type: "string" }, out: { type: "string" },
      "p-column": { type: "string" },
    },
  }));
} catch (error) {
  fail(error.message);
}
if (values.help) {
  console.log(usage);
  process.exit(0);
}
if (values.apply !== undefined) {
  if (!values.apply || !values.out) fail("--apply and --out require file paths");
  if (values.tests !== undefined || values.effects !== undefined || values.table) {
    fail("--apply cannot be combined with --tests, --effects, or --table");
  }
  try {
    const { q, total, rejections } = applyCsv(values.apply, values.out, values["p-column"], values.q);
    console.log(`BH at q = ${q}: rejected ${rejections} of ${total} tests.`);
  } catch (error) {
    fail(error.message, false);
  }
  return;
}
if (values.out !== undefined || values["p-column"] !== undefined) {
  fail("--out and --p-column require --apply");
}
if (values.tests === undefined || values.effects === undefined) fail("--tests and --effects are required");

const m = Number(values.tests);
const q = Number(values.q);
const effects = values.effects.split(",").map(text => Number(text.trim()));
if (effects.some(effect => !Number.isFinite(effect))) fail("--effects must be comma-separated numbers");
if (effects.length > m) fail("there are more effects than tests");

const counts = new Map();
for (const effect of effects) counts.set(effect, (counts.get(effect) || 0) + 1);

let law;
try {
  law = bhLaw({
    m, q,
    alternatives: Array.from(counts, ([effect, count]) => ({ count, cdf: gaussianCdf(m, q, effect) })),
  });
} catch (error) {
  fail(error.message);
}

const percent = value => `${(100 * value + 1e-9).toFixed(2)}%`;
const s = law.summary;
const rows = [
  ["At least one discovery", percent(s.reportProbability)],
  ["At least one true discovery", percent(s.trueDiscoveryProbability)],
  ["Discoveries made, all of them false", percent(s.falseOnlyProbability)],
  ["Expected true discoveries", s.expectedTrueRejections.toFixed(3)],
  ["Expected false discoveries", s.expectedFalseRejections.toFixed(3)],
  ["FDR (a screen with no discoveries counts as 0)", percent(s.fdr)],
  ["Average false share when there are discoveries", s.pfdr === null ? "n/a" : percent(s.pfdr)],
];
const width = Math.max(...rows.map(([label]) => label.length));
console.log(`${m} tests, BH at q = ${q}, ${effects.length} with a true effect (z = ${effects.join(", ")})\n`);
for (const [label, value] of rows) console.log(`${label.padEnd(width)}  ${value.padStart(7)}`);

if (values.table) {
  const byCount = new Map();
  for (const { rejections, mass } of law.joint) byCount.set(rejections, (byCount.get(rejections) || 0) + mass);
  console.log("\nDiscoveries  Probability");
  for (const [rejections, mass] of Array.from(byCount).sort((a, b) => a[0] - b[0])) {
    if (mass >= 5e-7) console.log(`${String(rejections).padStart(11)}  ${mass.toFixed(6)}`);
  }
}
