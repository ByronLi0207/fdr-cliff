const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const test = require('node:test');

const cli = path.join(__dirname, '..', 'bin', 'fdr-cliff.js');
const platformExport = path.join(__dirname, '..', 'examples', 'platform-export.csv');
const header = 'experiment_id,metric,metric_role,bad_direction,control_users,variant_users,delta_pp,unit,ci_low_pp,ci_high_pp,p_value';
const sample = `${header}\n`
  + '007,Checkout,primary,lower,"1,250","1,270",2.32,pp,1.06,3.58,.001\n'
  + '008,Timeouts,guardrail,higher,1000,1002,-1.2,pp,-1.8,-0.6,.005\n'
  + '007,Payment errors,guardrail,higher,1250,1270,1.01,pp,0.40,1.62,.002\n'
  + '007,Retries,guardrail,lower,1250,1270,0.5,pp,-0.1,1.1,.6\n'
  + '008,Refunds,guardrail,lower,1000,1020,-1.2,pp,-1.8,-0.6,.01\n'
  + '009,Checkout,primary,lower,,,,,,,.7\n'
  + '008,Abandons,guardrail,higher,,,,,,,\n';

function workspace(t) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'fdr-cliff-report-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  return {
    write: (name, text) => writeFileSync(path.join(cwd, name), text),
    read: name => readFileSync(path.join(cwd, name), 'utf8'),
    exists: name => existsSync(path.join(cwd, name)),
    run: (...args) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' }),
  };
}

test('lists all missing input columns for a Markdown report', t => {
  const { write, exists, run } = workspace(t);
  write('plain.csv', 'experiment_id,metric,p_value\nA,Checkout,.01\n');
  const result = run('--apply', 'plain.csv', '--format', 'markdown', '--out', 'report.md');
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /^fdr-cliff: "plain\.csv": line 1: missing required report columns: "metric_role", "bad_direction", "control_users", "variant_users", "delta_pp", "unit", "ci_low_pp", "ci_high_pp"\./);
  assert.match(result.stderr, /Add these headers or rename existing columns.*--report-columns/);
  assert.equal(result.stdout, '');
  assert.equal(exists('report.md'), false);

  write('mapped.csv', '\uFEFF\r\n Metric , Kind , Unit \r\nCheckout,primary,pp\r\n');
  write('columns.json', JSON.stringify({ role: 'kind', effect: 'Change', keys: ['Readout date'] }));
  write('plan.csv', 'experiment_key,variant_key,metric_key,limit,unit\nA,B,C,.2,pp\n');
  const mapped = run('--apply', 'mapped.csv', '--format', 'markdown', '--out', 'report.md',
    '--p-column', 'P', '--group-column', 'Family', '--report-columns', 'columns.json', '--guardrail-plan', 'plan.csv');
  assert.equal(mapped.status, 2, mapped.stderr);
  assert.match(mapped.stderr, /^fdr-cliff: "mapped\.csv": line 2: missing required report columns: "P", "Family", "bad_direction", "Change", "ci_low_pp", "ci_high_pp", "Readout date", "variant_key", "metric_key"\./);
  assert.equal(exists('report.md'), false);
});

test('writes a weekly discovery readout directly from the five-column platform export', t => {
  const { read, run, write } = workspace(t);
  write('export.csv', readFileSync(platformExport));
  const result = run('--apply', 'export.csv', '--group-column', 'Experiment Name', '--readout', '--out', 'weekly.md');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '3 discoveries in 2 experiments.\nP-value column: "P-Value". Group column: "Experiment Name".\n'
    + 'Open "weekly.md" for the Markdown report.\n');
  const report = read('weekly.md');
  assert.match(report, /^# Weekly experiment readout\n\n\*\*3 discoveries in 2 experiments\.\*\*/);
  assert.match(report, /Group column: Experiment Name\. P-value column: P-Value\./);
  assert.match(report, /## Experiment Checkout\n\n2 discoveries out of 5 tests\./);
  assert.match(report, /## Experiment Search\n\n1 discovery out of 3 tests\./);
  assert.match(report, /\| Metric \| Variant \| Lift % \| Adjusted p-value \| P-value censored \|/);
  assert.match(report, /\| Checkout completion \| B \| 2,4% \| 0\.005 \| true \|/);
  assert.match(report, /\| Orders per visitor \| B \| 1,2% \| 0\.045 \| false \|/);
  assert.match(report, /\| Search conversion \| B \| 1,8% \| 0\.03 \| true \|/);
  assert.doesNotMatch(report, /Payment retries|Guardrail status|CI/);
});

test('uses mapped labels and source keys in a discovery readout', t => {
  const { read, run, write } = workspace(t);
  write('library.csv', 'Pilot ID,Contrast ID,term,estimate,p.value\n'
    + 'LIB-017,0007,Hold pickup completion,0.063,0.002\n'
    + 'LIB-017,0008,Shelf location success,0.035,0.008\n'
    + 'LIB-017,0009,Help desk referral,-0.008,0.69\n'
    + 'LIB-017,0010,Return station use,0.002,0.92\n');
  write('columns.json', JSON.stringify({ metric: 'term', keys: ['Contrast ID', 'estimate'] }));
  const result = run('--apply', 'library.csv', '--group-column', 'Pilot ID', '--readout',
    '--report-columns', 'columns.json', '--out', 'weekly.md');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^2 discoveries in 1 experiment\./);
  const report = read('weekly.md');
  assert.match(report, /\| Metric \| Contrast ID \| estimate \| Adjusted p-value \|/);
  assert.match(report, /\| Hold pickup completion \| 0007 \| 0\.063 \| 0\.008 \|/);
  assert.match(report, /\| Shelf location success \| 0008 \| 0\.035 \| 0\.016 \|/);
  assert.doesNotMatch(report, /0009|0010/);
});

test('uses source decimal commas in a direct report with planned limits', t => {
  const { read, run, write } = workspace(t);
  write('transit.csv', 'experiment_id;variant_key;metric_key;metric;metric_role;bad_direction;delta_pp;unit;ci_low_pp;ci_high_pp;p_value\n'
    + 'TSP-014;Priority;cross_delay;Cross-street delay;guardrail;higher;0,120;s;0,080;0,150;0,002\n'
    + 'TSP-014;Priority;missed_green;Missed green share;guardrail;higher;0,420;pp;0,250;0,590;0,006\n');
  write('plan.csv', 'experiment_key,variant_key,metric_key,limit,unit\n'
    + 'TSP-014,Priority,cross_delay,0.2,s\nTSP-014,Priority,missed_green,0.3,pp\n');
  const result = run('--apply', 'transit.csv', '--guardrail-plan', 'plan.csv', '--format', 'markdown', '--out', 'report.md');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /1 of 2 guardrails needs review \(1 crossing, 0 beyond/);
  const report = read('report.md');
  assert.ok(report.includes('| Cross-street delay | guardrail | +0.120 \\[+0.080, +0.150\\] s |'));
  assert.match(report, /\| 0\.004 \| Discovery \(worsened\) \| ≤ \+0\.2 \| Within limit \|/);
  assert.match(report, /\| ≤ \+0\.3 \| Crosses limit \|/);
});

test('rebuilds guardrail reports from stored decisions and original decimal commas', t => {
  const { read, run, write } = workspace(t);
  for (const file of ['heat-pilot.csv', 'heat-limits.csv', 'heat-columns.json']) {
    write(file, readFileSync(path.join(__dirname, '..', 'examples', file)));
  }
  const adjustment = run('--apply', 'heat-pilot.csv', '--group-column', 'experiment_id', '--out', 'heat-bh.csv');
  assert.equal(adjustment.status, 0, adjustment.stderr);
  const archive = read('heat-bh.csv');
  assert.match(archive, /"0,091","0,182","0,004",0\.006,true/);
  const shared = ['--report-columns', 'heat-columns.json', '--guardrail-plan', 'heat-limits.csv'];
  const report = ['--report', 'heat-bh.csv', '--q', '0.05', '--report-decimal-comma', ...shared];
  const markdown = run(...report, '--out', 'received.md');
  assert.equal(markdown.status, 0, markdown.stderr);
  assert.match(markdown.stdout, /^1 of 2 guardrails needs review \(1 crossing, 0 beyond/);
  assert.match(read('received.md'), /\+0\.131 .*0\.006 \| Discovery \(worsened\) \| ≤ \+0\.2 \| Within limit/);
  assert.match(read('received.md'), /-0\.430 .*0\.009 \| Discovery \(worsened\) \| ≥ -0\.35 \| Crosses limit/);
  const csv = run(...report, '--format', 'csv', '--out', 'received.csv');
  assert.equal(csv.status, 0, csv.stderr);
  const direct = run('--apply', 'heat-pilot.csv', ...shared, '--out', 'direct.csv');
  assert.equal(direct.status, 0, direct.stderr);
  assert.equal(read('received.csv'), read('direct.csv'));
  assert.equal(read('heat-bh.csv'), archive);
});

test('rebuilds planned reports from R exports with unavailable measurements', t => {
  const { exists, read, run, write } = workspace(t);
  for (const file of ['picking-readout.csv', 'picking-limits.csv']) {
    write(file, readFileSync(path.join(__dirname, '..', 'examples', file)));
  }
  const adjusted = run('--apply', 'picking-readout.csv', '--keep-missing', '--group-column', 'experiment_id',
    '--out', 'picking-bh.csv');
  assert.equal(adjusted.status, 0, adjusted.stderr);
  assert.match(adjusted.stdout, /rejected 1 of 4 tests across 1 family \(1 without a p-value\)/);
  const archive = read('picking-bh.csv');
  assert.match(archive, /^000421,Zone routing,mispick,.*?,NA,pp,NA,NA,NA,,$/m);

  const plan = ['--guardrail-plan', 'picking-limits.csv'];
  const report = run('--report', 'picking-bh.csv', '--q', '0.05', ...plan, '--out', 'archived.md');
  assert.equal(report.status, 0, report.stderr);
  assert.match(report.stdout, /^2 of 3 guardrails need review \(1 crossing, 0 beyond, 1 without a complete interval\)/);
  const markdown = read('archived.md');
  assert.match(markdown, /\| Wrong-item pick rate \| guardrail \| — \| — \| No p-value \| ≤ \+0\.2 \| No interval \|/);
  assert.match(markdown, /\| Short-pick rate .*\| 0\.064 \| No discovery \| ≤ \+0\.3 \| Crosses limit \|/);
  const direct = run('--apply', 'picking-readout.csv', '--keep-missing', ...plan, '--format', 'markdown', '--out', 'direct.md');
  assert.equal(direct.status, 0, direct.stderr);
  assert.equal(read('direct.md'), markdown.replace('Source file picking-bh.csv.', 'Source file picking-readout.csv.'));
  assert.equal(read('picking-bh.csv'), archive);

  write('required.csv', archive.replace(',0.9,pp,0.2,1.6,', ',NA,pp,0.2,1.6,'));
  const invalid = run('--report', 'required.csv', '--q', '0.05', ...plan, '--out', 'invalid.md');
  assert.equal(invalid.status, 2, invalid.stdout);
  assert.match(invalid.stderr, /line 2, column 9 \("delta_pp"\): Use a finite number/);
  assert.equal(exists('invalid.md'), false);
});

test('handles decimal-comma archives with BOM, CRLF, blanks and a competing decision header', t => {
  const { read, run, write } = workspace(t);
  write('one.csv', '\uFEFFexperiment_id,variant_key,metric_key,metric,metric_role,bad_direction,delta_pp,unit,ci_low_pp,ci_high_pp,p_value,p_adjusted,P adjusted,rejected\r\n'
    + 'Café Nord,002,margin,Pressure margin,guardrail,lower,,kPa,"-0,125",-0.075,,,0.001,\r\n');
  write('plan.csv', '\uFEFFsep=;\r\nexperiment_key;variant_key;metric_key;limit;unit\r\nCafé Nord;002;margin;0,125;kPa\r\n');
  const options = ['--report', 'one.csv', '--q', '0.05', '--report-decimal-comma', '--guardrail-plan', 'plan.csv'];
  const markdown = run(...options, '--out', 'report.md');
  assert.equal(markdown.status, 0, markdown.stderr);
  assert.match(markdown.stdout, /^0 of 1 guardrail need review/);
  assert.match(read('report.md'), /\| Pressure margin \| guardrail \| — .*\| — \| No p-value \| ≥ -0\.125 \| Within limit \|/);
  const csv = run(...options, '--format', 'csv', '--out', 'report.csv');
  assert.equal(csv.status, 0, csv.stderr);
  assert.match(read('report.csv'), /^Café Nord,002,margin,-0\.125,-0\.075,-0\.125,Lower,kPa,Within limit\r?$/m);
});

test('rejects malformed archived measurements without reinterpreting stored adjusted p-values', t => {
  const { exists, run, write } = workspace(t);
  const inputs = [
    ['0,1,50', '.002', /column 9 \("ci_low_pp"\): Use a finite number with a decimal comma or point/],
    ['1.234,56', '.002', /column 9 \("ci_low_pp"\): Use a finite number with a decimal comma or point/],
    ['0,1e-999', '.002', /column 9 \("ci_low_pp"\): nonzero value is too small/],
    ['0,125', '0,002', /column 12 \("p_adjusted"\): enter a value from 0 to 1/],
  ];
  for (const [index, [low, adjusted, error]] of inputs.entries()) {
    const file = `bad-${index}.csv`;
    write(file, `\uFEFF${header},p_adjusted,rejected\r\n`
      + `A,Flow,primary,higher,1000,1000,"0,200",kPa,"${low}",0.35,.002,"${adjusted}",true\r\n`);
    const result = run('--report', file, '--q', '0.05', '--report-decimal-comma', '--out', 'report.md');
    assert.equal(result.status, 2, result.stdout);
    assert.match(result.stderr, /line 2, column /);
    assert.match(result.stderr, error);
    assert.equal(exists('report.md'), false);
  }
});

test('keeps ordinary archived thousands and limits the decimal-comma option to stored reports', t => {
  const { exists, read, run, write } = workspace(t);
  write('archive.csv', `${header},p_adjusted,rejected\n`
    + 'A,Flow,primary,higher,"1,250","1,270",0.200,kPa,0.125,0.350,.002,.002,true\n');
  const result = run('--report', 'archive.csv', '--q', '0.05', '--out', 'ordinary.md');
  assert.equal(result.status, 0, result.stderr);
  assert.match(read('ordinary.md'), /Control users per row: 1,250\. Variant users per row: 1,270\./);
  const invalid = run('--apply', 'archive.csv', '--report-decimal-comma', '--out', 'invalid.csv');
  assert.equal(invalid.status, 2, invalid.stdout);
  assert.match(invalid.stderr, /--report-decimal-comma requires --report/);
  assert.equal(exists('invalid.csv'), false);
});

test('preserves mixed decimal points and commas in a one-row guardrail report', t => {
  const { read, run, write } = workspace(t);
  write('one.csv', '\uFEFFsep=;\r\nexperiment_id;variant_key;metric_key;metric;metric_role;bad_direction;delta_pp;unit;ci_low_pp;ci_high_pp;p_value\r\n'
    + 'Café Route;B;delay;Delay;guardrail;lower;;s;-0,125;-0.075;0,002');
  write('plan.csv', 'experiment_key,variant_key,metric_key,limit,unit\nCafé Route,B,delay,0.125,s\n');
  const args = ['--apply', 'one.csv', '--guardrail-plan', 'plan.csv'];
  const csv = run(...args, '--out', 'report.csv');
  assert.equal(csv.status, 0, csv.stderr);
  assert.match(csv.stdout, /^0 of 1 guardrail /);
  assert.match(read('report.csv'), /^Café Route,B,delay,-0\.125,-0\.075,-0\.125,Lower,s,Within limit\r?$/m);
  const md = run(...args, '--format', 'markdown', '--out', 'report.md');
  assert.equal(md.status, 0, md.stderr);
  assert.match(read('report.md'), /All guardrail intervals are within their limits\./);
});

test('reports malformed localized intervals without creating a report', t => {
  const { exists, run, write } = workspace(t);
  const headers = '\uFEFFsep=;\r\nexperiment_id;variant_key;metric_key;metric;metric_role;bad_direction;delta_pp;unit;ci_low_pp;ci_high_pp;p_value\r\n';
  write('plan.csv', 'experiment_key,variant_key,metric_key,limit,unit\nCafé Route,B,delay,0.125,s\n');
  for (const invalid of ['0,1,50', '1.234,56', '0,1e-999']) {
    write('one.csv', headers + `Café Route;B;delay;Delay;guardrail;higher;0,12;s;${invalid};0,15;0,002`);
    const result = run('--apply', 'one.csv', '--guardrail-plan', 'plan.csv', '--format', 'markdown', '--out', 'report.md');
    assert.equal(result.status, 2, `${invalid}: ${result.stdout}`);
    assert.match(result.stderr, /line 3, column 9 \("ci_low_pp"\).*(finite number|too small to represent)/);
    assert.equal(exists('report.md'), false);
  }
});

test('selects exact readout columns despite competing headers in a one-row export', t => {
  const { read, run, write } = workspace(t);
  write('library.csv', '\uFEFFsep=;\r\nPilot ID;Metric;term;Variant;Contrast ID;estimate;P-Value;p_value\r\n'
    + 'Café Branch;Legacy label;"Café | pickup";B;0007;;0,99;≤0,004');
  write('columns.json', '\uFEFF' + JSON.stringify({ metric: ' TERM ', keys: ['Variant', 'Contrast ID', 'contrast id', 'estimate'] }));
  const args = ['--apply', 'library.csv', '--group-column', 'Pilot ID', '--readout'];
  const mapped = run(...args, '--report-columns', 'columns.json', '--out', 'mapped.md');
  assert.equal(mapped.status, 0, mapped.stderr);
  assert.match(mapped.stdout, /P-value column: "p_value"/);
  assert.match(read('mapped.md'), /\| Metric \| Variant \| Contrast ID \| estimate \| Adjusted p-value \| P-value censored \|/);
  assert.ok(read('mapped.md').includes('| Café \\| pickup | B | 0007 |  | 0.004 | true |'));
  const defaultMetric = run(...args, '--out', 'default.md');
  assert.equal(defaultMetric.status, 0, defaultMetric.stderr);
  assert.match(read('default.md'), /\| Legacy label \| B \| 0\.004 \| true \|/);
});

test('rejects ambiguous or unavailable mapped readout headers without writing a report', t => {
  const { exists, run, write } = workspace(t);
  const cases = [
    ['Pilot ID,Metric,term, TERM ,p.value\nLIB-017,Old,First,Second,.002\n',
      { metric: 'term' }, /line 1, column 4 \(" TERM "\).*duplicate header/],
    ['Pilot ID,Metric,p.value\nLIB-017,Old,.002\n',
      { metric: 'term' }, /line 1, column "term": missing readout header/],
    ['Pilot ID,Metric,p.value\nLIB-017,Old,.002\n',
      { keys: ['Contrast ID'] }, /line 1, column "Contrast ID": missing readout header/],
    ['Pilot ID,Metric,term,p.value\nLIB-017,Old,,.002\n',
      { metric: 'term' }, /line 2, column 3 \("term"\).*fill in this cell/],
  ];
  for (const [input, columns, diagnostic] of cases) {
    write('library.csv', input);
    write('columns.json', JSON.stringify(columns));
    const result = run('--apply', 'library.csv', '--group-column', 'Pilot ID', '--readout',
      '--report-columns', 'columns.json', '--out', 'weekly.md');
    assert.equal(result.status, 2, result.stdout);
    assert.match(result.stderr, diagnostic);
    assert.equal(exists('weekly.md'), false);
  }
});

test('rejects generated columns and conflicting headings in mapped readouts', t => {
  const { exists, run, write } = workspace(t);
  write('library.csv', 'Pilot ID,Metric,term,Adjusted p-value,p.value\nLIB-017,Old,New,0.8,.002\n');
  const cases = [
    [{ metric: 'p_adjusted' }, /"p_adjusted".*generated BH column/],
    [{ keys: ['rejected'] }, /"rejected".*generated BH column/],
    [{ keys: ['Adjusted p-value'] }, /"Adjusted p-value".*already used in the readout/],
    [{ metric: 'term', keys: ['Metric'] }, /"Metric".*already used in the readout/],
  ];
  for (const [columns, diagnostic] of cases) {
    write('columns.json', JSON.stringify(columns));
    const result = run('--apply', 'library.csv', '--group-column', 'Pilot ID', '--readout',
      '--report-columns', 'columns.json', '--out', 'weekly.md');
    assert.equal(result.status, 2, result.stdout);
    assert.match(result.stderr, diagnostic);
    assert.equal(exists('weekly.md'), false);
  }
});

test('preserves the censored flag in Markdown reports from raw and adjusted input', t => {
  const { read, run, write } = workspace(t);
  write('input.csv', sample.replace(',pp,1.06,3.58,.001\n', ',pp,1.06,3.58,<.001\n'));
  const direct = run('--apply', 'input.csv', '--format', 'markdown', '--keep-missing', '--out', 'direct.md');
  assert.equal(direct.status, 0, direct.stderr);
  const adjustment = run('--apply', 'input.csv', '--group-column', 'experiment_id', '--keep-missing', '--out', 'adjusted.csv');
  assert.equal(adjustment.status, 0, adjustment.stderr);
  const imported = run('--report', 'adjusted.csv', '--q', '0.05', '--out', 'imported.md');
  assert.equal(imported.status, 0, imported.stderr);
  const report = read('direct.md');
  assert.equal(report, read('imported.md'));
  assert.match(report, /\| Adjusted p-value \| P-value censored \|/);
  assert.match(report, /^\| Checkout \| .* \| true \|$/m);
});

test('validates stored censor flags before writing a Markdown report', async t => {
  const cases = [
    ['unrecognized flag', '<.001,.001,true,yes', /Enter true for a p-value bound or false for an exact p-value/],
    ['missing flag for a computed test', '<.001,.001,true,', /Enter true for a p-value bound or false for an exact p-value/],
    ['flag for an unavailable test', ',,,true', /Leave this cell blank when the adjusted p-value and decision are blank/],
  ];
  for (const [name, results, advice] of cases) {
    await t.test(name, subtest => {
      const { exists, run, write } = workspace(subtest);
      write('adjusted.csv', `${header},p_adjusted,rejected,p_value_censored\r\n`
        + `A,"Search |\r\nresults",primary,lower,1250,1270,2.32,pp,1.06,3.58,${results}\r\n`);
      const result = run('--report', 'adjusted.csv', '--q', '0.05', '--include-planned', '--out', 'report.md');
      assert.equal(result.status, 2, result.stdout);
      assert.match(result.stderr, /"adjusted\.csv": line 3, column 14 \("p_value_censored"\):/);
      assert.match(result.stderr, advice);
      assert.equal(exists('report.md'), false);
    });
  }
});

test('reports the same discoveries from raw or adjusted CSV, with worsening guardrails first', t => {
  const { write, read, run } = workspace(t);
  write('input.csv', sample);
  const direct = run('--apply', 'input.csv', '--format', 'markdown', '--keep-missing', '--out', 'direct.md');
  assert.equal(direct.status, 0, direct.stderr);
  assert.equal(direct.stdout, '4 discoveries in 3 experiments. 2 guardrails with BH-significant worsening.\n'
    + 'P-value column: "p_value". Group column: "experiment_id".\nOpen "direct.md" for the Markdown report.\n');
  const adjustment = run('--apply', 'input.csv', '--group-column', 'experiment_id', '--keep-missing', '--out', 'adjusted.csv');
  assert.equal(adjustment.status, 0, adjustment.stderr);
  const imported = run('--report', 'adjusted.csv', '--out', 'imported.md', '--q', '0.05');
  assert.equal(imported.status, 0, imported.stderr);
  const report = read('direct.md');
  assert.equal(read('imported.md'), report);
  assert.match(report, /BH target q = 0\.05 within each experiment/);
  assert.equal(report.match(/Change units are pp\./g)?.length, 1);
  assert.ok(report.includes([
    '## Experiment 007', '', '2 discoveries out of 3 tests.', '',
    'Control users per row: 1,250. Variant users per row: 1,270.', '',
    '| Metric | Role | Guardrail status | Change (95% CI) | Adjusted p-value |',
  ].join('\n')));
  assert.ok(report.includes([
    '## Experiment 008', '', '2 discoveries out of 3 tests (1 without a p-value).', '',
    'Control users per row: 1,000.', '',
    '| Metric | Role | Guardrail status | Variant users | Change (95% CI) | Adjusted p-value |',
  ].join('\n')));
  assert.match(report, /## Experiment 009\n\n0 discoveries out of 1 test/);
  assert.doesNotMatch(report, /Retries|Abandons/);
  const discoveries = report.split('\n').filter(line => /^\| (Payment errors|Checkout|Refunds|Timeouts) /.test(line));
  // For 007, min(3 * .001, 3 * .002 / 2) = .003 for checkout, and 3 * .002 / 2 = .003 for payment errors.
  // For 008, the missing test counts toward m = 3. Both adjusted p-values are .015.
  assert.deepEqual(discoveries, [
    String.raw`| Payment errors | guardrail | Worsened | +1.01 \[+0.40, +1.62\] | 0.003 |`,
    String.raw`| Checkout | primary |  | +2.32 \[+1.06, +3.58\] | 0.003 |`,
    String.raw`| Refunds | guardrail | Worsened | 1,020 | -1.2 \[-1.8, -0.6\] | 0.015 |`,
    String.raw`| Timeouts | guardrail | Improved | 1,002 | -1.2 \[-1.8, -0.6\] | 0.015 |`,
  ]);
});

test('weekly summary skips all-comma CSV rows and still locates partially filled rows', t => {
  const { write, read, exists, run } = workspace(t);
  const weeklyHeader = '\uFEFFexperiment_id,variant_key,metric_key,metric_role,bad_direction,owner_team,readout_date,delta_pp,unit,ci_low_pp,ci_high_pp';
  const primary = 'E1,B,checkout,primary,,Flow,2026-12-07,.8,pp,.5,1.1';
  const guardrail = 'E1,B,pay_fail,guardrail,higher,Flow,2026-12-07,.1,pp,-.1,.2';
  const empty = ',,,,,,,,,,';
  write('plan.csv', '\uFEFFexperiment_key,variant_key,metric_key,limit,unit\r\n,,,,\r\nE1,B,pay_fail,.30,pp\r\n');
  write('readout.csv', [weeklyHeader, primary, empty, guardrail, empty].join('\r\n'));
  const options = ['--apply', 'readout.csv', '--guardrail-plan', 'plan.csv', '--weekly-summary'];
  const result = run(...options, '--out', 'week.csv');
  assert.equal(result.status, 0, result.stderr);
  const [, ...rows] = read('week.csv').trimEnd().split(/\r?\n/);
  assert.equal(rows.length, 1);
  assert.match(rows[0], /^E1,B,All guardrails within limits,/);

  write('readout.csv', [weeklyHeader, primary, empty, guardrail.replace(',guardrail,', ',,')].join('\r\n'));
  const invalid = run(...options, '--out', 'invalid.csv');
  assert.equal(invalid.status, 2, invalid.stderr);
  assert.match(invalid.stderr, /"readout\.csv": line 4, column 4 \("metric_role"\): fill in this cell/);
  assert.equal(exists('invalid.csv'), false);
});

test('maps export headers, preserves date and ID keys, and formats literal Markdown text', t => {
  const { write, read, run } = workspace(t);
  write('input.csv', '\uFEFF\r\n Batch , Measure , KIND , Worse If , A Users , B Users , Diff , Units , Lo , Hi , P , SKU , Month End \r\n'
    + '0007,"Spend | <tax>",GUARDRAIL, HIGHER ,"1,250",1280,"1,020.50",cents,20.25,1900,.01,0002,11/30/2026\r\n'
    + '\r\n0008,Order value,primary,,950,980,1,cents,-1,3,.02,0004,2026-11-30\r\n');
  write('columns.json', JSON.stringify({ metric: 'measure', role: 'kind', direction: 'worse if',
    control: 'a users', variant: 'b users', effect: 'diff', unit: 'units', low: 'lo', high: 'hi', keys: ['SKU', 'Month End'] }));
  const result = run('--apply', 'input.csv', '--format', 'markdown', '--group-column', ' bAtch ', '--p-column', 'p',
    '--report-columns', 'columns.json', '--ci-level', '90', '--q', '.02', '--out', 'report.md');
  assert.equal(result.status, 0, result.stderr);
  const report = read('report.md');
  assert.match(report, /BH target q = 0\.02 within each experiment/);
  assert.match(report, /Change \(90% CI\).*\| SKU \| Month End \|/);
  assert.match(report, /## Experiment 0007/);
  assert.ok(report.includes(String.raw`| Spend \| &lt;tax&gt; | GUARDRAIL | Worsened | +1020.50 \[+20.25, +1900\] | 0.01 | 0002 | 11/30/2026 |`));
  assert.match(report, /## Experiment 0008[\s\S]*\| 0004 \| 2026-11-30 \|/);
});

test('uses the stored decision near the BH cutoff and requires the source q', t => {
  const { write, read, run } = workspace(t);
  write('adjusted.csv', `\uFEFF${header},p_adjusted,rejected\nA,Checkout,primary,,100,100,1,pp,0,2,.05,.05,false\n`);
  const missingQ = run('--report', 'adjusted.csv', '--out', 'report.md');
  assert.equal(missingQ.status, 2);
  assert.match(missingQ.stderr, /--q.*used to adjust/i);
  const result = run('--report', 'adjusted.csv', '--out', 'report.md', '--q', '.05');
  assert.equal(result.status, 0, result.stderr);
  assert.match(read('report.md'), /0 discoveries in 1 experiment\. 0 guardrails with BH-significant worsening\./);
  assert.doesNotMatch(read('report.md'), /\| Checkout \|/);
});

test('includes all planned rows and only discovered exploratory rows without changing the BH family', t => {
  const { write, read, run } = workspace(t);
  const compactHeader = ' Experiment_ID , Metric , Metric_Role , Bad_Direction , Delta_PP , Unit , CI_Low_PP , CI_High_PP , P_Value , Arm , Metric key , Readout date ';
  write('input.csv', `\uFEFF${compactHeader}\r\n`
    + '001,Checkout,PRIMARY,,2,pp,1,3,.001,00B,checkout,2026-11-30\r\n'
    + '\r\n001,Payment failure,Guardrail,higher,0.282,pp,-0.203,0.766,.24,00B,pay_fail,2026-11-30\r\n'
    + '001,Latency,exploratory,,"1,250",ms,700,1800,.002,00B,latency,2026-11-30\r\n'
    + '001,Coupon,secondary,,0,pp,-1,1,.8,00B,coupon,2026-11-30\r\n'
    + '001,Payment failure,guardrail,higher,1.3,pp,.4,2.2,.003,00C,pay_fail,2026-11-30\r\n'
    + '002,Checkout,primary,,0.2,pp,-0.3,0.7,.4,00B,checkout,11/30/2026\r\n');
  write('columns.json', '{"keys":["arm","metric key","readout date"]}');
  const options = ['--include-planned', '--report-columns', 'columns.json'];
  const direct = run('--apply', 'input.csv', '--format', 'markdown', ...options, '--out', 'direct.md');
  assert.equal(direct.status, 0, direct.stderr);
  assert.equal(direct.stdout, '3 discoveries in 2 experiments. 1 guardrail with BH-significant worsening. 4 planned results shown.\n'
    + 'P-value column: "P_Value". Group column: "Experiment_ID".\nOpen "direct.md" for the Markdown report.\n');
  const report = read('direct.md');
  assert.match(report, /Source file input\.csv\. fdr-cliff \d+\.\d+\.\d+\./);
  assert.match(report, /BH target q = 0\.05 within each experiment/);
  assert.match(report, /## Experiment 001\n\nReadout date 2026-11-30\./);
  assert.match(report, /## Experiment 002\n\nReadout date 11\/30\/2026\.\n\n0 discoveries out of 1 test/);
  assert.doesNotMatch(report, /\| Readout date \|/);
  assert.doesNotMatch(report, /Coupon|Control users|Variant users|Change units/);
  // Experiment 001 has five tests. At rank 3, 5 * .003 / 3 = .005, also the
  // minimum for ranks 1 and 2. At rank 4, 5 * .24 / 4 = .3, below rank 5's .8.
  assert.deepEqual(report.split('\n').filter(line => /^\| (Payment failure|Checkout|Latency) /.test(line)), [
    String.raw`| Payment failure | guardrail | +1.3 \[+.4, +2.2\] pp | 0.005 | Discovery (worsened) | 00C | pay\_fail |`,
    String.raw`| Checkout | PRIMARY | +2 \[+1, +3\] pp | 0.005 | Discovery | 00B | checkout |`,
    String.raw`| Payment failure | Guardrail | +0.282 \[-0.203, +0.766\] pp | 0.3 | No discovery | 00B | pay\_fail |`,
    String.raw`| Latency | exploratory | +1250 \[+700, +1800\] ms | 0.005 | Discovery | 00B | latency |`,
    String.raw`| Checkout | primary | +0.2 \[-0.3, +0.7\] pp | 0.4 | No discovery | 00B | checkout |`,
  ]);

  const adjustment = run('--apply', 'input.csv', '--group-column', 'experiment_id', '--out', 'adjusted.csv');
  assert.equal(adjustment.status, 0, adjustment.stderr);
  const imported = run('--report', 'adjusted.csv', '--q', '0.05', ...options, '--out', 'imported.md');
  assert.equal(imported.status, 0, imported.stderr);
  assert.equal(read('imported.md'), report.replace('Source file input.csv.', 'Source file adjusted.csv.'));
});

test('keeps row dates when an experiment has different dates and omits blank dates', t => {
  const { write, read, run } = workspace(t);
  write('input.csv', `${header},readout_date,arm_key\n`
    + 'A,Checkout,primary,,100,100,1,pp,0,2,.05,2026-11-29,01\n'
    + 'A,Checkout,primary,,100,100,1,pp,0,2,.05,2026-11-30,02\n'
    + 'B,Checkout,primary,,100,100,1,pp,0,2,.05,,01\n');
  write('columns.json', '{"keys":["readout_date","arm_key"]}');
  const result = run('--apply', 'input.csv', '--format', 'markdown', '--include-planned',
    '--report-columns', 'columns.json', '--out', 'report.md');
  assert.equal(result.status, 0, result.stderr);
  const [first, second] = read('report.md').split('## Experiment B');
  assert.ok(first.includes(String.raw`| BH result | readout\_date | arm\_key |`));
  assert.match(first, /\| 2026-11-29 \| 01 \|/);
  assert.match(first, /\| 2026-11-30 \| 02 \|/);
  assert.ok(second.includes(String.raw`| BH result | arm\_key |`));
  assert.doesNotMatch(second, /readout/i);
});

test('shows unavailable planned tests separately from stored non-discoveries', t => {
  const { write, read, run } = workspace(t);
  write('adjusted.csv', `${header},p_adjusted,rejected\n`
    + 'A,Checkout,primary,,100,100,1,pp,0,2,.05,.05,false\n'
    + 'A,Refunds,Guardrail,higher,100,100,,pp,,,,,\n'
    + 'A,Timeouts,guardrail,higher,100,100,0.2,pp,-0.1,0.5,,,\n'
    + 'A,Coupon,exploratory,,,,,,,,,,\n');
  const imported = run('--report', 'adjusted.csv', '--q', '.05', '--include-planned', '--out', 'imported.md');
  assert.equal(imported.status, 0, imported.stderr);
  const report = read('imported.md');
  assert.match(report, /0 guardrails with BH-significant worsening\./);
  assert.match(report, /0 discoveries out of 4 tests \(3 without p-values\)/);
  assert.equal(report.match(/Change units are pp\./g)?.length, 1);
  assert.doesNotMatch(report, /Coupon/);
  assert.ok(report.includes(String.raw`| Checkout | primary | +1 \[0, +2\] | 0.05 | No discovery |`));
  assert.ok(report.includes('| Refunds | Guardrail | — | — | No p-value |'));
  assert.ok(report.includes(String.raw`| Timeouts | guardrail | +0.2 \[-0.1, +0.5\] | — | No p-value |`));
});

test('requires Markdown and reports invalid planned fields with their source location', t => {
  const { write, exists, run } = workspace(t);
  write('input.csv', `${header}\n\nA,Checkout,primary,,100,100,1,pp,2,0,.8\n`);
  const csv = run('--apply', 'input.csv', '--include-planned', '--out', 'adjusted.csv');
  assert.equal(csv.status, 2, csv.stderr);
  assert.match(csv.stderr, /--include-planned requires a Markdown report/);
  assert.equal(exists('adjusted.csv'), false);
  const md = run('--apply', 'input.csv', '--format', 'markdown', '--include-planned', '--out', 'review.md');
  assert.equal(md.status, 2, md.stderr);
  assert.match(md.stderr, /"input\.csv": line 3, column 10.*ci_high_pp.*upper.*lower/);
  assert.equal(exists('review.md'), false);
});

test('reports the input row, column, and fix for bad report data', async t => {
  const cases = [
    ['invalid grouping of thousands', 'higher,"12,50",1100,1,pp,0,2,.001', /column 5.*control_users.*whole number/i],
    ['missing guardrail direction', ',1000,1100,1,pp,0,2,.001', /column 4.*bad_direction.*higher.*lower/i],
    ['missing units', 'higher,1000,1100,1,,0,2,.001', /column 8.*unit.*fill in/i],
    ['reversed interval', 'higher,1000,1100,1,pp,2,0,.001', /column 10.*ci_high_pp.*upper.*lower/i],
    ['decimal comma', 'higher,1000,1100,"1,25",pp,0,2,.001', /column 7.*delta_pp.*decimal point/i],
  ];
  for (const [name, fields, message] of cases) {
    await t.test(name, child => {
      const { write, exists, run } = workspace(child);
      write('input.csv', `${header}\n\n \t\nA,Metric,guardrail,${fields}\n`);
      const result = run('--apply', 'input.csv', '--format', 'markdown', '--out', 'report.md');
      assert.equal(result.status, 2, result.stderr);
      assert.match(result.stderr, /^fdr-cliff: "input\.csv": line 4, /);
      assert.match(result.stderr, message);
      assert.equal(result.stdout, '');
      assert.equal(exists('report.md'), false);
    });
  }
});

test('rejects bad mappings, inconsistent decisions and overwrites', t => {
  const { write, read, exists, run } = workspace(t);
  write('adjusted.csv', `${header},p_adjusted,rejected\nA,Metric,guardrail,higher,1000,1100,1,pp,0,2,.001,.001,yes\n`);
  const args = ['--report', 'adjusted.csv', '--out', 'report.md', '--q', '.05'];
  write('columns.json', '{"role":"Other role"}');
  const mapping = run(...args, '--report-columns', 'columns.json');
  assert.equal(mapping.status, 2, mapping.stderr);
  assert.match(mapping.stderr, /"adjusted\.csv": line 1, column "Other role".*--report-columns/);
  const decision = run(...args);
  assert.equal(decision.status, 2, decision.stderr);
  assert.match(decision.stderr, /"adjusted\.csv": line 2, column 13.*rejected.*true.*false/i);
  assert.equal(exists('report.md'), false);
  write('input.csv', sample);
  write('report.md', 'existing report\n');
  const overwrite = run('--apply', 'input.csv', '--format', 'markdown', '--keep-missing', '--out', 'report.md');
  assert.equal(overwrite.status, 2, overwrite.stderr);
  assert.match(overwrite.stderr, /already exists.*new path with --out/);
  assert.equal(read('report.md'), 'existing report\n');
});

test('rejects the retired run record option before writing an output file', t => {
  const { write, exists, run } = workspace(t);
  write('input.csv', sample);
  const sha = 'a123456789012345678901234567890123456789';
  const result = run('--apply', 'input.csv', '--group-column', 'experiment_id', '--keep-missing',
    '--out', 'adjusted.csv', '--record-run', sha);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Unknown option '--record-run'/);
  assert.equal(exists('adjusted.csv'), false);
});
