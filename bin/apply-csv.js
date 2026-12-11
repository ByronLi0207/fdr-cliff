"use strict";

const { closeSync, openSync, readFileSync, unlinkSync, writeFileSync } = require("node:fs");
const { bhAdjustDecimals, decimalRatio } = require("../docs/core.js");

const defaultPColumns = ["p_value", "p.value", "p-value", "p value"];
const outputColumns = ["p_adjusted", "rejected"];
const censoredColumn = "p_value_censored";
const utf8Bom = Buffer.from("\uFEFF");

function detectSeparator(text, lineLabel, columnNames, groupName, groupAlias) {
  let quoted = false;
  let commas = 0;
  let semicolons = 0;
  // Inspect the first nonblank logical record, ignoring separators inside quotes.
  for (let i = text.search(/\S/); i >= 0 && i < text.length; i++) {
    const char = text[i];
    if (char === '"') quoted = !quoted;
    if (quoted) continue;
    if (char === "\r" || char === "\n") break;
    if (char === ",") commas++;
    if (char === ";") semicolons++;
  }
  if (!semicolons) return ",";
  // A delimiter character can also occur in an unquoted header of the other dialect.
  const probe = separator => {
    const rows = csvRows(text, lineLabel, separator);
    try {
      const header = rows.next().value;
      const names = header?.cells.map(cell => cell.trim().toLowerCase()) ?? [];
      const group = names.includes(groupName) || names.includes(groupAlias);
      return { header, rows, group, columnIndex: names.findIndex(name => columnNames.includes(name)) };
    } catch {
      return { group: false, columnIndex: -1 };
    }
  };
  const comma = probe(",");
  const semicolon = probe(";");
  if (comma.group !== semicolon.group) return comma.group ? "," : ";";
  const commaMatches = comma.columnIndex !== -1;
  const semicolonMatches = semicolon.columnIndex !== -1;
  if (commaMatches !== semicolonMatches) return commaMatches ? "," : ";";
  if (commaMatches) {
    const widthsMatch = ({ header, rows }) => {
      try {
        for (const row of rows) {
          if (row.cells.length !== header.cells.length) return false;
        }
        return true;
      } catch {
        return false;
      }
    };
    const commaFits = widthsMatch(comma);
    const semicolonFits = widthsMatch(semicolon);
    if (commaFits !== semicolonFits) return commaFits ? "," : ";";
    if (commaFits) {
      const { header, columnIndex } = comma;
      throw new Error(`${lineLabel} ${header.lines[columnIndex]}, column ${columnIndex + 1} (${JSON.stringify(header.cells[columnIndex])}): ambiguous CSV delimiter. `
        + "Both commas and semicolons fit this file. Quote headers containing those characters or add sep=, or sep=; on the first line.");
    }
  }
  return semicolons > commas ? ";" : ",";
}

function csvInput(text, lineLabel, columnNames, groupName, groupAlias) {
  const directive = /^sep=([;,])(?=\r|\n|$)/i.exec(text);
  // Keep the line ending so diagnostics continue to count the directive line.
  const body = directive ? text.slice(directive[0].length) : text;
  const separator = directive?.[1] ?? detectSeparator(body, lineLabel, columnNames, groupName, groupAlias);
  return { rows: csvRows(body, lineLabel, separator), separator, directive: directive?.[0] };
}

function* csvRows(text, lineLabel, separator = ",") {
  // A field is quoted with escaped double quotes, or ends at the next delimiter.
  const field = separator === ";" ? /("(?:[^"]|"")*"|[^";\r\n]*)(;|\r\n|\r|\n|$)/y
    : separator === "\t" ? /("(?:[^"]|"")*"|[^"\t\r\n]*)(\t|\r\n|\r|\n|$)/y
      : /("(?:[^"]|"")*"|[^",\r\n]*)(,|\r\n|\r|\n|$)/y;
  let line = 1;
  let cells = [];
  let lines = [];
  let hasContent = false;
  while (field.lastIndex < text.length || cells.length > 0) {
    const match = field.exec(text);
    if (!match) {
      const format = separator === "\t" ? "TSV" : "CSV";
      throw new Error(`${lineLabel} ${line}, column ${cells.length + 1}: invalid ${format} quoting. Enclose the whole field in double quotes and double any literal double quotes inside it.`);
    }
    const [, raw, delimiter] = match;
    hasContent ||= raw.trim() !== "";
    lines.push(line);
    cells.push(raw.startsWith('"') ? raw.slice(1, -1).replace(/""/g, '"') : raw);
    line += (raw.match(/\r\n|\r|\n/g) || []).length;
    if (delimiter === separator) continue;
    if (hasContent) yield { cells, lines, endLine: line };
    cells = [];
    lines = [];
    hasContent = false;
    if (delimiter) line++;
  }
}

function probability(text, location, underflowAdvice = "") {
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(text);
  const invalid = `${location}: enter a value from 0 to 1, such as 0.01 or 1e-2`;
  if (!match) throw new Error(invalid);
  const [, sign, whole, fraction = "", exponent = "0"] = match;
  if (!whole && !fraction) throw new Error(invalid);
  const digits = (whole + fraction).replace(/^0+/, "");
  if (!digits) return 0;
  // Check the original decimal range before conversion can round it to 0 or 1.
  const decimalPoint = Number(exponent) + digits.length - fraction.length;
  if (sign === "-" || decimalPoint > 1 || (decimalPoint === 1 && !/^10*$/.test(digits))) {
    throw new Error(invalid);
  }
  const value = Number(text);
  if (value === 0) throw new Error(`${location}: nonzero probability is too small to represent${underflowAdvice}`);
  return value;
}

function csvTarget(target) {
  const text = target.trim();
  const display = String(probability(text, "--q"));
  const [original, originalScale] = decimalRatio(text);
  const [rounded, roundedScale] = decimalRatio(display);
  return original * roundedScale === rounded * originalScale ? display : text;
}

function encodeRow(cells, separator = ",") {
  return cells.map(cell => {
    const text = String(cell);
    return text.includes(separator) || /["\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }).join(separator);
}

function writeNewFile(output, content) {
  let fd;
  try {
    fd = openSync(output, "wx");
  } catch (error) {
    if (error.code === "EEXIST") {
      throw new Error(`output file ${JSON.stringify(output)} already exists. Use a new path with --out.`);
    }
    throw error;
  }
  try {
    try {
      writeFileSync(fd, content);
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    unlinkSync(output);
    throw error;
  }
}

function applyCsv(input, output, pColumn, target = "0.05", groupColumn, keepMissing = false, { checkHeader, tabSeparated } = {}) {
  const q = csvTarget(target);
  if (pColumn?.trim() === "") throw new Error("--p-column requires a nonblank header name");
  const groupName = groupColumn?.trim().toLowerCase();
  if (groupName === "") throw new Error("--group-column requires a nonblank header name");
  const grouped = groupName !== undefined;
  const inputLabel = grouped ? `${JSON.stringify(input)}: ` : "";
  const lineLabel = `${inputLabel}line`;
  const bytes = readFileSync(input);
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    const format = tabSeparated ? "TSV" : "CSV";
    throw new Error(`${inputLabel}input must be a UTF-8 ${format} file${grouped ? `. Export the input as UTF-8 ${format}.` : ""}`);
  }
  const pNames = pColumn === undefined ? defaultPColumns : [pColumn.trim().toLowerCase()];
  const { rows, separator } = tabSeparated ? { rows: csvRows(text, lineLabel, "\t"), separator: "\t" }
    : csvInput(text, lineLabel, pNames, groupName);
  const header = rows.next().value;
  if (!header) throw new Error(`${lineLabel} 1, column 1: expected a ${tabSeparated ? "TSV" : "CSV"} header`);
  const names = header.cells.map(cell => cell.trim().toLowerCase());
  if (pColumn === undefined && !names.includes(defaultPColumns[0])) {
    const first = names.findIndex(name => pNames.includes(name));
    const other = names.findIndex(name => name !== names[first] && pNames.includes(name));
    if (other !== -1) {
      throw new Error(`${lineLabel} ${header.lines[other]}, column ${other + 1} (${JSON.stringify(header.cells[other])}): `
        + `ambiguous p-value header, also found column ${first + 1} (${JSON.stringify(header.cells[first])}). `
        + "Select the intended header with --p-column or rename the intended column to p_value.");
    }
  }
  const selectedColumn = pColumn ?? defaultPColumns.find(column => names.includes(column)) ?? defaultPColumns[0];
  const name = selectedColumn.trim().toLowerCase();
  checkHeader?.(header, names, selectedColumn);
  const pIndex = names.indexOf(name);
  if (pIndex === -1) {
    const location = grouped ? `, column ${JSON.stringify(selectedColumn)}` : "";
    const expected = (pColumn === undefined ? defaultPColumns : [selectedColumn])
      .map(column => JSON.stringify(column)).join(", ");
    throw new Error(`${lineLabel} ${header.lines[0]}${location}: missing p-value column ${JSON.stringify(selectedColumn)}. `
      + `Expected header names: ${expected}. Rename the header or select an existing header with --p-column.`);
  }
  const duplicate = names.indexOf(name, pIndex + 1);
  if (duplicate !== -1) {
    throw new Error(`${lineLabel} ${header.lines[duplicate]}, column ${duplicate + 1}: duplicate p-value header. Rename column ${duplicate + 1} so the headers are distinct.`);
  }
  const groupIndex = names.indexOf(groupName);
  if (grouped) {
    if (groupIndex === -1) {
      throw new Error(`${lineLabel} ${header.lines[0]}, column ${JSON.stringify(groupColumn)}: missing family header. Add a header with this name or select an existing header with --group-column.`);
    }
    if (groupIndex === pIndex) {
      const location = `${lineLabel} ${header.lines[pIndex]}, column ${pIndex + 1} (${JSON.stringify(header.cells[pIndex])})`;
      throw new Error(`${location}: the p-value column cannot also be the family column. `
        + "Set --group-column to a separate column with predefined family labels, or remove --group-column to adjust all tests together.");
    }
    const duplicateGroup = names.indexOf(groupName, groupIndex + 1);
    if (duplicateGroup !== -1) {
      throw new Error(`${lineLabel} ${header.lines[duplicateGroup]}, column ${duplicateGroup + 1} (${JSON.stringify(header.cells[duplicateGroup])}): duplicate family header. Rename this column so the headers are distinct.`);
    }
  }
  for (const column of [...outputColumns, censoredColumn]) {
    const index = names.indexOf(column);
    if (index !== -1) {
      const advice = grouped ? ". Rename this input column." : "";
      throw new Error(`${lineLabel} ${header.lines[index]}, column ${index + 1}: ${column} is reserved for output${advice}`);
    }
  }

  const records = [];
  const pvalues = [];
  const unavailable = new Set();
  const censored = new Set();
  const groups = new Map();
  for (const row of rows) {
    const { cells, lines, endLine } = row;
    if (cells.length < names.length) {
      const missing = cells.length;
      throw new Error(`${lineLabel} ${endLine}, column ${missing + 1} (${JSON.stringify(header.cells[missing])}): missing field. Add the missing field to match the header.`);
    }
    if (cells.length > names.length) {
      const punctuation = tabSeparated ? "tabs" : separator === ";" ? "semicolons" : "commas";
      const advice = separator === "," && names.length === 1
        ? "Use a decimal point in this p-value column, or add sep=; on the first line for decimal commas."
        : `Quote values containing ${punctuation}.`;
      throw new Error(`${lineLabel} ${lines[names.length]}, column ${names.length + 1}: unexpected field. ${advice}`);
    }
    const location = `${lineLabel} ${lines[pIndex]}, column ${pIndex + 1} (${JSON.stringify(header.cells[pIndex])})`;
    const value = cells[pIndex].trim();
    if (value && !(keepMissing && value === "NA")) {
      const bound = /^(<=?|≤)\s*/.exec(value);
      let numeric = bound ? value.slice(bound[0].length) : value;
      if (separator === ";") numeric = numeric.replace(",", ".");
      const underflowAdvice = bound
        ? ". Supply a representable p-value or use a larger upper bound, such as <1e-323."
        : ". Supply a representable p-value from the source analysis.";
      const p = probability(numeric, location, underflowAdvice);
      if (bound?.[1] === "<" && p === 0) {
        throw new Error(`${location}: a strict upper bound must be greater than zero for a p-value from 0 to 1.`);
      }
      if (bound) censored.add(records.length);
      pvalues.push(numeric);
    } else {
      if (!keepMissing) {
        throw new Error(`${location}: missing p-value. Fill in this cell with a p-value from 0 to 1, or use --keep-missing for an unavailable test.`);
      }
      unavailable.add(records.length);
      // A unit p-value keeps the family size without changing other ranks below 1.
      pvalues.push("1");
    }
    if (grouped) {
      const family = cells[groupIndex].trim();
      if (!family) {
        const location = `${lineLabel} ${lines[groupIndex]}, column ${groupIndex + 1} (${JSON.stringify(header.cells[groupIndex])})`;
        throw new Error(`${location}: missing family label. Fill in this cell with a predefined family label.`);
      }
      const key = family.normalize("NFC");
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(records.length);
    }
    records.push(row);
  }
  if (pvalues.length === 0) {
    throw new Error(`${lineLabel} ${header.endLine + 1}, column ${pIndex + 1}: expected at least one data row`);
  }

  const result = grouped ? new Array(records.length) : bhAdjustDecimals(pvalues, q);
  for (const indices of groups.values()) {
    const adjusted = bhAdjustDecimals(indices.map(index => pvalues[index]), q);
    for (const [position, index] of indices.entries()) {
      result[index] = adjusted[position];
    }
  }
  const rowsForReport = output === undefined;
  const adjustedRows = [];
  const append = rowsForReport ? (row, cells) => adjustedRows.push({ ...row, cells })
    : (_row, cells) => adjustedRows.push(encodeRow(cells));
  const hasCensored = censored.size > 0;
  const columns = [...header.cells, ...outputColumns];
  if (hasCensored) columns.push(censoredColumn);
  append(header, columns);
  let rejections = 0;
  for (const [index, { adjusted, rejected }] of result.entries()) {
    const row = records[index];
    const missing = unavailable.has(index);
    const cells = [...row.cells, missing ? "" : String(adjusted), missing ? "" : String(rejected)];
    if (hasCensored) cells.push(missing ? "" : String(censored.has(index)));
    append(row, cells);
    if (!missing && rejected) rejections++;
  }
  const sourceColumns = { p: header.cells[pIndex].trim(), group: grouped ? header.cells[groupIndex].trim() : undefined };
  const summary = { q, total: records.length, rejections, missing: unavailable.size, familyCount: groups.size, sourceColumns, hasCensored };
  if (rowsForReport) return { ...summary, rows: adjustedRows, separator };
  const content = adjustedRows.join("\n") + "\n";
  const bom = bytes.subarray(0, utf8Bom.length).equals(utf8Bom) ? "\uFEFF" : "";
  writeNewFile(output, bom + content);
  return { ...summary, csv: content };
}

module.exports = { applyCsv, csvInput, csvRows, csvTarget, defaultPColumns, censoredColumn, encodeRow, outputColumns, probability, writeNewFile };
