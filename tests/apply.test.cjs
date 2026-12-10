const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const cli = path.join(__dirname, '..', 'bin', 'fdr-cliff.js');

function apply(t, csv, args = [], previousOutput) {
  const cwd = mkdtempSync(path.join(__dirname, '.apply-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const input = path.join(cwd, 'input.csv');
  const output = path.join(cwd, 'output.csv');
  writeFileSync(input, csv);
  if (previousOutput !== undefined) writeFileSync(output, previousOutput);
  const result = spawnSync(process.execPath, [cli, '--apply', 'input.csv', '--out', 'output.csv', ...args], {
    cwd, encoding: 'utf8',
  });
  assert.ifError(result.error);
  return { ...result, csv: existsSync(output) ? readFileSync(output, 'utf8') : undefined };
}

test('apply matches R adjusted values and retains input order', t => {
  const p = [.81, .0002, .011, .025, .025, .68, .007, 1, 0, .4];
  // R stats: p.adjust(c(.81, 2e-4, .011, .025, .025, .68, .007, 1, 0, .4), method = "BH")
  const adjusted = [.90000000000000013, .001, .027499999999999997, .041666666666666671,
    .041666666666666671, .85000000000000009, .023333333333333334, 1, 0, .57142857142857151];
  const rejected = [false, true, true, true, true, false, true, false, true, false];
  const input = 'id,p_value\n' + p.map((value, index) => `test_${index},${value}`).join('\n');
  const result = apply(t, input);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'BH at q = 0.05 rejected 6 of 10 tests.\nOpen "output.csv" for adjusted p-values and decisions.\n');
  const [header, ...rows] = result.csv.trimEnd().split(/\r?\n/);
  assert.equal(header, 'id,p_value,p_adjusted,rejected');
  assert.equal(rows.length, p.length);
  for (const [index, row] of rows.entries()) {
    const [id, raw, value, decision] = row.split(',');
    assert.equal(id, `test_${index}`);
    assert.equal(raw, String(p[index]));
    assert.ok(value && Math.abs(Number(value) - adjusted[index]) < 1e-15, `adjusted p-value in row ${index + 2}`);
    assert.equal(decision, String(rejected[index]));
  }
});

test('apply reads spreadsheet CSV and preserves quoted metadata and a custom p-value column', t => {
  const result = apply(t, '\uFEFF\r\nID, P.Value ,exposures,note\r\n'
    + '007,2e-3,"1,250","mobile, \"\"new\"\"\r\nvisitors"\r\n\r\n008,.5,950,desktop\r\n',
  ['--p-column', 'p.value']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /rejected 1 of 2 tests\./);
  assert.match(result.csv, /^ID, P\.Value ,exposures,note,p_adjusted,rejected\r?\n/);
  assert.match(result.csv, /007,2e-3,"1,250","mobile, ""new""\r\nvisitors",0\.004,true\r?\n/);
  assert.match(result.csv, /008,\.5,950,desktop,0\.5,false\r?\n$/);
});

test('apply includes ties at an exact cutoff and excludes a point just above a cutoff', t => {
  const ties = apply(t, 'p_value\n.025\n.025\n.9\n.9\n');
  assert.equal(ties.status, 0, ties.stderr);
  assert.match(ties.stdout, /rejected 2 of 4 tests\./);
  assert.deepEqual(ties.csv.trimEnd().split(/\r?\n/).slice(1, 3), ['.025,0.05,true', '.025,0.05,true']);

  // This round-trip decimal is slightly greater than the exact first cutoff, 0.05 / 7.
  const boundary = apply(t, 'p_value\n0.0071428571428571435\n' + '1\n'.repeat(6));
  assert.equal(boundary.status, 0, boundary.stderr);
  assert.match(boundary.stdout, /rejected 0 of 7 tests\./);
  assert.match(boundary.csv, /^0\.0071428571428571435,0\.05,false\r?$/m);
});

test('apply corrects all tests in a family larger than the planning limit', t => {
  const result = apply(t, 'p_value\n0.0001\n' + '.9\n'.repeat(256), ['--q', '.02']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /q = 0\.02 rejected 0 of 257 tests\./);
  assert.equal(result.csv.trimEnd().split(/\r?\n/).length, 258);
  assert.match(result.csv, /^0\.0001,0\.0257,false\r?$/m);
});

test('apply locates bad headers, incomplete rows, invalid p-values and broken quotes', async t => {
  const cases = [
    ['missing header', 'id,value\ncheckout,.01', 1, /column[^\r\n]*p_value.*--p-column/i],
    ['missing field', 'id,p_value\nfirst,.01\n\nsecond', 4, /column 2 \("p_value"\).*add the missing field/i],
    ['invalid p-value', 'id,p_value,note\r\nfirst,.01,"mobile\r\nvisitors"\r\nsecond,"1,500",desktop', 4,
      /column 2 \("p_value"\).*0\.01 or 1e-2/i],
    ['missing p-value', '\uFEFFid, P_Value ,note\r\nfirst,.01,"mobile\r\nvisitors"\r\n\r\nsecond,,desktop', 5,
      /column 2 \(" P_Value "\).*missing p-value.*fill in/i],
    ['quoted empty p-value', 'p_value\n""\n0.01\n', 2, /column 1 \("p_value"\).*missing p-value/i],
    ['broken quote', 'id,p_value\n"checkout,.01\n', 2, /column 1.*enclose the whole field in double quotes/i],
  ];
  for (const [name, csv, line, column] of cases) {
    await t.test(name, child => {
      const result = apply(child, csv);
      assert.equal(result.status, 2, result.stderr);
      assert.match(result.stderr, new RegExp(`line\\s+${line}\\b`, 'i'));
      assert.match(result.stderr, column);
      assert.equal(result.csv, undefined);
    });
  }
});

test('apply skips empty lines and keeps exact zeros at a zero target', t => {
  const result = apply(t, 'p_value\n\n \t\n0\n5e-324\n1\n', ['--q', '0']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /q = 0 rejected 1 of 3 tests\./);
  assert.equal(result.csv, 'p_value,p_adjusted,rejected\n0,0,true\n5e-324,1e-323,false\n1,1,false\n');
});

test('apply preserves an existing output file', t => {
  const result = apply(t, 'p_value\n.002\n', [], 'previous result\n');
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /output\.csv.*already exists.*use a new path with --out/i);
  assert.equal(result.csv, 'previous result\n');
});
