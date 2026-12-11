const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const cli = path.join(__dirname, '..', 'bin', 'fdr-cliff.js');
const platformExport = path.join(__dirname, '..', 'examples', 'platform-export.csv');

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
  assert.equal(result.stdout, 'BH at q = 0.05 rejected 6 of 10 tests.\nP-value column: "p_value".\n'
    + 'Open "output.csv" for adjusted p-values and decisions.\n');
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
  assert.match(result.csv, /^\uFEFFID, P\.Value ,exposures,note,p_adjusted,rejected\r?\n/);
  assert.match(result.csv, /007,2e-3,"1,250","mobile, ""new""\r\nvisitors",0\.004,true\r?\n/);
  assert.match(result.csv, /008,\.5,950,desktop,0\.5,false\r?\n$/);
});

test('apply adjusts a tab-delimited wafer export without a conversion step', t => {
  const input = 'Module\tSplit ID\tResponse\tProb>|t|\n'
    + 'Deposition\t0007\tFilm thickness, center\t0.004\n'
    + 'Deposition\t0007\tSheet resistance\t0.021\n'
    + 'Etch\t0012\tCritical dimension\t0.4\n';
  const result = apply(t, input, ['--tsv', '--p-column', 'Prob>|t|', '--group-column', 'Module']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /rejected 2 of 3 tests across 2 families/);
  assert.equal(result.csv, 'Module,Split ID,Response,Prob>|t|,p_adjusted,rejected\n'
    + 'Deposition,0007,"Film thickness, center",0.004,0.008,true\n'
    + 'Deposition,0007,Sheet resistance,0.021,0.021,true\n'
    + 'Etch,0012,Critical dimension,0.4,0.4,false\n');
});

test('TSV keeps exact headers, quoted metadata and a single BOM and CRLF record', t => {
  const input = '\uFEFFModule\tP Value\tp_value\tSplit ID\tResponse\r\n'
    + 'Etch\t0.001\t0.072\t0007\t"Line, width (µm)\tzone ""A""\r\nrecheck"';
  const result = apply(t, input, ['--tsv', '--group-column', 'Module']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /rejected 0 of 1 test across 1 family/);
  assert.equal(result.csv, '\uFEFFModule,P Value,p_value,Split ID,Response,p_adjusted,rejected\n'
    + 'Etch,0.001,0.072,0007,"Line, width (µm)\tzone ""A""\r\nrecheck",0.072,false\n');
});

test('TSV does not replace a missing or invalid exact p-value with an alias', t => {
  const header = 'Module\tP Value\tp_value';
  const input = `${header}\r\nEtch\t.001\t`;
  const options = ['--tsv', '--group-column', 'Module'];
  const required = apply(t, input, options);
  assert.equal(required.status, 2, required.stdout);
  assert.match(required.stderr, /line 2, column 3 \("p_value"\): missing p-value/);
  assert.equal(required.csv, undefined);

  const kept = apply(t, input, [...options, '--keep-missing', '--q', '1']);
  assert.equal(kept.status, 0, kept.stderr);
  assert.match(kept.stdout, /rejected 0 of 1 test across 1 family \(1 without a p-value\)/);
  assert.equal(kept.csv, 'Module,P Value,p_value,p_adjusted,rejected\nEtch,.001,,,\n');

  const invalid = apply(t, `${input}0,031`, [...options, '--keep-missing']);
  assert.equal(invalid.status, 2, invalid.stdout);
  assert.match(invalid.stderr, /line 2, column 3 \("p_value"\): enter a value from 0 to 1/);
  assert.equal(invalid.csv, undefined);
});

test('TSV faults identify the extra tab or invalid quoting before writing', t => {
  const fixtures = [
    ['Module\tp_value\r\nEtch\t0.014\t0007', /line 2, column 3: unexpected field. Quote values containing tabs/],
    ['Module\tp_value\r\nEtch\t"0.014', /line 2, column 2: invalid TSV quoting/],
  ];
  for (const [input, expected] of fixtures) {
    const result = apply(t, input, ['--tsv', '--group-column', 'Module']);
    assert.equal(result.status, 2, result.stdout);
    assert.match(result.stderr, expected);
    assert.equal(result.csv, undefined);
  }
});

test('TSV uses the adjustment path for a discovery readout and rejects unused modes', t => {
  const input = 'Module\tMetric\tp_value\r\nEtch\tLine width\t0.014';
  const options = ['--tsv', '--group-column', 'Module'];
  const readout = apply(t, input, [...options, '--readout']);
  assert.equal(readout.status, 0, readout.stderr);
  assert.match(readout.csv, /\| Line width \| 0\.014 \|/);

  const filtering = apply(t, input, [...options, '--guardrail-plan', 'plan.csv', '--filter-plan']);
  assert.equal(filtering.status, 2, filtering.stdout);
  assert.match(filtering.stderr, /--filter-plan requires a CSV input. Remove --tsv/);
  assert.equal(filtering.csv, undefined);

  const simulation = spawnSync(process.execPath, [cli, '--tests', '3', '--effects', '0', '--tsv'], { encoding: 'utf8' });
  assert.equal(simulation.status, 2, simulation.stdout);
  assert.match(simulation.stderr, /--tsv requires --apply with a tab-delimited input/);
});

test('apply recognizes the R p.value header when no p-value column is selected', t => {
  const alias = 'batch, P.Value \n1,.01\n2,.8\n';
  const result = apply(t, alias);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.csv, 'batch, P.Value ,p_adjusted,rejected\n1,.01,0.02,true\n2,.8,0.8,false\n');

  const canonical = apply(t, 'p.value,p_value\n.01,.9\n');
  assert.equal(canonical.status, 0, canonical.stderr);
  assert.equal(canonical.csv, 'p.value,p_value,p_adjusted,rejected\n.01,.9,0.9,false\n');

  const explicit = apply(t, alias, ['--p-column', 'p_value']);
  assert.equal(explicit.status, 2, explicit.stderr);
  assert.match(explicit.stderr, /missing p-value column "p_value"/);
  assert.equal(explicit.csv, undefined);
});

test('apply keeps R NA p-values in predefined families with --keep-missing', t => {
  const input = '"Catchment","Station","p.value"\n"North Fork","0012",0.03\n"North Fork","0038",NA\n';
  const result = apply(t, input, ['--group-column', 'Catchment', '--keep-missing']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /rejected 0 of 2 tests across 1 family \(1 without a p-value\)/);
  assert.equal(result.csv, 'Catchment,Station,p.value,p_adjusted,rejected\n'
    + 'North Fork,0012,0.03,0.06,false\nNorth Fork,0038,NA,,\n');
});

test('R NA uses the exact p-value header in a BOM and CRLF decimal-comma export', t => {
  const input = '\uFEFFsep=;\r\nCatchment;P Value;p_value;Station\r\n'
    + 'Café Creek;0,8;0,031;0012\r\nCafé Creek;0,001;" NA ";0038\r\n';
  const result = apply(t, input, ['--group-column', 'Catchment', '--keep-missing']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /rejected 0 of 2 tests across 1 family \(1 without a p-value\)/);
  assert.equal(result.csv, '\uFEFFCatchment,P Value,p_value,Station,p_adjusted,rejected\n'
    + 'Café Creek,"0,8","0,031",0012,0.062,false\nCafé Creek,"0,001", NA ,0038,,\n');
});

test('R NA requires --keep-missing and never masks malformed values', t => {
  const oneRow = '\uFEFFp.value\r\nNA';
  const strict = apply(t, oneRow);
  assert.equal(strict.status, 2, strict.stdout);
  assert.match(strict.stderr, /line 2, column 1 .*0 to 1/);
  assert.equal(strict.csv, undefined);
  const allowed = apply(t, oneRow, ['--keep-missing', '--q', '1']);
  assert.equal(allowed.status, 0, allowed.stderr);
  assert.match(allowed.stdout, /rejected 0 of 1 tests \(1 without a p-value\)/);
  assert.equal(allowed.csv, '\uFEFFp.value,p_adjusted,rejected\nNA,,\n');
  for (const value of ['N/A', 'na', '<NA', '0,0,1']) {
    const malformed = apply(t, `sep=;\r\nCatchment;p_value\r\nCafé Creek;${value}\r\n`,
      ['--group-column', 'Catchment', '--keep-missing']);
    assert.equal(malformed.status, 2, malformed.stdout);
    assert.match(malformed.stderr, /line 3, column 2 .*0 to 1/);
    assert.equal(malformed.csv, undefined);
  }
});

test('apply recognizes common spreadsheet p-value headers', async t => {
  for (const header of [' P-Value ', 'P Value']) {
    await t.test(header.trim(), child => {
      const result = apply(child, `${header},metric\n.01,Checkout\n`);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.csv, `${header},metric,p_adjusted,rejected\n.01,Checkout,0.01,true\n`);
    });
  }
});

test('apply requires a column choice when two alias headers compete', t => {
  const input = 'Experiment;Metric; P.Value ; P-Value \nCheckout;Orders;.30;0,004\n';
  const options = ['--group-column', 'Experiment'];
  const ambiguous = apply(t, input, options);
  assert.equal(ambiguous.status, 2, ambiguous.stdout);
  assert.match(ambiguous.stderr, /line 1, column 4 \(" P-Value "\).*column 3 \(" P\.Value "\).*--p-column/i);
  assert.equal(ambiguous.csv, undefined);

  const selected = apply(t, input, [...options, '--p-column', ' p-value ']);
  assert.equal(selected.status, 0, selected.stderr);
  assert.match(selected.csv, /^Checkout,Orders,\.30,"0,004",0\.004,true$/m);
});

test('apply refuses to guess when both CSV dialects fit different p-value columns', t => {
  const input = 'Metric,P-Value,Notes;p_value;Status\nCheckout,0.98,Review;0.001;Ready\n';
  const ambiguous = apply(t, input);
  assert.equal(ambiguous.status, 2, ambiguous.stdout);
  assert.match(ambiguous.stderr, /line 1, column 2.*ambiguous CSV delimiter.*sep=,.*sep=;/i);
  assert.equal(ambiguous.csv, undefined);

  const selected = apply(t, input, ['--p-column', 'P-Value']);
  assert.equal(selected.status, 0, selected.stderr);
  assert.match(selected.csv, /^Checkout,0.98,Review;0.001;Ready,0.98,false$/m);

  const declared = apply(t, 'sep=,\n' + input);
  assert.equal(declared.status, 0, declared.stderr);
  assert.equal(declared.csv, selected.csv);
});

test('apply uses record widths to resolve competing CSV dialects', t => {
  const input = 'Metric,P-Value,Notes;p_value;Status\nCheckout,0.98,Ready\n';
  const result = apply(t, input);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.csv, 'Metric,P-Value,Notes;p_value;Status,p_adjusted,rejected\nCheckout,0.98,Ready,0.98,false\n');
});

test('apply reads a spreadsheet separator directive and keeps physical line numbers', t => {
  const header = '\uFEFFsep=;\r\nFamily;P Value;Metric\r\n';
  const result = apply(t, header + 'Café;≤0,007;Repeat sign-in\r\n', ['--group-column', 'Family']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.csv, '\uFEFFFamily,P Value,Metric,p_adjusted,rejected,p_value_censored\n'
    + 'Café,"≤0,007",Repeat sign-in,0.007,true,true\n');

  const invalid = apply(t, header + 'Café;≤1,1;Repeat sign-in\r\n', ['--group-column', 'Family']);
  assert.equal(invalid.status, 2, invalid.stderr);
  assert.match(invalid.stderr, /line 3, column 2 \("P Value"\).*0 to 1/i);
  assert.equal(invalid.csv, undefined);
});

test('apply explains how to enter a decimal comma in a single-column export', t => {
  const input = 'P-Value\r\n≤0,012\r\n';
  const result = apply(t, input);
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /line 2, column 2.*decimal point.*sep=;/i);
  assert.equal(result.csv, undefined);

  const corrected = apply(t, 'sep=;\r\n' + input);
  assert.equal(corrected.status, 0, corrected.stderr);
  assert.match(corrected.csv, /^"≤0,012",0\.012,true,true$/m);
});

test('apply explains how to resolve a duplicate exact header without grouping', t => {
  const result = apply(t, 'Metric,P_Value, p_value \nOrders,0.01,0.90\n');
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /line 1, column 3.*duplicate p-value header.*rename column 3/i);
  assert.equal(result.csv, undefined);
});

test('apply uses upper bounds and flags censored values from comma and semicolon exports', async t => {
  const input = readFileSync(platformExport, 'utf8');
  const result = apply(t, input, ['--group-column', 'Experiment Name']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /rejected 3 of 8 tests across 2 families/);
  assert.match(result.stdout, /P-value column: "P-Value"\. Group column: "Experiment Name"\./);
  const [header, ...rows] = result.csv.trimEnd().split('\n');
  assert.equal(header, 'Experiment Name,Variant,Metric,Lift %,P-Value,p_adjusted,rejected,p_value_censored');
  assert.deepEqual(rows.slice(0, 2), [
    'Checkout,B,Checkout completion,"2,4%","<0,001",0.005,true,true',
    'Checkout,B,Orders per visitor,"1,2%","0,018",0.045,true,false',
  ]);
  assert.equal(rows[5], 'Search,B,Search conversion,"1,8%","<0,010",0.03,true,true');

  await t.test('uses the exact header first and observes CSV quoting', child => {
    const result = apply(child, 'p-value,"meta;note;extra",p_value\r\n.9,"x;""y""\r\nz",<=0.01\r\n.9,ok,.8\r\n');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /P-value column: "p_value"\./);
    assert.equal(result.csv, 'p-value,meta;note;extra,p_value,p_adjusted,rejected,p_value_censored\n'
      + '.9,"x;""y""\r\nz",<=0.01,0.02,true,true\n.9,ok,.8,0.8,false,false\n');

    const metadataHeader = apply(child, 'p_value,notes;a;b\n.01,check\n');
    assert.equal(metadataHeader.status, 0, metadataHeader.stderr);
    assert.equal(metadataHeader.csv, 'p_value,notes;a;b,p_adjusted,rejected\n.01,check,0.01,true\n');
  });

  await t.test('keeps missing decisions blank and quoted semicolon fields intact', child => {
    const result = apply(child, '\uFEFF\r\nfamily;P Value;note\r\nA;≤0,001;"line one;\r\nline two"\r\nA;;missing\r\n',
      ['--group-column', 'family', '--keep-missing']);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.csv, '\uFEFFfamily,P Value,note,p_adjusted,rejected,p_value_censored\n'
      + 'A,"≤0,001","line one;\r\nline two",0.002,true,true\nA,,missing,,,\n');
  });

  await t.test('rejects unsupported p-values instead of turning them into discoveries', child => {
    for (const cell of ['>0,001', '<1,01', '<0', '1,2,3']) {
      const invalid = apply(child, `metric;p_value\nA;${cell}\n`);
      assert.equal(invalid.status, 2, invalid.stderr);
      assert.match(invalid.stderr, /line 2, column 2 \("p_value"\).*0 to 1/);
      assert.equal(invalid.csv, undefined);
    }
  });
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
    ['missing header', 'id,value\ncheckout,.01', 1, /"p_value", "p\.value", "p-value", "p value".*--p-column/i],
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

test('apply prints the adjusted CSV with --details for one implicit family', t => {
  const result = apply(t, 'metric_id,p_value\n1,.01\n2,.4\n', ['--details']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.csv, 'metric_id,p_value,p_adjusted,rejected\n1,.01,0.02,true\n2,.4,0.4,false\n');
  assert.equal(result.stdout, 'BH at q = 0.05 rejected 1 of 2 tests.\n'
    + 'P-value column: "p_value".\nOpen "output.csv" for adjusted p-values and decisions.\n\n' + result.csv);
});

test('apply keeps unavailable comparisons in their own family size with --keep-missing', t => {
  const input = 'experiment_id,metric_id,p_value\nA,1,.03\nB,1,.02\nA,2,\nB,2,.9\n';
  const result = apply(t, input, ['--group-column', 'experiment_id', '--keep-missing']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'BH at q = 0.05 rejected 1 of 4 tests across 2 families (1 without a p-value).\n'
    + 'P-value column: "p_value". Group column: "experiment_id".\nOpen "output.csv" for adjusted p-values and decisions.\n');
  assert.equal(result.csv, 'experiment_id,metric_id,p_value,p_adjusted,rejected\n'
    + 'A,1,.03,0.06,false\nB,1,.02,0.04,true\nA,2,,,\nB,2,.9,0.9,false\n');
});

test('grouped apply matches separate R BH adjustments and preserves interleaved rows', t => {
  const csv = 'family,id,p_value\nsearch,A,.02\ncheckout,B,.12\nsearch,C,.03\ncheckout,D,.20\n';
  const result = apply(t, csv, ['--group-column', 'family']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'BH at q = 0.05 rejected 2 of 4 tests across 2 families.\n'
    + 'P-value column: "p_value". Group column: "family".\nOpen "output.csv" for adjusted p-values and decisions.\n');
  // R stats::p.adjust(c(.02, .03), "BH") is (.03, .03).
  // R stats::p.adjust(c(.12, .20), "BH") is (.20, .20).
  assert.equal(result.csv, 'family,id,p_value,p_adjusted,rejected\n'
    + 'search,A,.02,0.03,true\ncheckout,B,.12,0.2,false\nsearch,C,.03,0.03,true\ncheckout,D,.20,0.2,false\n');
});

test('grouped apply combines canonically equivalent labels and preserves their spelling', t => {
  const result = apply(t, 'family,p_value\nQue\u0301bec,0.03\nQu\u00e9bec,0.80\n', ['--group-column', 'family']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^BH at q = 0\.05 rejected 0 of 2 tests across 1 family\./);
  assert.equal(result.csv, 'family,p_value,p_adjusted,rejected\nQue\u0301bec,0.03,0.06,false\nQu\u00e9bec,0.80,0.8,false\n');
});

test('grouped apply handles spreadsheet CSV and prints rows with --details', t => {
  const result = apply(t, '\uFEFF\r\nID, Segment , P.Value ,sessions,note,\r\n'
    + '007," Search, mobile ",.03,"1,250","new\r\nvisitors",\r\n'
    + '\r\n008,"search, mobile",.01,950,returning,\r\n'
    + '009,"Search, mobile",.02,930,caf\u00e9,\r\n',
  ['--group-column', ' SEGMENT ', '--p-column', 'p.value', '--q', '.02', '--details']);
  assert.equal(result.status, 0, result.stderr);
  const rows = 'ID, Segment , P.Value ,sessions,note,,p_adjusted,rejected\n'
    + '007," Search, mobile ",.03,"1,250","new\r\nvisitors",,0.03,false\n'
    + '008,"search, mobile",.01,950,returning,,0.01,true\n'
    + '009,"Search, mobile",.02,930,caf\u00e9,,0.03,false\n';
  assert.equal(result.csv, '\uFEFF' + rows);
  assert.equal(result.stdout, 'BH at q = 0.02 rejected 1 of 3 tests across 2 families.\n'
    + 'P-value column: "P.Value". Group column: "Segment".\nOpen "output.csv" for adjusted p-values and decisions.\n\n' + rows);
});

test('grouped apply rejects using the p-value column as the family column', t => {
  const result = apply(t, '\nmetric, P_Value \nrevenue,0.03\nactivation,0.04\nretention,0.5\n',
    ['--group-column', ' P_VALUE ']);
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /^fdr-cliff: "input\.csv": line 2, column 2 \(" P_Value "\)/);
  assert.match(result.stderr, /p-value.*family.*--group-column.*remove/i);
  assert.equal(result.stdout, '');
  assert.equal(result.csv, undefined);
});

test('grouped apply locates invalid headers and cells in the input file', async t => {
  const cases = [
    ['missing header', 'id,p_value\nA,.02', /line 1, column "family".*add a header.*--group-column/i],
    ['duplicate header', 'id,family, Family ,p_value\nA,search,checkout,.02',
      /line 1, column 3 \(" Family "\).*duplicate.*rename/i],
    ['blank family', 'id,p_value,family,note\r\nA,.02,search,"new\r\nvisitors"\r\n\r\nB,.03,"  ",returning',
      /line 5, column 3 \("family"\).*missing family.*fill in/i],
    ['absent family field', 'id,p_value,family\nA,.02,search\nB,.03',
      /line 3, column 3 \("family"\).*missing field.*add the missing field/i],
    ['bad probability', 'id,family,p_value\nA,search,.02\nB,checkout,"1,250"',
      /line 3, column 3 \("p_value"\).*enter a value from 0 to 1/i],
    ['missing probability', 'id,family,p_value\nA,search,',
      /line 2, column 3 \("p_value"\).*missing p-value.*fill in/i],
    ['probability underflow', 'id,family,p_value\nA,search,1e-400',
      /line 2, column 3 \("p_value"\).*too small.*supply a representable p-value/i],
  ];
  for (const [name, csv, diagnostic] of cases) {
    await t.test(name, child => {
      const result = apply(child, csv, ['--group-column', 'family']);
      assert.equal(result.status, 2, result.stderr);
      assert.match(result.stderr, /^fdr-cliff: "input\.csv": /);
      assert.match(result.stderr, diagnostic);
      assert.equal(result.stdout, '');
      assert.equal(result.csv, undefined);
    });
  }
});
