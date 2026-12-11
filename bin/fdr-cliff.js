#!/usr/bin/env node
"use strict";
const { parseArgs } = require("node:util");
const { bhLaw, gaussianCdf } = require("../docs/core.js");
const { applyCsv, csvTarget, defaultPColumns, probability } = require("./apply-csv.js");
const { checkMarkdownHeaders, readReportCsv, readReportColumns, writeDiscoveryReadout, writeReport } = require("./report-csv.js");
const { filterPlan, writeWeeklyReport } = require("./weekly-report.js");
const { recordRun } = require("./record-run.js");

const maxTests = 256;
const pointNullNote = `True and false counts use a point null at zero.
For an upper-tail test of H0 (effect <= 0), rejections at negative effects are
false. With that null and negative effects, use only the total discovery results.`;
const usage = `Usage:
  fdr-cliff --tests <m> --effects <z1,z2,...> [--q 0.05] [--table]
  fdr-cliff --apply <input.csv> --out <output.csv> [--p-column p_value] [--q 0.05]
            [--group-column <name>] [--keep-missing] [--details]
  fdr-cliff --apply <input.csv> --format markdown --out <report.md> [--q 0.05]
  fdr-cliff --apply <export.csv> --group-column <name> --readout --out <weekly.md>
  fdr-cliff --report <adjusted.csv> --out <report.md> --q <source target>
  fdr-cliff --apply <readout.csv> --guardrail-plan <plan.csv> --weekly-summary --out <output.csv>
  fdr-cliff --apply <readout.csv> --guardrail-plan <plan.csv> --review-details --out <output.csv>
  fdr-cliff --apply <readout.csv> --guardrail-plan <register.csv> --filter-plan --out <plan.csv>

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
  --tsv            read tab-delimited UTF-8 data with --apply
  --out <path>     write to a new CSV or Markdown file
  --p-column <name>  input p-value header (looks for ${defaultPColumns.join(", ")} in order, ignoring case)
  --group-column <name>  input header for predefined family labels (case-insensitive header)
  --keep-missing   count blank or NA p-values in the family size and leave their decisions blank
  --details        print the adjusted CSV after the summary
  --format <format>  csv (default) or markdown with --apply
  --readout        write a Markdown discovery summary using Metric or a mapped label
  --report <path>    report the stored decisions in an adjusted CSV
  --report-decimal-comma  read source measurements with decimal commas in --report
  --include-planned  show every primary metric and guardrail in a Markdown report
  --guardrail-plan <path>  compare source intervals with limits from a plan CSV
  --weekly-summary  show primary changes and guardrail counts by experiment and variant
  --review-details  list guardrails that need review, with owners and planned limits
  --filter-plan     keep all plan rows for experiments and variants in the readout
  --replay         include the Git commit and replay command in a Markdown guardrail report
  --report-columns <path>  read custom report header names from a JSON file
  --ci-level <percent>  source confidence level for report intervals (default 95)
  --help           show this message

Markdown reports default to --group-column experiment_id. Use --group-column
and, with --report, --q as they were used for the adjustment.
With --guardrail-plan, Markdown includes planned results and a review table.
Use CSV format for a single table of all guardrail comparisons.
Combine --weekly-summary and --review-details in one Markdown report.
`;

function fail(message, showUsage = true) {
  console.error(`fdr-cliff: ${message}${showUsage ? `\n\n${usage}` : ""}`);
  process.exit(2);
}

function confidenceLevel(option) {
  const ci = (option ?? "95").trim();
  const level = Number(ci);
  if (!/^\d+(?:\.\d+)?$/.test(ci) || level <= 0 || level >= 100) {
    fail("--ci-level requires a percentage between 0 and 100, such as 95.", false);
  }
  return level;
}

function printSourceColumns({ p, group }) {
  const family = group === undefined ? "" : ` Group column: ${JSON.stringify(group)}.`;
  console.log(`P-value column: ${JSON.stringify(p)}.${family}`);
}

let values, tokens;
try {
  ({ values, tokens } = parseArgs({
    tokens: true,
    options: {
      tests: { type: "string" }, effects: { type: "string" },
      q: { type: "string" },
      table: { type: "boolean", default: false },
      help: { type: "boolean", default: false },
      apply: { type: "string" }, out: { type: "string" }, tsv: { type: "boolean" },
      "p-column": { type: "string" }, "group-column": { type: "string" },
      "keep-missing": { type: "boolean", default: false },
      details: { type: "boolean", default: false },
      format: { type: "string" }, report: { type: "string" }, readout: { type: "boolean" },
      "report-decimal-comma": { type: "boolean" },
      "include-planned": { type: "boolean" },
      "guardrail-plan": { type: "string" },
      "report-columns": { type: "string" }, "ci-level": { type: "string" },
      "weekly-summary": { type: "boolean" }, "review-details": { type: "boolean" },
      "filter-plan": { type: "boolean" },
      replay: { type: "boolean" },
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
const importedReport = values.report !== undefined;
const reportDecimalComma = values["report-decimal-comma"];
if (reportDecimalComma && !importedReport) fail("--report-decimal-comma requires --report.", false);
const plan = values["guardrail-plan"];
const hasPlan = plan !== undefined;
const discoveryReadout = values.readout;
const markdownReport = discoveryReadout || values.format === "markdown" || (importedReport && !(hasPlan && values.format === "csv"));
const reportRequested = markdownReport || hasPlan;
const includePlanned = values["include-planned"] || hasPlan;
const qOption = values.q ?? "0.05";
const mapping = values["report-columns"];
const replayRequested = values.replay;
const weeklySummary = values["weekly-summary"];
const reviewDetails = values["review-details"];
const tabSeparated = values.tsv;
if (tabSeparated && (values.apply === undefined || importedReport)) {
  fail("--tsv requires --apply with a tab-delimited input.", false);
}
if (discoveryReadout) {
  if (!values.apply?.trim() || !values.out?.trim()) fail("Use --readout with --apply, and a new file path with --out.", false);
  const unused = ["report", "guardrail-plan", "include-planned", "ci-level",
    "weekly-summary", "review-details", "filter-plan", "replay"];
  const conflict = unused.find(name => values[name] !== undefined);
  if (conflict) fail(`--readout cannot be combined with --${conflict}.`, false);
  if (values.format === "csv") fail("--readout writes Markdown. Omit --format or use --format markdown.", false);
}
if (weeklySummary || reviewDetails || values["filter-plan"]) {
  const filtering = values["filter-plan"];
  const flag = filtering ? "--filter-plan" : reviewDetails ? "--review-details" : "--weekly-summary";
  if (tabSeparated) fail(`${flag} requires a CSV input. Remove --tsv.`, false);
  if (filtering && (weeklySummary || reviewDetails)) {
    fail("Choose --filter-plan separately from --weekly-summary or --review-details.", false);
  }
  if (!values.apply?.trim() || !plan?.trim() || !values.out?.trim()) {
    fail(`Use ${flag} with --apply, --guardrail-plan, and a new file path with --out.`, false);
  }
  const unused = ["report", "tests", "effects", "table", "q", "p-column", "keep-missing", "details", "include-planned"];
  const conflict = unused.find(name => values[name] !== undefined && values[name] !== false);
  if (conflict) fail(`${flag} reads source intervals. Remove --${conflict}.`, false);
  if (values.format !== undefined && values.format !== "csv" && (filtering || values.format !== "markdown")) {
    fail(filtering ? "--filter-plan writes CSV. Use --format csv or omit --format." : "Use --format csv or --format markdown.", false);
  }
  if (weeklySummary && reviewDetails && !markdownReport) {
    fail("Combine --weekly-summary and --review-details with --format markdown, or choose one for CSV.", false);
  }
  if (filtering && values["ci-level"] !== undefined) fail("Use --ci-level with --weekly-summary, --review-details, or a Markdown guardrail report.", false);
  if (replayRequested && (filtering || !markdownReport)) fail("--replay requires a Markdown guardrail report.", false);
  try {
    const options = {
      input: values.apply, output: values.out, columns: readReportColumns(mapping), group: groupColumn ?? "experiment_id", plan,
    };
    if (filtering) {
      console.log(filterPlan(options));
      console.log(`Open ${JSON.stringify(values.out)} for the batch plan CSV.`);
    } else {
      const { summary, context } = writeWeeklyReport({
        ...options, mapping, ciLevel: confidenceLevel(values["ci-level"]), markdownReport, weeklySummary, reviewDetails,
        runRecord: replayRequested ? recordRun(process.argv.slice(2), tokens) : [],
      });
      console.log(summary);
      const format = markdownReport ? "Markdown report" : "CSV";
      const contents = weeklySummary ? "weekly" : "guardrail review";
      console.log(`Open ${JSON.stringify(values.out)} for the ${contents} ${format}.`);
      if (context) console.log(context);
    }
  } catch (error) {
    fail(error.message, false);
  }
  return;
}
if (replayRequested && (!hasPlan || !markdownReport)) fail("--replay requires a Markdown guardrail report.", false);
if (hasPlan && (!plan.trim() || (values.apply === undefined && !importedReport))) {
  fail("Use --guardrail-plan with a plan CSV path and --apply or --report.", false);
}
if (values.format !== undefined && ((values.apply === undefined && !(hasPlan && importedReport))
  || !["csv", "markdown"].includes(values.format))) {
  fail("Use --format csv or --format markdown with --apply.", false);
}
if (!reportRequested && (values["report-columns"] !== undefined || values["ci-level"] !== undefined)) {
  fail("--report-columns and --ci-level require a Markdown report.", false);
}
if (hasPlan && !markdownReport && values["ci-level"] !== undefined) fail("Use --ci-level with the Markdown guardrail report.", false);
if (values["include-planned"] && !markdownReport) fail("--include-planned requires a Markdown report.", false);
if (groupColumn !== undefined && values.apply === undefined && !importedReport) fail("--group-column requires --apply");
if (reportRequested) {
  if (values.tests !== undefined || values.effects !== undefined || values.table || values.details) {
    const reportName = markdownReport ? "Markdown report" : "guardrail report";
    fail(`A ${reportName} cannot be combined with --tests, --effects, --table, or --details.`, false);
  }
  if (importedReport && (values.apply !== undefined || values["p-column"] !== undefined || values["keep-missing"])) {
    fail("--report reads stored decisions. Use --apply for --p-column or --keep-missing.", false);
  }
  const input = importedReport ? values.report : values.apply;
  if (!input || !values.out) fail("A report requires an input CSV path and a new file path with --out.", false);
  if (importedReport && values.q === undefined) fail("Supply the --q used to adjust the input CSV.", false);
  const group = groupColumn ?? "experiment_id";
  const ciLevel = confidenceLevel(values["ci-level"]);
  try {
    const q = csvTarget(qOption);
    const columns = readReportColumns(mapping, { readout: discoveryReadout });
    const options = {
      input, output: values.out, columns, group, q, ciLevel, includePlanned, plan, markdownReport, mapping,
      runRecord: replayRequested ? recordRun(process.argv.slice(2), tokens) : [],
    };
    const checkHeader = markdownReport && !discoveryReadout
      ? (header, names, pColumn) => checkMarkdownHeaders(header, names, pColumn, options)
      : undefined;
    const adjustment = importedReport ? undefined
      : applyCsv(input, undefined, values["p-column"], qOption, group, values["keep-missing"], { checkHeader, tabSeparated });
    const summary = discoveryReadout ? writeDiscoveryReadout(adjustment, options)
      : writeReport(adjustment?.rows ?? readReportCsv(input), {
        ...options, decimalComma: reportDecimalComma || adjustment?.separator === ";",
      });
    console.log(summary);
    if (adjustment) printSourceColumns(adjustment.sourceColumns);
    console.log(`Open ${JSON.stringify(values.out)} for the ${markdownReport ? "Markdown report" : "guardrail CSV"}.`);
  } catch (error) {
    fail(error.message, false);
  }
  return;
}

if (values.details && values.apply === undefined) fail("--details requires --apply");
if (values["keep-missing"] && values.apply === undefined) fail("--keep-missing requires --apply");
if (values.apply !== undefined) {
  if (!values.apply || !values.out) fail("--apply and --out require file paths");
  if (values.tests !== undefined || values.effects !== undefined || values.table) {
    fail("--apply cannot be combined with --tests, --effects, or --table");
  }
  try {
    const { q, total, rejections, missing, familyCount, csv, sourceColumns } = applyCsv(
      values.apply, values.out, values["p-column"], qOption, groupColumn, values["keep-missing"], { tabSeparated },
    );
    const scope = familyCount ? ` across ${familyCount} ${familyCount === 1 ? "family" : "families"}` : "";
    const unit = familyCount && total === 1 ? "test" : "tests";
    const missingNote = missing ? ` (${missing} without ${missing === 1 ? "a p-value" : "p-values"})` : "";
    console.log(`BH at q = ${q} rejected ${rejections} of ${total} ${unit}${scope}${missingNote}.`);
    printSourceColumns(sourceColumns);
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
const target = qOption.trim();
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
