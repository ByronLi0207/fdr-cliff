"use strict";

const { basename } = require("node:path");
const { encodeRow, writeNewFile } = require("./apply-csv.js");
const {
  readSourceCsv, reportTable, guardrailKey, guardrailIndices, readGuardrailPlan, findPlannedGuardrail, requireMatchedPlan,
  readNumber, checkInterval, readDirection, displayUnit, compareGuardrail, limitText, markdown, signed,
} = require("./report-csv.js");
const { version } = require("../package.json");

const mappingAdvice = "Rename the column or select a header with --report-columns.";

function readReadout(input, columns, group) {
  const { rows, separator } = readSourceCsv(input, group, columns.role);
  const table = reportTable(rows, input, "readout", separator);
  const groupIndex = table.find(group, "Choose the experiment key with --group-column.");
  const keys = guardrailIndices(table, groupIndex, columns.variantKey, columns.metricKey);
  const role = table.find(columns.role, mappingAdvice);
  return { table, keys, role, separator };
}

function readKeys(table, row, indices) {
  for (const index of indices) table.required(row, index);
  return indices.map(index => row.cells[index]);
}

function visibleColumns(headings, rows) {
  return headings.map((_, i) => i).filter(i => !rows.length || rows.some(row => String(row[i]).trim() !== ""));
}

function writeCsv(output, headings, rows, { separator = ",", directive } = {}) {
  const visible = visibleColumns(headings, rows);
  const records = [headings, ...rows].map(row => encodeRow(visible.map(i => row[i]), separator));
  if (directive) records.unshift(directive);
  writeNewFile(output, `\uFEFF${records.join("\r\n")}\r\n`);
}

const tableRow = cells => `| ${cells.map(markdown).join(" | ")} |`;

function issueTable(issues, sourceHeadings) {
  if (!issues.length) return ["No guardrail issues found.", ""];
  const units = new Set(issues.map(issue => issue.unit));
  const [sharedUnit] = units.size === 1 ? units : [];
  const headings = ["Experiment key", "Variant key", "Guardrail", "Owner", ...sourceHeadings, "Interval", "Planned limit", "Limit check"];
  const rows = issues.map(({ keys, label, owner, sourceKeys, unit, low, high, limit, direction, status }) => [
    ...keys.slice(0, 2), label && label !== keys[2] ? `${label} (${keys[2]})` : keys[2], owner, ...sourceKeys,
    `${low || high ? `[${signed(low)}, ${signed(high)}]` : "—"}${sharedUnit ? "" : ` ${unit}`}`,
    limitText({ limit, direction }), status,
  ]);
  const visible = visibleColumns(headings, rows);
  return [
    ...(sharedUnit ? [`Guardrail unit: ${markdown(sharedUnit)}.`, ""] : []),
    tableRow(visible.map(i => headings[i])), tableRow(visible.map(() => "---")),
    ...rows.map(row => tableRow(visible.map(i => row[i]))), "",
  ];
}

function filterPlan({ input, output, columns, group, plan }) {
  const { table, keys, role } = readReadout(input, columns, group);
  const { header, limits, separator, directive } = readGuardrailPlan(plan, true);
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
  writeCsv(output, header, rows, { separator, directive });
  return `Kept ${rows.length} of ${limits.size} plan rows for this readout.`;
}

function writeWeeklyReport({ input, output, columns, group, plan, ciLevel, markdownReport, weeklySummary, reviewDetails, runRecord, mapping }) {
  const { table, keys, role, separator } = readReadout(input, columns, group);
  const { limits } = readGuardrailPlan(plan, true);
  const armKeyIndices = keys.slice(0, 2);
  const fields = ["owner", "date", "effect", "low", "high", "unit", "direction"];
  const mapped = Object.fromEntries(fields.map(field => [field, table.find(columns[field], mappingAdvice)]));
  if (columns.metric !== "metric" || table.header.cells.some(cell => cell.trim().toLowerCase() === "metric")) {
    mapped.metric = table.find(columns.metric, mappingAdvice);
  }
  const issueColumns = reviewDetails
    ? [...new Set(columns.keys.map(name => table.find(name, mappingAdvice)))]
      .filter(index => !keys.includes(index) && index !== mapped.owner && index !== mapped.metric)
    : [];
  const issueHeadings = issueColumns.map(index => table.header.cells[index].trim());

  const variants = new Map();
  const issues = [];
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
      return text.trim() ? readNumber(text, table.location(row, mapped[field]), { separator }) : null;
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
    if (reviewDetails && comparison.status !== "Within limit") {
      const sourceKeys = issueColumns.map(index => cells[index]);
      issues.push({ ...comparison, label: cells[mapped.metric]?.trim() ?? "", owner, sourceKeys, variant });
    }
  }
  requireMatchedPlan(limits, input, { variants, weeklySummary });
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
  const summaries = [];
  if (weeklySummary) {
    summaries.push(`${review} of ${arms.length} ${arms.length === 1 ? "variant needs" : "variants need"} review.`);
  }
  if (reviewDetails) {
    const total = arms.reduce((count, arm) => count + arm.total, 0);
    summaries.push(`${issues.length} of ${total} ${total === 1 ? "guardrail" : "guardrails"} ${issues.length === 1 ? "needs" : "need"} review.`);
    for (const issue of issues) if (!issue.owner.trim()) issue.owner = issue.variant.owner;
  }
  const summary = summaries.join(" ");
  const units = new Set(arms.map(arm => arm.primary?.unit).filter(Boolean));
  const [sharedUnit] = units.size === 1 ? units : [];
  const unitNote = weeklySummary && sharedUnit ? ` Primary change unit: ${sharedUnit}.` : "";
  const settings = `Source intervals: ${ciLevel}% confidence.${unitNote}`;
  const source = `Readout: ${basename(input)}. Plan: ${basename(plan)}.${mapping ? ` Columns: ${basename(mapping)}.` : ""} fdr-cliff ${version}.`;
  const ciHeading = "Source CI level";
  const ciValue = `${ciLevel}%`;
  if (!weeklySummary) {
    if (markdownReport) {
      writeNewFile(output, ["# Guardrails to review", "", `**${summary}**`, "",
        `Changes are variant minus control. ${markdown(settings)}`, markdown(source), "",
        ...runRecord, ...(runRecord.length ? [""] : []), ...issueTable(issues, issueHeadings)].join("\n"));
      return { summary };
    }
    const headings = ["Experiment key", "Variant key", "Metric key", "Metric", "Owner", ...issueHeadings, "Interval low", "Interval high",
      "Planned limit", "Worse when", "Unit", "Limit check", ciHeading];
    const rows = issues.map(({ keys, label, owner, sourceKeys, low, high, limit, direction, unit, status }) => [
      ...keys, label, owner, ...sourceKeys, low?.plain ?? "", high?.plain ?? "", limit.plain,
      direction === "higher" ? "Higher" : "Lower", unit, status, ciValue,
    ]);
    writeCsv(output, headings, rows);
    return { summary, context: `${settings} ${source}` };
  }
  const keyHeadings = ["Experiment key", "Variant key", "Review status", "Owner", "Readout date"];
  const countHeadings = ["Crossing limit", "Beyond limit", "No interval", "Planned guardrails"];
  if (!markdownReport) {
    const headings = [...keyHeadings, "Primary metric key", "Primary metric",
      "Primary change", "Interval low", "Interval high", "Change unit", ...countHeadings, ciHeading];
    const rows = arms.map(({ keys, status, owner, date, primary = {}, crossing, beyond, missing, total }) => [
      ...keys, status, owner, date, primary.key ?? "", primary.label ?? "",
      primary.effect?.plain ?? "", primary.low?.plain ?? "", primary.high?.plain ?? "", primary.unit ?? "",
      crossing, beyond, missing, total, ciValue,
    ]);
    writeCsv(output, headings, rows);
    return { summary, context: `${settings} ${source}` };
  }

  const mdHeadings = [...keyHeadings, "Primary metric", "Change and interval", ...(reviewDetails ? ["Guardrails"] : countHeadings)];
  const mdRows = arms.map(({ keys, status, owner, date, primary = {}, crossing, beyond, missing, total }) => {
    const label = primary.label && primary.label !== primary.key ? `${primary.label} (${primary.key})` : primary.key ?? "";
    const change = primary.effect || primary.low || primary.high
      ? `${signed(primary.effect)} [${signed(primary.low)}, ${signed(primary.high)}]${!sharedUnit && primary.unit ? ` ${primary.unit}` : ""}` : "";
    if (!reviewDetails) return [...keys, status, owner, date, label, change, crossing, beyond, missing, total];
    const counts = [crossing && `${crossing} crossing`, beyond && `${beyond} beyond`, missing && `${missing} without interval`];
    return [...keys, status, owner, date, label, change, `${counts.filter(Boolean).join(", ") || 0} / ${total}`];
  });
  const visible = visibleColumns(mdHeadings, mdRows);
  const report = ["# Weekly experiment review", "", `**${summary}**`, "",
    `Changes are variant minus control. ${markdown(settings)}`, markdown(source), "",
    ...runRecord, ...(runRecord.length ? [""] : []),
    tableRow(visible.map(i => mdHeadings[i])), tableRow(visible.map(() => "---")),
    ...mdRows.map(row => tableRow(visible.map(i => row[i]))), "",
  ];
  if (reviewDetails) report.push("## Guardrails to review", "", ...issueTable(issues, issueHeadings));
  writeNewFile(output, report.join("\n"));
  return { summary };
}

module.exports = { filterPlan, writeWeeklyReport };
