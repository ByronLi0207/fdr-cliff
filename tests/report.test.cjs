const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const test = require('node:test');

const cli = path.join(__dirname, '..', 'bin', 'fdr-cliff.js');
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

test('reports the same discoveries from raw or adjusted CSV, with worsening guardrails first', t => {
  const { write, read, run } = workspace(t);
  write('input.csv', sample);
  const direct = run('--apply', 'input.csv', '--format', 'markdown', '--keep-missing', '--out', 'direct.md');
  assert.equal(direct.status, 0, direct.stderr);
  assert.equal(direct.stdout, '4 discoveries in 3 experiments. 2 worsening guardrails.\nOpen "direct.md" for the Markdown report.\n');
  const adjustment = run('--apply', 'input.csv', '--group-column', 'experiment_id', '--keep-missing', '--out', 'adjusted.csv');
  assert.equal(adjustment.status, 0, adjustment.stderr);
  const imported = run('--report', 'adjusted.csv', '--out', 'imported.md', '--q', '0.05');
  assert.equal(imported.status, 0, imported.stderr);
  const report = read('direct.md');
  assert.equal(read('imported.md'), report);
  assert.match(report, /BH target q = 0\.05 within each experiment/);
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
    String.raw`| Payment errors | guardrail | Worsened | +1.01 \[+0.40, +1.62\] pp | 0.003 |`,
    String.raw`| Checkout | primary |  | +2.32 \[+1.06, +3.58\] pp | 0.003 |`,
    String.raw`| Refunds | guardrail | Worsened | 1,020 | -1.2 \[-1.8, -0.6\] pp | 0.015 |`,
    String.raw`| Timeouts | guardrail | Improved | 1,002 | -1.2 \[-1.8, -0.6\] pp | 0.015 |`,
  ]);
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
  assert.ok(report.includes(String.raw`| Spend \| &lt;tax&gt; | GUARDRAIL | Worsened | +1020.50 \[+20.25, +1900\] cents | 0.01 | 0002 | 11/30/2026 |`));
  assert.match(report, /## Experiment 0008[\s\S]*\| 0004 \| 2026-11-30 \|/);
});

test('uses the stored decision near the BH cutoff and requires the source q', t => {
  const { write, read, run } = workspace(t);
  write('adjusted.csv', `${header},p_adjusted,rejected\nA,Checkout,primary,,100,100,1,pp,0,2,.05,.05,false\n`);
  const missingQ = run('--report', 'adjusted.csv', '--out', 'report.md');
  assert.equal(missingQ.status, 2);
  assert.match(missingQ.stderr, /--q.*used to adjust/i);
  const result = run('--report', 'adjusted.csv', '--out', 'report.md', '--q', '.05');
  assert.equal(result.status, 0, result.stderr);
  assert.match(read('report.md'), /0 discoveries in 1 experiment\. 0 worsening guardrails\./);
  assert.doesNotMatch(read('report.md'), /\| Checkout \|/);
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

test('prints an opt-in archive line with the source path, group, target and supplied commit', t => {
  const { write, read, exists, run } = workspace(t);
  write('input.csv', sample);
  const sha = 'a123456789012345678901234567890123456789';
  const args = ['--apply', 'input.csv', '--group-column', 'experiment_id', '--keep-missing', '--q', '0.040', '--out', 'adjusted.csv'];
  const invalid = run(...args, '--record-run', 'a12345');
  assert.equal(invalid.status, 2);
  assert.match(invalid.stderr, /--record-run.*full 40-character Git SHA/);
  assert.equal(exists('adjusted.csv'), false);
  const result = run(...args, '--format', 'csv', '--record-run', sha);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trimEnd().split('\n').at(-1),
    `Run record: input="input.csv" group_column="experiment_id" q=0.04 git_sha=${sha}`);
  const baseline = run(...args.slice(0, -1), 'ordinary.csv');
  assert.equal(baseline.status, 0, baseline.stderr);
  assert.doesNotMatch(baseline.stdout, /Run record/);
  assert.equal(read('adjusted.csv'), read('ordinary.csv'));
});
