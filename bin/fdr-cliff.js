#!/usr/bin/env node
"use strict";
const { parseArgs } = require("node:util");
const { bhLaw, gaussianCdf } = require("../docs/core.js");
const { applyCsv, probability } = require("./apply-csv.js");

const maxTests = 256;
const pointNullNote = `True and false counts use a point null at zero.
For an upper-tail test of H0 (effect <= 0), rejections at negative effects are
false. With that null and negative effects, use only the total discovery results.`;
const usage = `Usage:
  fdr-cliff --tests <m> --effects <z1,z2,...> [--q 0.05] [--table]
  fdr-cliff --apply <input.csv> --out <output.csv> [--p-column p_value] [--q 0.05]
            [--group-column <name>] [--keep-missing] [--details]

Exact distribution of Benjamini-Hochberg discoveries for m independent
upper-tail z-tests. For a true effect of 0.04 and a standard error of 0.02,
use --effects 2 (0.04 / 0.02). Unlisted tests and zero effects are true nulls.
Many distinct effects can hit the calculation limit below ${maxTests} tests.

${pointNullNote}

With --apply, each CSV is one testing family by default. Use --group-column
for separate BH adjustments in predefined families. Choosing families after
seeing the results can invalidate FDR control. Near the cutoff, follow rejected.
A displayed p_adjusted equal to q can still have rejected=false.

Options:
  --tests <m>      total number of tests (1 to ${maxTests})
  --effects <...>  comma-separated effects in standard errors, or 0 for all nulls
  --q <q>          BH target level (default 0.05, zero allowed with --apply)
  --table          print probabilities to six decimal places, omitting values below 0.0000005
  --apply <path>   read observed p-values from a CSV file
  --out <path>     write adjusted p-values and decisions to a new CSV file
  --p-column <name>  input p-value header (default p_value, case-insensitive)
  --group-column <name>  input header for predefined family labels (case-insensitive header)
  --keep-missing   count blank p-values in the family size and leave their decisions blank
  --details        print the adjusted CSV after the summary
  --help           show this message
`;

function fail(message, showUsage = true) {
  console.error(`fdr-cliff: ${message}${showUsage ? `\n\n${usage}` : ""}`);
  process.exit(2);
}

let values, tokens;
try {
  ({ values, tokens } = parseArgs({
    tokens: true,
    options: {
      tests: { type: "string" }, effects: { type: "string" },
      q: { type: "string", default: "0.05" },
      table: { type: "boolean", default: false },
      help: { type: "boolean", default: false },
      apply: { type: "string" }, out: { type: "string" },
      "p-column": { type: "string" }, "group-column": { type: "string" },
      "keep-missing": { type: "boolean", default: false },
      details: { type: "boolean", default: false },
    },
  }));
} catch (error) {
  fail(error.message);
}
for (const { kind, name, rawName, value } of tokens) {
  if (kind !== "option" || value === undefined || value === values[name]) continue;
  fail(`${rawName} has conflicting values ${JSON.stringify(value)} and ${JSON.stringify(values[name])}. Supply ${rawName} once with the intended value.`, false);
}
if (values.help) {
  console.log(usage);
  process.exit(0);
}
const groupColumn = values["group-column"];
if (groupColumn !== undefined && values.apply === undefined) fail("--group-column requires --apply");
if (values.details && values.apply === undefined) fail("--details requires --apply");
if (values["keep-missing"] && values.apply === undefined) fail("--keep-missing requires --apply");
if (values.apply !== undefined) {
  if (!values.apply || !values.out) fail("--apply and --out require file paths");
  if (values.tests !== undefined || values.effects !== undefined || values.table) {
    fail("--apply cannot be combined with --tests, --effects, or --table");
  }
  try {
    const { q, total, rejections, missing, families, csv } = applyCsv(
      values.apply, values.out, values["p-column"], values.q, groupColumn, values["keep-missing"],
    );
    const scope = families.length ? ` across ${families.length} ${families.length === 1 ? "family" : "families"}` : "";
    const unit = families.length && total === 1 ? "test" : "tests";
    const missingNote = count => count ? ` (${count} without ${count === 1 ? "a p-value" : "p-values"})` : "";
    console.log(`BH at q = ${q} rejected ${rejections} of ${total} ${unit}${scope}${missingNote(missing)}.`);
    for (const { family, total, rejections, missing } of families) {
      console.log(`  ${JSON.stringify(family)}: rejected ${rejections} of ${total} ${total === 1 ? "test" : "tests"}${missingNote(missing)}.`);
    }
    console.log(`Open ${JSON.stringify(values.out)} for adjusted p-values and decisions.`);
    if (values.details) process.stdout.write(`\n${csv}`);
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
if (!Number.isInteger(m) || m < 1 || m > maxTests) fail(`--tests must be an integer from 1 to ${maxTests}`);
const targetError = "--q must be greater than 0 and at most 1. Use a representable decimal such as 0.05.";
const target = values.q.trim();
let q;
try {
  // Keep the previously accepted hexadecimal, octal, and binary forms of 1.
  q = /^0[xob]0*1$/i.test(target) ? 1 : probability(target, "--q");
} catch {
  fail(targetError);
}
if (q === 0) fail(targetError);

const suppliedEffects = values.effects.split(",").map((entry, index) => {
  const text = entry.trim();
  const effect = Number(text);
  if (!text || !Number.isFinite(effect)) {
    fail(`--effects entry ${index + 1} is ${JSON.stringify(text)}. Supply an effect size as a finite number or 0 for a null test.`);
  }
  return effect;
});
if (suppliedEffects.length > m) fail(`--effects lists ${suppliedEffects.length} tests. Supply at most ${m} entries to match --tests.`);
const effects = suppliedEffects.filter(effect => effect !== 0);

const counts = new Map();
for (const effect of effects) counts.set(effect, (counts.get(effect) || 0) + 1);

let law;
try {
  law = bhLaw({
    m, q,
    alternatives: Array.from(counts, ([effect, count]) => ({ count, cdf: gaussianCdf(m, q, effect) })),
  });
} catch (error) {
  fail(error.message, false);
}

function percent(value, logValue = null) {
  if (value === null) return "n/a";
  const percentage = 100 * value;
  const fixed = (percentage + 1e-9).toFixed(2);
  if (fixed !== "0.00") return `${fixed}%`;
  if (percentage > 0) return `${percentage.toExponential(2)}%`;
  if (logValue === null) return `${fixed}%`;

  // Format a positive mass whose ordinary probability underflowed to zero.
  const log10Percentage = logValue / Math.LN10 + 2;
  const exponent = Math.floor(log10Percentage);
  if (!Number.isSafeInteger(exponent)) return "<1e-323%";
  const [coefficient, shift] = (10 ** (log10Percentage - exponent)).toExponential(2).split("e");
  return `${coefficient}e${exponent + Number(shift)}%`;
}

const s = law.summary;
const logFalseOnlyGivenReport = s.logFalseOnlyProbability === null || s.logReportProbability === null
  ? null : s.logFalseOnlyProbability - s.logReportProbability;
const allScreens = [
  ["At least one true discovery", percent(s.trueDiscoveryProbability, s.logTrueDiscoveryProbability)],
  ["At least one discovery, all of them false", percent(s.falseOnlyProbability, s.logFalseOnlyProbability)],
  ["Expected true discoveries", s.expectedTrueRejections.toFixed(3)],
  ["Expected false discoveries", s.expectedFalseRejections.toFixed(3)],
  ["Average false share (FDR, empty lists count as zero)", percent(s.fdr)],
];
const reportedScreens = [
  ["All discoveries false", percent(s.falseOnlyGivenReport, logFalseOnlyGivenReport)],
  ["Average false share", percent(s.pfdr)],
];
const width = Math.max(...[...allScreens, ...reportedScreens].map(([label]) => label.length));
const printRows = rows => {
  for (const [label, value] of rows) console.log(`  ${label.padEnd(width)}  ${value.padStart(7)}`);
};
const shifts = effects.length ? ` (z = ${effects.join(", ")})` : "";
console.log(`At least one discovery in ${percent(s.reportProbability, s.logReportProbability)} of screens.`);
console.log(`${m} ${m === 1 ? "test" : "tests"}, ${effects.length} with a true effect${shifts}. BH target q = ${q}.`);
if (effects.some(effect => effect < 0)) console.log(`\n${pointNullNote}`);
console.log("\nAcross all screens");
printRows(allScreens);
console.log("\nAmong screens with discoveries");
printRows(reportedScreens);

if (values.table) {
  const byCount = new Map();
  for (const { rejections, mass } of law.joint) byCount.set(rejections, (byCount.get(rejections) || 0) + mass);
  console.log("\nDiscoveries  Probability");
  for (const [rejections, mass] of Array.from(byCount).sort((a, b) => a[0] - b[0])) {
    if (mass >= 5e-7) console.log(`${String(rejections).padStart(11)}  ${mass.toFixed(6)}`);
  }
} else {
  console.log("\nUse --table for probabilities by discovery count.");
}
