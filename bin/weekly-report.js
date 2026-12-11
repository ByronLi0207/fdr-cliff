"use strict";

const { basename } = require("node:path");
const { encodeRow, writeNewFile } = require("./apply-csv.js");
const {
  readReportCsv, reportTable, guardrailKey, guardrailIndices, readGuardrailPlan, findPlannedGuardrail, requireMatchedPlan,
  readNumber, checkInterval, readDirection, displayUnit, compareGuardrail, markdown, signed,
} = require("./report-csv.js");
const { version } = require("../package.json");

const mappingAdvice = "Rename the column or select a header with --report-columns.";

function readReadout(input, columns, group) {
  const table = reportTable(readReportCsv(input), input, "readout");
  const groupIndex = table.find(group, "Choose the experiment key with --group-column.");
  const keys = guardrailIndices(table, groupIndex, columns.variantKey, columns.metricKey);
  const role = table.find(columns.role, mappingAdvice);
  return { table, keys, role };
}

function readKeys(table, row, indices) {
  for (const index of indices) table.required(row, index);
  return indices.map(index => row.cells[index]);
}

function visibleColumns(headings, rows) {
  return headings.map((_, i) => i).filter(i => !rows.length || rows.some(row => String(row[i]).trim() !== ""));
}

function writeCsv(output, headings, rows) {
  const visible = visibleColumns(headings, rows);
  const csv = [headings, ...rows].map(row => encodeRow(visible.map(i => row[i]))).join("\r\n");
  writeNewFile(output, `\uFEFF${csv}\r\n`);
}

function filterPlan({ input, output, columns, group, plan }) {
  const { table, keys, role } = readReadout(input, columns, group);
  const { header, limits } = readGuardrailPlan(plan, true);
  const armKeyIndices = keys.slice(0, 2);
  const variants = new Set();
  for (const row of table.records()) {
    const kind = table.required(row, role).toLowerCase();
    const variantKeys = readKeys(table, row, armKeyIndices);
    variants.add(guardrailKey(variantKeys));
    if (kind !== "guardrail") continue;
    const metricKey = table.required(row, keys[2]);
    const entry = findPlannedGuardrail(limits, [...variantKeys, metricKey], table.location(row, keys[2]), plan);
    entry.matched = true;
  }
  const rows = Array.from(limits.values()).filter(entry => variants.has(entry.armKey)).map(entry => entry.cells);
  writeCsv(output, header, rows);
  return `Kept ${rows.length} of ${limits.size} plan rows for this readout.`;
}

function writeWeeklyReport({ input, output, columns, group, plan, ciLevel, markdownReport, runRecord, mapping }) {
  const { table, keys, role } = readReadout(input, columns, group);
  const { limits } = readGuardrailPlan(plan, true);
  const armKeyIndices = keys.slice(0, 2);
  const fields = ["owner", "date", "effect", "low", "high", "unit", "direction"];
  const mapped = Object.fromEntries(fields.map(field => [field, table.find(columns[field], mappingAdvice)]));
  if (columns.metric !== "metric" || table.header.cells.some(cell => cell.trim().toLowerCase() === "metric")) {
    mapped.metric = table.find(columns.metric, mappingAdvice);
  }

  const variants = new Map();
  for (const row of table.records()) {
    const { cells } = row;
    const kind = table.required(row, role).toLowerCase();
    const variantKeys = readKeys(table, row, armKeyIndices);
    const armKey = guardrailKey(variantKeys);
    if (!variants.has(armKey)) {
      variants.set(armKey, { keys: variantKeys, owner: "", date: "", crossing: 0, beyond: 0, missing: 0, total: 0 });
    }
    const variant = variants.get(armKey);
    const owner = cells[mapped.owner];
    const date = cells[mapped.date];
    if (!variant.owner.trim() || (kind === "primary" && owner.trim())) variant.owner = owner;
    if (!variant.date.trim() || (kind === "primary" && date.trim())) variant.date = date;
    if (kind !== "primary" && kind !== "guardrail") continue;

    const number = field => {
      const text = cells[mapped[field]];
      return text.trim() ? readNumber(text, table.location(row, mapped[field])) : null;
    };
    const low = number("low");
    const high = number("high");
    checkInterval(low, high, table.location(row, mapped.high));
    table.required(row, keys[2]);
    if (kind === "primary") {
      if (variant.primary) {
        throw new Error(`${table.location(row, role)}: more than one primary metric for ${armKey}. Mark one metric as primary for this variant.`);
      }
      const effect = number("effect");
      const unit = effect || low || high ? displayUnit(table.required(row, mapped.unit)) : displayUnit(cells[mapped.unit].trim());
      variant.keys = variantKeys;
      variant.primary = { key: cells[keys[2]], label: cells[mapped.metric] ?? "", effect, low, high, unit };
      continue;
    }

    const comparison = compareGuardrail(limits, [...variantKeys, cells[keys[2]]], {
      unit: displayUnit(table.required(row, mapped.unit)),
      direction: readDirection(cells[mapped.direction], table.location(row, mapped.direction)),
      low, high,
    }, { keyLocation: table.location(row, keys[2]), unitLocation: table.location(row, mapped.unit), planPath: plan });
    variant.total++;
    if (comparison.status === "Crosses limit") variant.crossing++;
    if (comparison.status === "Beyond limit") variant.beyond++;
    if (comparison.status === "No interval") variant.missing++;
  }
  requireMatchedPlan(limits, input);
  if (!variants.size) {
    throw new Error(`${table.lineLabel} ${table.header.endLine + 1}, column ${keys[0] + 1}: add at least one readout row.`);
  }

  let review = 0;
  const arms = Array.from(variants.values(), variant => {
    const { crossing, beyond, missing, primary, total } = variant;
    const complete = primary?.effect && primary.low && primary.high;
    let status = "All guardrails within limits";
    if (crossing || beyond || missing) status = "Review guardrails";
    else if (!complete) status = "Missing primary readout";
    else if (!total) status = "No guardrails planned";
    if (status !== "All guardrails within limits") review++;
    return { ...variant, status };
  });
  const summary = `${review} of ${arms.length} ${arms.length === 1 ? "variant needs" : "variants need"} review.`;
  const units = new Set(arms.map(arm => arm.primary?.unit).filter(Boolean));
  const [sharedUnit] = units.size === 1 ? units : [];
  const unitNote = sharedUnit ? ` Primary change unit: ${sharedUnit}.` : "";
  const settings = `Source intervals: ${ciLevel}% confidence.${unitNote}`;
  const source = `Readout: ${basename(input)}. Plan: ${basename(plan)}.${mapping ? ` Columns: ${basename(mapping)}.` : ""} fdr-cliff ${version}.`;
  const keyHeadings = ["Experiment key", "Variant key", "Review status", "Owner", "Readout date"];
  const countHeadings = ["Crossing limit", "Beyond limit", "No interval", "Planned guardrails"];
  if (!markdownReport) {
    const headings = [...keyHeadings, "Primary metric key", "Primary metric",
      "Primary change", "Interval low", "Interval high", "Change unit", ...countHeadings];
    const rows = arms.map(({ keys, status, owner, date, primary = {}, crossing, beyond, missing, total }) => [
      ...keys, status, owner, date, primary.key ?? "", primary.label ?? "",
      primary.effect?.plain ?? "", primary.low?.plain ?? "", primary.high?.plain ?? "", primary.unit ?? "",
      crossing, beyond, missing, total,
    ]);
    writeCsv(output, headings, rows);
    return { summary, context: `${settings} ${source}` };
  }

  const tableRow = cells => `| ${cells.map(markdown).join(" | ")} |`;
  const mdHeadings = [...keyHeadings, "Primary metric", "Change and interval", ...countHeadings];
  const mdRows = arms.map(({ keys, status, owner, date, primary = {}, crossing, beyond, missing, total }) => {
    const label = primary.label && primary.label !== primary.key ? `${primary.label} (${primary.key})` : primary.key ?? "";
    const change = primary.effect || primary.low || primary.high
      ? `${signed(primary.effect)} [${signed(primary.low)}, ${signed(primary.high)}]${!sharedUnit && primary.unit ? ` ${primary.unit}` : ""}` : "";
    return [...keys, status, owner, date, label, change, crossing, beyond, missing, total];
  });
  const visible = visibleColumns(mdHeadings, mdRows);
  const report = ["# Weekly experiment review", "", `**${summary}**`, "",
    `Changes are variant minus control. ${markdown(settings)}`, markdown(source), "",
    ...runRecord, ...(runRecord.length ? [""] : []),
    tableRow(visible.map(i => mdHeadings[i])), tableRow(visible.map(() => "---")),
    ...mdRows.map(row => tableRow(visible.map(i => row[i]))), "",
  ];
  writeNewFile(output, report.join("\n"));
  return { summary };
}

module.exports = { filterPlan, writeWeeklyReport };
