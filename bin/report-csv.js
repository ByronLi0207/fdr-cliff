"use strict";

const { readFileSync } = require("node:fs");
const { basename } = require("node:path");
const { csvInput, csvRows, encodeRow, outputColumns, censoredColumn, probability, writeNewFile } = require("./apply-csv.js");
const { version } = require("../package.json");

const defaults = {
  metric: "metric", role: "metric_role", direction: "bad_direction",
  control: "control_users", variant: "variant_users", effect: "delta_pp",
  unit: "unit", low: "ci_low_pp", high: "ci_high_pp",
};
const defaultPlanKeys = { variantKey: "variant_key", metricKey: "metric_key" };
const defaultWeeklyColumns = { owner: "owner_team", date: "readout_date" };
const tableRow = cells => `| ${cells.map(markdown).join(" | ")} |`;

function reportFields(columns, includePlanned, markdownReport) {
  const { keys, owner, date, variantKey = defaultPlanKeys.variantKey, metricKey = defaultPlanKeys.metricKey, ...fields } = columns;
  if (includePlanned) {
    delete fields.control;
    delete fields.variant;
  }
  if (!markdownReport) {
    delete fields.metric;
    delete fields.effect;
  }
  return { fields, keys, variantKey, metricKey };
}

function checkMarkdownHeaders(header, names, pColumn, { input, columns, group, includePlanned, plan }) {
  const { fields, keys, variantKey, metricKey } = reportFields(columns, includePlanned, true);
  const reportNames = [...Object.values(fields), ...keys];
  if (plan !== undefined) reportNames.push(variantKey, metricKey);
  const inputNames = [pColumn, group, ...reportNames.filter(name => !outputColumns.includes(name.trim().toLowerCase()))];
  const missing = new Map();
  for (const name of inputNames) {
    const key = name.trim().toLowerCase();
    if (!names.includes(key) && !missing.has(key)) missing.set(key, name);
  }
  // The existing column checks provide specific guidance for a single missing header.
  if (missing.size < 2) return;
  const list = Array.from(missing.values(), name => JSON.stringify(name)).join(", ");
  throw new Error(`${JSON.stringify(input)}: line ${header.lines[0]}: missing required report columns: ${list}. `
    + "Add these headers or rename existing columns. Use --p-column for p-values, --group-column for family labels, or --report-columns for report fields.");
}

function readReportColumns(path, { readout = false } = {}) {
  const fields = readout ? { metric: defaults.metric } : { ...defaults, ...defaultPlanKeys, ...defaultWeeklyColumns };
  if (path === undefined) return { ...fields, keys: [] };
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
    if (Object.hasOwn(fields, key) && nonblank(value)) continue;
    throw new Error(`${JSON.stringify(path)}: invalid mapping for ${JSON.stringify(key)}. Use a nonblank header for ${Object.keys(fields).join(", ")}, or an array of headers for keys.`);
  }
  return { ...fields, keys: [], ...mapping };
}

function readCsvText(input) {
  const bytes = readFileSync(input);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error(`${JSON.stringify(input)}: input must be a UTF-8 CSV file. Export the input as UTF-8 CSV.`);
  }
}

function readReportCsv(input) {
  return csvRows(readCsvText(input), `${JSON.stringify(input)}: line`);
}

function readSourceCsv(input, group, column, groupAlias) {
  return csvInput(readCsvText(input), `${JSON.stringify(input)}: line`,
    [column.trim().toLowerCase()], group.trim().toLowerCase(), groupAlias?.trim().toLowerCase());
}

function markdown(text) {
  return String(text).replace(/[\r\n]+/g, " ").replace(/&/g, "&amp;")
    .replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/[\\`*_{}\[\]|#!~]/g, "\\$&");
}

function readNumber(text, location, { count = false, separator = ",", decimalComma = separator === ";", allowMissing = false } = {}) {
  const source = text.trim();
  if (allowMissing && (!source || source === "NA")) return null;
  const numeric = decimalComma ? source.replace(",", ".") : source;
  const plain = numeric.replace(/,/g, "");
  const value = Number(plain);
  if ((decimalComma && numeric.includes(","))
    || !/^[+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(numeric)
    || !Number.isFinite(value) || (count && (!Number.isSafeInteger(value) || value <= 0))) {
    const advice = decimalComma ? "Use a finite number with a decimal comma or point and no thousands separators, such as 0,25."
      : count ? 'Enter a positive whole number, such as 1250 or "1,250".'
        : 'Use a finite number with a decimal point and quote grouped thousands, such as "1,250.25".';
    throw new Error(`${location}: ${advice}`);
  }
  if (value === 0 && /[1-9]/.test(plain.split(/e/i, 1)[0])) {
    throw new Error(`${location}: nonzero value is too small to represent. Use a unit that gives a representable value.`);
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

function reportTable(rows, input, kind = "report", separator = ",") {
  const lineLabel = `${JSON.stringify(input)}: line`;
  const iterator = rows[Symbol.iterator]();
  const header = iterator.next().value;
  if (!header) throw new Error(`${lineLabel} 1, column 1: expected a CSV header`);
  const names = header.cells.map(cell => cell.trim().toLowerCase());
  const location = (row, index) => `${lineLabel} ${row.lines[index] ?? row.endLine}, column ${index + 1} (${JSON.stringify(header.cells[index])})`;
  const find = (name, advice, alias) => {
    let key = name.trim().toLowerCase();
    let index = names.indexOf(key);
    if (index === -1 && alias !== undefined) {
      key = alias.toLowerCase();
      index = names.indexOf(key);
    }
    if (!key || index === -1) {
      throw new Error(`${lineLabel} ${header.lines[0]}, column ${JSON.stringify(name)}: missing ${kind} header. ${advice}`);
    }
    const duplicate = names.indexOf(key, index + 1);
    if (duplicate !== -1) throw new Error(`${location(header, duplicate)}: duplicate header. Rename this column.`);
    return index;
  };
  function* records() {
    for (const row of iterator) {
      const { cells } = row;
      if (cells.length < names.length) {
        throw new Error(`${location(row, cells.length)}: missing field. Add the missing field to match the header.`);
      }
      if (cells.length > names.length) {
        const punctuation = separator === ";" ? "semicolons" : "commas";
        throw new Error(`${lineLabel} ${row.lines[names.length]}, column ${names.length + 1}: unexpected field. Quote values containing ${punctuation}.`);
      }
      yield row;
    }
  }
  const required = (row, index) => {
    const text = row.cells[index].trim();
    if (!text) throw new Error(`${location(row, index)}: fill in this cell.`);
    return text;
  };
  return { header, lineLabel, location, find, records, required };
}

function guardrailKey(keys) {
  return JSON.stringify(keys.map(key => key.trim().normalize("NFC")));
}

function displayUnit(unit) {
  return unit.toLowerCase() === "pp" ? "pp" : unit;
}

function readGuardrailPlan(path, allowEmpty = false) {
  const keys = [
    ["experiment_key", "experiment key"],
    ["variant_key", "variant key"],
    ["metric_key", "metric key"],
  ];
  const [group, groupAlias] = keys[0];
  const { rows, separator, directive } = readSourceCsv(path, group, "limit", groupAlias);
  const table = reportTable(rows, path, "plan", separator);
  const indices = keys.map(([name, alias]) => table.find(name, `Name the plan column ${name} or ${alias}.`, alias));
  const limitIndex = table.find("limit", "Add the maximum allowed worsening in a column named limit.");
  const unitIndex = table.find("unit", "Add each limit's unit in a column named unit.");
  const plan = new Map();
  for (const row of table.records()) {
    const rowKeys = indices.map(index => table.required(row, index));
    const key = guardrailKey(rowKeys);
    const location = table.location(row, indices[2]);
    if (plan.has(key)) throw new Error(`${location}: duplicate guardrail key ${key}. Keep one limit per experiment, variant, and metric.`);
    const limit = readNumber(row.cells[limitIndex], table.location(row, limitIndex), { separator });
    if (limit.value < 0) {
      throw new Error(`${table.location(row, limitIndex)}: enter a nonnegative limit. The result's bad direction sets the sign.`);
    }
    const unit = displayUnit(table.required(row, unitIndex));
    plan.set(key, {
      limit, unit, location, unitLocation: table.location(row, unitIndex), matched: false, cells: row.cells,
      armKey: guardrailKey(rowKeys.slice(0, 2)),
    });
  }
  if (!allowEmpty && !plan.size) {
    throw new Error(`${table.lineLabel} ${table.header.endLine + 1}, column ${indices[0] + 1}: add at least one guardrail plan row.`);
  }
  return { limits: plan, header: table.header.cells, separator, directive };
}

function guardrailIndices({ header, find, location }, groupIndex, variantKey, metricKey) {
  const advice = "Rename the column or select a header with --report-columns.";
  const indices = [groupIndex, find(variantKey, advice), find(metricKey, advice)];
  const duplicate = indices.find((index, i) => indices.indexOf(index) < i);
  if (duplicate !== undefined) {
    throw new Error(`${location(header, duplicate)}: use distinct experiment, variant, and metric key columns.`);
  }
  return indices;
}

function requireMatchedPlan(limits, input, { variants, weeklySummary } = {}) {
  for (const [key, entry] of limits) {
    if (entry.matched) continue;
    const absentVariant = variants && !variants.has(entry.armKey);
    if (absentVariant && !weeklySummary) continue;
    const planAdvice = absentVariant
      ? "If this variant is intentionally absent from the readout, run --filter-plan separately with the same readout and plan, then pass the filtered CSV to --guardrail-plan."
      : "Remove this row from the plan only if the guardrail is outside this batch.";
    throw new Error(`${entry.location}: no guardrail result matches planned key ${key} in ${JSON.stringify(input)}. `
      + `Add the missing guardrail result or correct the result keys. ${planAdvice}`);
  }
}

function readDirection(text, location) {
  const direction = text.trim().toLowerCase();
  if (direction !== "higher" && direction !== "lower") {
    throw new Error(`${location}: enter higher or lower for the direction that makes this guardrail worse.`);
  }
  return direction;
}

function checkInterval(low, high, location) {
  if (low && high && low.value > high.value) {
    throw new Error(`${location}: set the upper confidence limit at or above the lower limit.`);
  }
}

function findPlannedGuardrail(plan, keys, keyLocation, planPath) {
  const key = guardrailKey(keys);
  const entry = plan.get(key);
  if (!entry) {
    throw new Error(`${keyLocation}: no planned limit for guardrail ${key} in ${JSON.stringify(planPath)}. Add its limit or correct the keys.`);
  }
  if (entry.matched) {
    throw new Error(`${keyLocation}: duplicate guardrail key ${key}. Keep one result per experiment, variant, and metric.`);
  }
  return entry;
}

function compareGuardrail(plan, keys, { unit, direction, low, high }, { keyLocation, unitLocation, planPath }) {
  const entry = findPlannedGuardrail(plan, keys, keyLocation, planPath);
  if (entry.unit !== unit) {
    throw new Error(`${unitLocation}: unit ${JSON.stringify(unit)} differs from plan unit ${JSON.stringify(entry.unit)} at ${entry.unitLocation}. Use the same unit for the result and limit.`);
  }
  entry.matched = true;
  const { value, plain } = entry.limit;
  const higher = direction === "higher";
  const limit = {
    value: higher ? value : -value,
    plain: `${!higher && value !== 0 ? "-" : ""}${plain.replace(/^[+-]/, "")}`,
  };
  let status = "No interval";
  if (low && high) {
    const worst = higher ? high.value : -low.value;
    const best = higher ? low.value : -high.value;
    if (worst <= value) status = "Within limit";
    else if (best > value) status = "Beyond limit";
    else status = "Crosses limit";
  }
  return { keys, unit, direction, low, high, limit, status };
}

function writeGuardrailCsv(output, comparisons) {
  const headings = ["Experiment key", "Variant key", "Metric key", "Interval low", "Interval high",
    "Planned limit", "Worse direction", "Unit", "Limit check"];
  const rows = comparisons.map(({ keys, low, high, limit, direction, unit, status }) => [
    ...keys, low?.plain ?? "", high?.plain ?? "", limit.plain, direction === "higher" ? "Higher" : "Lower", unit, status,
  ]);
  const visible = headings.map((_, i) => i).filter(i => rows.some(row => row[i] !== ""));
  const csv = [headings, ...rows].map(row => encodeRow(visible.map(i => row[i]))).join("\r\n");
  // Excel recognizes a UTF-8 CSV on open when it starts with a BOM.
  writeNewFile(output, `\uFEFF${csv}\r\n`);
}

function limitText({ limit, direction }) {
  return `${direction === "higher" ? "≤" : "≥"} ${signed(limit)}`;
}

function writeDiscoveryReadout({ rows, q, sourceColumns, hasCensored }, { input, output, group, columns, mapping }) {
  const table = reportTable(rows, input, "readout");
  const { header, find, location, records, required } = table;
  const groupIndex = find(group, "Choose the experiment header with --group-column.");
  const mappingAdvice = "Choose a source header with --report-columns.";
  const adjustedIndex = find("p_adjusted");
  const rejectedIndex = find("rejected");
  const censoredIndex = hasCensored ? find(censoredColumn) : undefined;
  const findSource = (name, advice = mappingAdvice) => {
    const index = find(name, advice);
    if (index >= adjustedIndex) {
      throw new Error(`${location(header, index)}: generated BH column. ${mappingAdvice}`);
    }
    return index;
  };
  const metricIndex = findSource(columns.metric, mapping === undefined ? "Name the metric header Metric." : mappingAdvice);
  const names = header.cells.map(cell => cell.trim().toLowerCase());
  const optional = ["variant", "lift %"].filter(name => names.includes(name));
  const detailsIndices = [...new Set([...optional, ...columns.keys].map(name => findSource(name)))]
    .filter(index => index !== metricIndex);
  const resultHeadings = ["Adjusted p-value"];
  if (hasCensored) resultHeadings.push("P-value censored");
  const reservedHeadings = ["Metric", ...resultHeadings].map(name => name.toLowerCase());
  const detailHeadings = detailsIndices.map(index => {
    if (reservedHeadings.includes(names[index])) {
      throw new Error(`${location(header, index)}: this heading is already used in the readout. Rename the source header or remove it from keys.`);
    }
    return header.cells[index].trim();
  });
  const headings = ["Metric", ...detailHeadings, ...resultHeadings];

  let discoveries = 0;
  const experiments = new Map();
  for (const row of records()) {
    const name = required(row, groupIndex);
    const key = name.normalize("NFC");
    if (!experiments.has(key)) experiments.set(key, { name, total: 0, missing: 0, discoveries: [] });
    const experiment = experiments.get(key);
    experiment.total++;
    const { cells } = row;
    const decision = cells[rejectedIndex];
    if (!decision) experiment.missing++;
    if (decision !== "true") continue;
    const details = [required(row, metricIndex), ...detailsIndices.map(index => cells[index]), cells[adjustedIndex]];
    if (hasCensored) details.push(cells[censoredIndex]);
    experiment.discoveries.push(tableRow(details));
    discoveries++;
  }

  const summary = `${counted(discoveries, "discovery", "discoveries")} in ${counted(experiments.size, "experiment")}.`;
  const report = ["# Weekly experiment readout", "", `**${summary}**`, "",
    `BH target q = ${q} within each experiment. Group column: ${markdown(sourceColumns.group)}. P-value column: ${markdown(sourceColumns.p)}.`];
  if (hasCensored) report.push("Censored p-values were adjusted at their upper bounds.");
  report.push("");
  for (const experiment of experiments.values()) {
    const { name, total, missing, discoveries: results } = experiment;
    const missingNote = missing ? ` (${missing} without ${missing === 1 ? "a p-value" : "p-values"})` : "";
    report.push(`## Experiment ${markdown(name)}`, "",
      `${counted(results.length, "discovery", "discoveries")} out of ${counted(total, "test")}${missingNote}.`, "");
    if (results.length) report.push(tableRow(headings), tableRow(headings.map(() => "---")), results.join("\n"), "");
  }
  writeNewFile(output, report.join("\n"));
  return summary;
}

function writeReport(rows, { input, output, columns, group, q, ciLevel, includePlanned, plan, markdownReport = true, runRecord = [], decimalComma = false }) {
  const table = reportTable(rows, input);
  const { header, lineLabel, location, find, records, required } = table;
  const groupIndex = find(group, "Choose the original family header with --group-column.");
  const adjustedIndex = find("p_adjusted", "Use a CSV written by --apply.");
  const rejectedIndex = find("rejected", "Use a CSV written by --apply.");
  const hasCensored = header.cells.some(cell => cell.trim().toLowerCase() === censoredColumn);
  const censoredIndex = hasCensored ? find(censoredColumn, "Use a CSV written by --apply.") : undefined;
  const { fields, keys, variantKey, metricKey } = reportFields(columns, includePlanned, markdownReport);
  const mappingAdvice = "Rename the column or select a header with --report-columns.";
  const mapped = Object.fromEntries(Object.entries(fields).map(([field, name]) => [field, find(name, mappingAdvice)]));
  const limits = plan === undefined ? null : readGuardrailPlan(plan).limits;
  const matchIndices = limits ? guardrailIndices(table, groupIndex, variantKey, metricKey) : [];
  let keyIndices = markdownReport ? keys.map(name => find(name, mappingAdvice)) : [];
  if (limits && markdownReport) keyIndices = [...new Set([...keyIndices, ...matchIndices.slice(1)])];
  const keyHeadings = keyIndices.map(index => header.cells[index].trim());
  const keyPositions = keyIndices.map((_, position) => position);
  const datePosition = keyHeadings.findIndex(name => /^readout[ _]date$/i.test(name));
  const dateIndex = keyIndices[datePosition];

  const experiments = new Map();
  const users = new Intl.NumberFormat("en-US");
  const units = new Set();
  const comparisons = [];
  let discoveries = 0;
  let worsening = 0;
  let plannedCount = 0;
  for (const row of records()) {
    const { cells } = row;
    const requireCell = index => required(row, index);
    const name = requireCell(groupIndex);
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
    let censored;
    if (markdownReport && hasCensored) {
      censored = cells[censoredIndex].trim().toLowerCase();
      if (missing && censored) {
        throw new Error(`${location(row, censoredIndex)}: Leave this cell blank when the adjusted p-value and decision are blank.`);
      }
      if (!missing && censored !== "true" && censored !== "false") {
        throw new Error(`${location(row, censoredIndex)}: Enter true for a p-value bound or false for an exact p-value.`);
      }
    }
    const discovery = rejected === "true";
    let role = includePlanned ? requireCell(mapped.role) : undefined;
    const planned = includePlanned && ["primary", "guardrail"].includes(role.toLowerCase());
    if (!discovery && !planned) continue;

    const compare = limits && role?.toLowerCase() === "guardrail";
    if (!markdownReport && !compare) continue;

    const number = (field, count = false, allowMissing = missing) =>
      readNumber(cells[mapped[field]], location(row, mapped[field]), { count, decimalComma, allowMissing });
    const metric = markdownReport ? requireCell(mapped.metric) : "";
    role ??= requireCell(mapped.role);
    let unit = missing && !compare ? "" : requireCell(mapped.unit);
    const effect = markdownReport ? number("effect", false, missing || compare) : null;
    const low = number("low", false, missing || compare);
    const high = number("high", false, missing || compare);
    if (missing && !unit && (effect || low || high)) unit = requireCell(mapped.unit);
    checkInterval(low, high, location(row, mapped.high));
    const isGuardrail = role.toLowerCase() === "guardrail";
    let direction;
    if (compare || (discovery && isGuardrail)) {
      direction = readDirection(cells[mapped.direction], location(row, mapped.direction));
    }
    const unitLabel = displayUnit(unit);
    let comparison;
    if (compare) {
      for (const index of matchIndices) requireCell(index);
      comparison = compareGuardrail(limits, matchIndices.map(index => cells[index]),
        { unit: unitLabel, direction, low, high },
        { keyLocation: location(row, matchIndices[2]), unitLocation: location(row, mapped.unit), planPath: plan });
      comparisons.push(comparison);
      if (!markdownReport) continue;
    }
    let guardrail = "";
    if (discovery && isGuardrail && effect) {
      if (effect.value === 0) guardrail = "No change";
      else guardrail = (effect.value > 0) === (direction === "higher") ? "Worsened" : "Improved";
    }
    if (unitLabel) units.add(unitLabel);
    const change = effect || low || high ? `${signed(effect)} [${signed(low)}, ${signed(high)}]` : "—";
    const adjustedValue = missing ? "—" : Number(adjusted.toPrecision(3));
    const keyValues = keyIndices.map(index => cells[index]);
    const details = {
      labels: [metric, role], change, unit: unitLabel, adjustedValue, keyValues, comparison, censored,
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

  let review, reviewSummary;
  if (limits) {
    requireMatchedPlan(limits, input);
    review = comparisons.filter(row => row.status !== "Within limit");
    const countStatus = status => review.filter(row => row.status === status).length;
    reviewSummary = `${review.length} of ${counted(comparisons.length, "guardrail")} ${review.length === 1 ? "needs" : "need"} review (${countStatus("Crosses limit")} crossing, ${countStatus("Beyond limit")} beyond, ${countStatus("No interval")} without a complete interval).`;
    if (!markdownReport) {
      writeGuardrailCsv(output, comparisons);
      return reviewSummary;
    }
  }

  const plannedNote = includePlanned ? ` ${counted(plannedCount, "planned result")} shown.` : "";
  const summary = `${counted(discoveries, "discovery", "discoveries")} in ${counted(experiments.size, "experiment")}. ${counted(worsening, "guardrail")} with BH-significant worsening.${plannedNote}`;
  const countColumns = includePlanned ? [] : [
    { field: "control", heading: "Control users" },
    { field: "variant", heading: "Variant users" },
  ];
  const resultHeadings = [`Change (${ciLevel}% CI)`, "Adjusted p-value"];
  if (includePlanned) resultHeadings.push("BH result");
  if (hasCensored) resultHeadings.push("P-value censored");
  const report = ["# Experiment results", "", `**${reviewSummary ? `${reviewSummary} ${summary}` : summary}**`, "",
    `BH target q = ${q} within each experiment. Group column: ${markdown(header.cells[groupIndex].trim())}.`,
    "Changes are variant minus control. The source intervals are marginal."];
  const [sharedUnit] = units.size === 1 ? units : [];
  if (includePlanned) {
    const planSource = limits ? ` Plan file ${markdown(basename(plan))}.` : "";
    report.push("", `Source file ${markdown(basename(input))}.${planSource} fdr-cliff ${version}.`);
  }
  if (sharedUnit) report.push(`Change units are ${markdown(sharedUnit)}.`);
  if (limits) {
    report.push("Compare each source interval with its planned limit. Use the team's release criteria for decisions.", "");
    if (runRecord.length) report.push(...runRecord, "");
    report.push("## Guardrails to review", "");
    if (review.length) {
      const headings = ["Experiment key", "Variant key", "Metric key", `Interval (${ciLevel}% CI)`, "Planned limit", "Limit check"];
      report.push(tableRow(headings), tableRow(headings.map(() => "---")));
      for (const row of review) {
        const interval = row.low || row.high ? `[${signed(row.low)}, ${signed(row.high)}]` : "—";
        const intervalWithUnit = sharedUnit ? interval : `${interval} ${row.unit}`;
        report.push(tableRow([...row.keys, intervalWithUnit, limitText(row), row.status]));
      }
    } else {
      report.push("All guardrail intervals are within their limits.");
    }
  } else if (includePlanned) {
    report.push("Compare guardrail intervals with the limits in the experiment plan.");
  }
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
    const showLimits = limits && displayed.some(row => row.comparison);
    headings.push(...varyingCounts.map(column => column.heading), ...resultHeadings);
    if (showLimits) headings.push("Planned limit", "Limit check");
    headings.push(...visibleKeys.map(position => keyHeadings[position]));
    report.push(tableRow(headings), tableRow(headings.map(() => "---")));
    for (const { labels, counts, change, unit, adjustedValue, decision, keyValues, comparison, censored } of displayed) {
      const rowCounts = varyingCounts.map(column => users.format(counts[column.field]));
      const results = [unit && !sharedUnit ? `${change} ${unit}` : change, adjustedValue];
      if (includePlanned) results.push(decision);
      if (hasCensored) results.push(censored);
      if (showLimits) results.push(comparison ? limitText(comparison) : "", comparison?.status ?? "");
      report.push(tableRow([...labels, ...rowCounts, ...results, ...visibleKeys.map(position => keyValues[position])]));
    }
    report.push("");
  }
  writeNewFile(output, report.join("\n"));
  return reviewSummary ? `${reviewSummary} ${summary}` : summary;
}

module.exports = {
  checkMarkdownHeaders, readReportCsv, readSourceCsv, readReportColumns, writeDiscoveryReadout, writeReport,
  reportTable, guardrailKey, guardrailIndices, readGuardrailPlan, findPlannedGuardrail, requireMatchedPlan,
  readNumber, checkInterval, readDirection, displayUnit, compareGuardrail, limitText, markdown, signed,
};
