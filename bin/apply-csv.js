"use strict";

const { closeSync, openSync, readFileSync, unlinkSync, writeFileSync } = require("node:fs");
const { bhAdjust } = require("../docs/core.js");

const outputColumns = ["p_adjusted", "rejected"];

function* csvRows(text) {
  // A field is quoted with escaped double quotes, or ends at the next delimiter.
  const field = /("(?:[^"]|"")*"|[^",\r\n]*)(,|\r\n|\r|\n|$)/y;
  let line = 1;
  let cells = [];
  let lines = [];
  while (field.lastIndex < text.length || cells.length > 0) {
    const match = field.exec(text);
    if (!match) {
      throw new Error(`line ${line}, column ${cells.length + 1}: invalid CSV quoting. Enclose the whole field in double quotes and double any literal double quotes inside it.`);
    }
    const [, raw, delimiter] = match;
    lines.push(line);
    cells.push(raw.startsWith('"') ? raw.slice(1, -1).replace(/""/g, '"') : raw);
    line += (raw.match(/\r\n|\r|\n/g) || []).length;
    if (delimiter === ",") continue;
    if (cells.length > 1 || raw.trim() !== "") yield { cells, lines, endLine: line };
    cells = [];
    lines = [];
    if (delimiter) line++;
  }
}

function probability(text, location) {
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
  if (value === 0) throw new Error(`${location}: nonzero probability is too small to represent`);
  return value;
}

function encodeRow(cells) {
  return cells.map(cell => {
    const text = String(cell);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }).join(",");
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

function applyCsv(input, output, pColumn = "p_value", target = "0.05") {
  const q = probability(target.trim(), "--q");
  const name = pColumn.trim().toLowerCase();
  if (!name) throw new Error("--p-column requires a nonblank header name");
  const bytes = readFileSync(input);
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error("input must be a UTF-8 CSV file");
  }
  const rows = csvRows(text);
  const header = rows.next().value;
  if (!header) throw new Error("line 1, column 1: expected a CSV header");
  const names = header.cells.map(cell => cell.trim().toLowerCase());
  const pIndex = names.indexOf(name);
  if (pIndex === -1) {
    throw new Error(`line ${header.lines[0]}: missing p-value column ${JSON.stringify(pColumn)}. Rename the header or select an existing header with --p-column.`);
  }
  const duplicate = names.indexOf(name, pIndex + 1);
  if (duplicate !== -1) {
    throw new Error(`line ${header.lines[duplicate]}, column ${duplicate + 1}: duplicate p-value header`);
  }
  for (const column of outputColumns) {
    const index = names.indexOf(column);
    if (index !== -1) {
      throw new Error(`line ${header.lines[index]}, column ${index + 1}: ${column} is reserved for output`);
    }
  }

  const records = [];
  const pvalues = [];
  for (const { cells, lines, endLine } of rows) {
    if (cells.length < names.length) {
      const missing = cells.length;
      throw new Error(`line ${endLine}, column ${missing + 1} (${JSON.stringify(header.cells[missing])}): missing field. Add the missing field to match the header.`);
    }
    if (cells.length > names.length) {
      throw new Error(`line ${lines[names.length]}, column ${names.length + 1}: unexpected field. Quote values containing commas.`);
    }
    const location = `line ${lines[pIndex]}, column ${pIndex + 1} (${JSON.stringify(header.cells[pIndex])})`;
    const value = cells[pIndex].trim();
    if (!value) throw new Error(`${location}: missing p-value. Fill in this cell with a p-value from 0 to 1.`);
    pvalues.push(probability(value, location));
    records.push(cells);
  }
  if (pvalues.length === 0) {
    throw new Error(`line ${header.endLine + 1}, column ${pIndex + 1}: expected at least one data row`);
  }

  const result = bhAdjust(pvalues, q);
  const csv = [encodeRow([...header.cells, ...outputColumns])];
  let rejections = 0;
  for (const [index, { adjusted, rejected }] of result.entries()) {
    csv.push(encodeRow([...records[index], adjusted, rejected]));
    if (rejected) rejections++;
  }
  writeNewFile(output, csv.join("\n") + "\n");
  return { q, total: records.length, rejections };
}

module.exports = { applyCsv };
