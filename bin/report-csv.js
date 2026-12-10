"use strict";

const { readFileSync } = require("node:fs");
const { basename } = require("node:path");
const { csvRows, probability, writeNewFile } = require("./apply-csv.js");
const { version } = require("../package.json");

const defaults = {
  metric: "metric", role: "metric_role", direction: "bad_direction",
  control: "control_users", variant: "variant_users", effect: "delta_pp",
  unit: "unit", low: "ci_low_pp", high: "ci_high_pp",
};

function readReportColumns(path) {
  if (path === undefined) return { ...defaults, keys: [] };
  const text = readFileSync(path, "utf8").replace(/^\uFEFF/, "");
  let mapping;
  try {
    mapping = JSON.parse(text);
  } catch {
    throw new Error(`${JSON.stringify(path)}: invalid JSON. Use a JSON object with report column names.`);
  }
  const nonblank = name => typeof name === "string" && name.trim() !== "";
  if (!mapping || typeof mapping !== "object" || Array.isArray(mapping)) {
    throw new Error(`${JSON.stringify(path)}: use a JSON object with report column names.`);
  }
  for (const [key, value] of Object.entries(mapping)) {
    if (key === "keys" && Array.isArray(value) && value.every(nonblank)) continue;
    if (Object.hasOwn(defaults, key) && nonblank(value)) continue;
    throw new Error(`${JSON.stringify(path)}: invalid mapping for ${JSON.stringify(key)}. Use a nonblank header for ${Object.keys(defaults).join(", ")}, or an array of headers for keys.`);
  }
  return { ...defaults, keys: [], ...mapping };
}

function readAdjustedCsv(input) {
  const bytes = readFileSync(input);
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error(`${JSON.stringify(input)}: input must be a UTF-8 CSV file. Export the input as UTF-8 CSV.`);
  }
  return csvRows(text, `${JSON.stringify(input)}: line`);
}

function markdown(text) {
  return String(text).replace(/[\r\n]+/g, " ").replace(/&/g, "&amp;")
    .replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/[\\`*_{}\[\]|#!~]/g, "\\$&");
}

function readNumber(text, location, count = false) {
  const plain = text.trim().replace(/,/g, "");
  const value = Number(plain);
  const advice = count ? 'Enter a positive whole number, such as 1250 or "1,250".'
    : 'Use a finite number with a decimal point and quote grouped thousands, such as "1,250.25".';
  if (!/^[+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text.trim())
    || !Number.isFinite(value) || (count && (!Number.isSafeInteger(value) || value <= 0))) {
    throw new Error(`${location}: ${advice}`);
  }
  return { value, plain };
}

function signed(number) {
  if (!number) return "—";
  const { value, plain } = number;
  return (value > 0 ? "+" : "") + (value < 0 ? plain : plain.replace(/^[+-]/, ""));
}

function counted(count, singular, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}

function writeReport(rows, { input, output, columns, group, q, ciLevel, includePlanned }) {
  const lineLabel = `${JSON.stringify(input)}: line`;
  const iterator = rows[Symbol.iterator]();
  const header = iterator.next().value;
  if (!header) throw new Error(`${lineLabel} 1, column 1: expected a CSV header`);
  const names = header.cells.map(cell => cell.trim().toLowerCase());
  const location = (row, index) => `${lineLabel} ${row.lines[index] ?? row.endLine}, column ${index + 1} (${JSON.stringify(header.cells[index])})`;
  const find = (name, advice) => {
    const key = name.trim().toLowerCase();
    const index = names.indexOf(key);
    if (!key || index === -1) {
      throw new Error(`${lineLabel} ${header.lines[0]}, column ${JSON.stringify(name)}: missing report header. ${advice}`);
    }
    const duplicate = names.indexOf(key, index + 1);
    if (duplicate !== -1) throw new Error(`${location(header, duplicate)}: duplicate header. Rename this column.`);
    return index;
  };
  const groupIndex = find(group, "Choose the original family header with --group-column.");
  const adjustedIndex = find("p_adjusted", "Use a CSV written by --apply.");
  const rejectedIndex = find("rejected", "Use a CSV written by --apply.");
  const { keys, ...fields } = columns;
  if (includePlanned) {
    delete fields.control;
    delete fields.variant;
  }
  const mappingAdvice = "Rename the column or select a header with --report-columns.";
  const mapped = Object.fromEntries(Object.entries(fields).map(([field, name]) => [field, find(name, mappingAdvice)]));
  const keyIndices = keys.map(name => find(name, mappingAdvice));
  const keyHeadings = keyIndices.map(index => header.cells[index].trim());
  const keyPositions = keyIndices.map((_, position) => position);
  const datePosition = keyHeadings.findIndex(name => /^readout[ _]date$/i.test(name));
  const dateIndex = keyIndices[datePosition];

  const experiments = new Map();
  const users = new Intl.NumberFormat("en-US");
  const units = new Set();
  let discoveries = 0;
  let worsening = 0;
  let plannedCount = 0;
  for (const row of iterator) {
    const { cells } = row;
    if (cells.length < names.length) {
      throw new Error(`${location(row, cells.length)}: missing field. Add the missing field to match the header.`);
    }
    if (cells.length > names.length) {
      throw new Error(`${lineLabel} ${row.lines[names.length]}, column ${names.length + 1}: unexpected field. Quote values containing commas.`);
    }
    const required = index => {
      const text = cells[index].trim();
      if (!text) throw new Error(`${location(row, index)}: fill in this cell.`);
      return text;
    };
    const name = required(groupIndex);
    const key = name.normalize("NFC");
    if (!experiments.has(key)) {
      experiments.set(key, { name, total: 0, missing: 0, discoveries: 0, dates: new Set(), risks: [], other: [] });
    }
    const experiment = experiments.get(key);
    experiment.total++;
    if (dateIndex !== undefined) experiment.dates.add(cells[dateIndex].trim());
    const rejected = cells[rejectedIndex].trim().toLowerCase();
    const p = cells[adjustedIndex].trim();
    const missing = !rejected && !p;
    let adjusted;
    if (missing) {
      experiment.missing++;
    } else {
      if (rejected !== "true" && rejected !== "false") {
        throw new Error(`${location(row, rejectedIndex)}: enter true or false. Leave both decision and adjusted p-value blank for a missing test.`);
      }
      adjusted = probability(p, location(row, adjustedIndex), ". Supply a representable adjusted p-value.");
    }
    const discovery = rejected === "true";
    let role = includePlanned ? required(mapped.role) : undefined;
    const planned = includePlanned && ["primary", "guardrail"].includes(role.toLowerCase());
    if (!discovery && !planned) continue;

    const number = (field, count = false) => {
      const text = cells[mapped[field]];
      return missing && !text.trim() ? null : readNumber(text, location(row, mapped[field]), count);
    };
    const metric = required(mapped.metric);
    role ??= required(mapped.role);
    let unit = missing ? "" : required(mapped.unit);
    const effect = number("effect");
    const low = number("low");
    const high = number("high");
    if (missing && (effect || low || high)) unit = required(mapped.unit);
    if (low && high && low.value > high.value) {
      throw new Error(`${location(row, mapped.high)}: set the upper confidence limit at or above the lower limit.`);
    }
    let guardrail = "";
    if (discovery && role.toLowerCase() === "guardrail") {
      const direction = cells[mapped.direction].trim().toLowerCase();
      if (direction !== "higher" && direction !== "lower") {
        throw new Error(`${location(row, mapped.direction)}: enter higher or lower for the direction that makes this guardrail worse.`);
      }
      if (effect.value === 0) guardrail = "No change";
      else guardrail = (effect.value > 0) === (direction === "higher") ? "Worsened" : "Improved";
    }
    const displayUnit = unit.toLowerCase() === "pp" ? "pp" : unit;
    if (displayUnit) units.add(displayUnit);
    const change = effect || low || high ? `${signed(effect)} [${signed(low)}, ${signed(high)}]` : "—";
    const adjustedValue = missing ? "—" : Number(adjusted.toPrecision(3));
    const keyValues = keyIndices.map(index => cells[index]);
    const details = {
      labels: [metric, role], change, unit: displayUnit, adjustedValue, keyValues,
    };
    if (includePlanned) {
      let decision = "No discovery";
      if (missing) decision = "No p-value";
      else if (discovery) decision = guardrail ? `Discovery (${guardrail.toLowerCase()})` : "Discovery";
      details.decision = decision;
    } else {
      details.labels.push(guardrail);
      details.counts = { control: number("control", true).value, variant: number("variant", true).value };
    }
    if (planned) plannedCount++;
    if (discovery) {
      discoveries++;
      experiment.discoveries++;
    }
    if (guardrail === "Worsened") {
      worsening++;
      experiment.risks.push(details);
    } else {
      experiment.other.push(details);
    }
  }
  if (!experiments.size) throw new Error(`${lineLabel} ${header.endLine + 1}, column ${groupIndex + 1}: expected at least one data row`);

  const plannedNote = includePlanned ? ` ${counted(plannedCount, "planned result")} shown.` : "";
  const summary = `${counted(discoveries, "discovery", "discoveries")} in ${counted(experiments.size, "experiment")}. ${counted(worsening, "worsening guardrail")}.${plannedNote}`;
  const countColumns = includePlanned ? [] : [
    { field: "control", heading: "Control users" },
    { field: "variant", heading: "Variant users" },
  ];
  const resultHeadings = [`Change (${ciLevel}% CI)`, "Adjusted p-value"];
  if (includePlanned) resultHeadings.push("BH result");
  const tableRow = cells => `| ${cells.map(markdown).join(" | ")} |`;
  const report = ["# Experiment results", "", `**${summary}**`, "",
    `BH target q = ${q} within each experiment. Group column: ${markdown(header.cells[groupIndex].trim())}.`,
    "Changes are variant minus control. The source intervals are marginal."];
  const [sharedUnit] = units.size === 1 ? units : [];
  if (includePlanned) report.push("", `Source file ${markdown(basename(input))}. fdr-cliff ${version}.`);
  if (sharedUnit) report.push(`Change units are ${markdown(sharedUnit)}.`);
  if (includePlanned) report.push("Compare guardrail intervals with the limits in the experiment plan.");
  report.push("");
  for (const { name, total, missing, discoveries: count, dates, risks, other } of experiments.values()) {
    const missingNote = missing ? ` (${missing} without ${missing === 1 ? "a p-value" : "p-values"})` : "";
    report.push(`## Experiment ${markdown(name)}`, "");
    const [date] = dates;
    if (dates.size === 1 && date) report.push(`Readout date ${markdown(date)}.`, "");
    report.push(`${counted(count, "discovery", "discoveries")} out of ${counted(total, "test")}${missingNote}.`, "");
    const displayed = [...risks, ...other];
    if (!displayed.length) continue;
    const dateVaries = dates.size > 1 && displayed.some(row => row.keyValues[datePosition].trim());
    const visibleKeys = keyPositions.filter(position => position !== datePosition || dateVaries);
    const fixedCounts = [];
    const varyingCounts = [];
    for (const column of countColumns) {
      const firstCount = displayed[0].counts[column.field];
      if (displayed.every(row => row.counts[column.field] === firstCount)) {
        fixedCounts.push(`${column.heading} per row: ${users.format(firstCount)}.`);
      } else {
        varyingCounts.push(column);
      }
    }
    if (fixedCounts.length) report.push(fixedCounts.join(" "), "");
    const headings = ["Metric", "Role"];
    if (!includePlanned) headings.push("Guardrail status");
    headings.push(...varyingCounts.map(column => column.heading), ...resultHeadings,
      ...visibleKeys.map(position => keyHeadings[position]));
    report.push(tableRow(headings), tableRow(headings.map(() => "---")));
    for (const { labels, counts, change, unit, adjustedValue, decision, keyValues } of displayed) {
      const rowCounts = varyingCounts.map(column => users.format(counts[column.field]));
      const results = [unit && !sharedUnit ? `${change} ${unit}` : change, adjustedValue];
      if (includePlanned) results.push(decision);
      report.push(tableRow([...labels, ...rowCounts, ...results, ...visibleKeys.map(position => keyValues[position])]));
    }
    report.push("");
  }
  writeNewFile(output, report.join("\n"));
  return summary;
}

module.exports = { readAdjustedCsv, readReportColumns, writeReport };
