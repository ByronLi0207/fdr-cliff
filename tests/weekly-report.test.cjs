const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const test = require('node:test');

const cli = path.join(__dirname, '..', 'bin', 'fdr-cliff.js');
const readoutHeader = 'experiment_id,variant_key,metric_key,metric_role,bad_direction,owner_team,readout_date,delta_pp,unit,ci_low_pp,ci_high_pp';
const planHeader = 'experiment_key,variant_key,metric_key,limit,unit';

function workspace(t) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'fdr-cliff-weekly-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(path.join(cwd, 'out'));
  return {
    write: (name, rows) => writeFileSync(path.join(cwd, name), rows.join('\r\n') + '\r\n', 'utf8'),
    read: name => readFileSync(path.join(cwd, name), 'utf8'),
    exists: name => existsSync(path.join(cwd, name)),
    run: (...args) => spawnSync(process.execPath, [cli, '--apply', 'readout.csv', ...args], {
      cwd, encoding: 'utf8', env: { ...process.env, LANG: 'C', LC_ALL: 'C' },
    }),
  };
}

function checkOutput(result, summary, output) {
  assert.equal(result.status, 0, result.stderr);
  const [first, second] = result.stdout.split(/\r?\n/);
  assert.equal(first, summary);
  const [, destination] = second.match(/^Open ("(?:[^"\\]|\\.)*") /) ?? [];
  assert.ok(destination, second);
  assert.equal(path.normalize(JSON.parse(destination)), path.normalize(output));
}

test('filters by experiment and variant and summarizes complete variants from the batch plan', t => {
  const { write, read, run } = workspace(t);
  write('readout.csv', [
    '\uFEFF',
    ' Batch ID , Arm ID , Measure ID , Metric role , Bad_Direction , Owner team , Readout date , Delta_PP , Unit , CI_Low_PP , CI_High_PP , Metric name ',
    '0007,00B,checkout,primary,,Checkout Flow,2026-12-07,.61,pp,.3,.92,Checkout completion',
    '0007,00C,checkout,primary,,Payments,12/07/2026,"1,250.25",ms,1200,"1,300",Checkout duration',
    '0007,00B,pay_failure, GUARDRAIL ,higher,Other link date,12/07/2026,.21,pp,-.02,.44,Payment failures',
    '',
    '0007,00B,revenue,guardrail,lower,,,-.6,USD/user,-.9,-.4,Revenue per user',
    '0007,00B,retry,guardrail,higher,,,,pp,-.02,,Payment retries',
    '0007,00C,pay_failure,guardrail,higher,,,,pp,0,.30,Payment failures',
    'Cafe\u0301,00B,checkout,primary,,Café Flow,2026-12-08,.2,pp,-.1,.5,Checkout completion',
    'Cafe\u0301,00B,revenue,guardrail,lower,,,,USD/user,-.35,.1,Revenue per user',
  ]);
  const batchHeader = '\uFEFF Experiment_KEY , Variant_Key , Metric_key , Limit , UNIT ,Approved by';
  const firstPlanRow = ' Café ,00B,revenue,.35,USD/user,Revenue team';
  write('register.csv', [
    batchHeader + ',Empty notes',
    firstPlanRow + ',',
    '0007,00B,pay_failure,.30,PP,,',
    '0007,00B,revenue,.35,USD/user,,',
    '0007,00C,pay_failure,.30,pp,,',
    '0007,00B,retry,.30,pp,,',
    '0007,00D,pay_failure,.30,pp,,',
    '0008,00B,pay_failure,.30,pp,,',
  ]);
  write('columns.json', [JSON.stringify({
    variantKey: 'Arm ID', metricKey: 'Measure ID', role: 'Metric role', metric: 'Metric name',
    owner: 'Owner team', date: 'Readout date',
  })]);
  const common = ['--group-column', ' batch ID ', '--report-columns', 'columns.json'];
  const batch = path.join('out', 'batch.csv');
  const filtered = run(...common, '--guardrail-plan', 'register.csv', '--filter-plan', '--out', batch);
  checkOutput(filtered, 'Kept 5 of 7 plan rows for this readout.', batch);
  assert.deepEqual(read(batch).trimEnd().split(/\r?\n/), [batchHeader, firstPlanRow,
    '0007,00B,pay_failure,.30,PP,', '0007,00B,revenue,.35,USD/user,', '0007,00C,pay_failure,.30,pp,', '0007,00B,retry,.30,pp,']);

  const csv = path.join('out', 'week.csv');
  const input = [...common, '--guardrail-plan', batch, '--weekly-summary', '--ci-level', '90'];
  const summary = run(...input, '--out', csv);
  checkOutput(summary, '1 of 3 variants need review.', csv);
  assert.match(summary.stdout, /Source intervals: 90% confidence\. Readout: readout\.csv\. Plan: batch\.csv\. Columns: columns\.json\. fdr-cliff [\d.]+\./);
  const [heading, ...records] = read(csv).trimEnd().split(/\r?\n/);
  assert.equal(heading, '\uFEFFExperiment key,Variant key,Review status,Owner,Readout date,Primary metric key,Primary metric,Primary change,Interval low,Interval high,Change unit,Crossing limit,Beyond limit,No interval,Planned guardrails');
  const rows = records.map(record => {
    const cells = record.split(',');
    return [...cells.slice(0, 7), ...cells.slice(7, 10).map(Number), cells[10], ...cells.slice(11).map(Number)];
  });
  // B straddles +.30 on payment, lies wholly below -.35 on revenue and has
  // an incomplete retry interval. Both other arms end at a safe boundary.
  assert.deepEqual(rows, [
    ['0007', '00B', 'Review guardrails', 'Checkout Flow', '2026-12-07', 'checkout', 'Checkout completion', .61, .3, .92, 'pp', 1, 1, 1, 3],
    ['0007', '00C', 'All guardrails within limits', 'Payments', '12/07/2026', 'checkout', 'Checkout duration', 1250.25, 1200, 1300, 'ms', 0, 0, 0, 1],
    ['Cafe\u0301', '00B', 'All guardrails within limits', 'Café Flow', '2026-12-08', 'checkout', 'Checkout completion', .2, -.1, .5, 'pp', 0, 0, 0, 1],
  ]);

  const markdown = path.join('out', 'week.md');
  checkOutput(run(...input, '--format', 'markdown', '--out', markdown), '1 of 3 variants need review.', markdown);
  const report = read(markdown);
  assert.match(report, /Source intervals: 90% confidence\./);
  assert.match(report, /Checkout duration \(checkout\).*\+1250\.25 .*\+1300.* ms \| 0 \| 0 \| 0 \| 1 \|/);
  assert.match(report, /Checkout completion \(checkout\).*\+\.61 .*\+\.92.* pp \| 1 \| 1 \| 1 \| 3 \|/);
});

test('retains missing planned guardrails for variants present in the weekly readout', async t => {
  const first = 'E1,B,g1,.30,pp';
  const second = 'E1,B,g2,.30,pp';
  const cases = [
    ['partial guardrail export', ['E1,B,g1,guardrail,higher,,,,pp,-.1,.2'], 3, 'g2'],
    ['primary-only export', [], 2, 'g1'],
  ];
  for (const [name, guardrails, line, missing] of cases) {
    await t.test(name, child => {
      const { write, read, exists, run } = workspace(child);
      write('readout.csv', [readoutHeader, 'E1,B,checkout,primary,,,2026-12-07,.7,pp,.4,.9', ...guardrails]);
      write('register.csv', [planHeader, first, 'E1,C,g1,.30,pp', 'E9,B,g1,.30,pp', second]);
      const filtered = run('--guardrail-plan', 'register.csv', '--filter-plan', '--out', 'batch.csv');
      assert.equal(filtered.status, 0, filtered.stderr);

      const summary = run('--guardrail-plan', 'batch.csv', '--weekly-summary', '--out', 'week.csv');
      assert.equal(summary.status, 2, summary.stdout);
      assert.ok(summary.stderr.includes(`"batch.csv": line ${line}, column 3 ("metric_key")`), summary.stderr);
      assert.ok(summary.stderr.includes(`no guardrail result matches planned key ["E1","B","${missing}"] in "readout.csv"`), summary.stderr);
      assert.match(summary.stderr, /add the missing guardrail result or correct the result keys/i);
      assert.equal(summary.stdout, '');
      assert.equal(exists('week.csv'), false);

      checkOutput(filtered, 'Kept 2 of 4 plan rows for this readout.', 'batch.csv');
      assert.deepEqual(read('batch.csv').trimEnd().split(/\r?\n/), [`\uFEFF${planHeader}`, first, second]);
    });
  }
});

test('keeps variants without a complete primary result or guardrail plan and drops empty columns', t => {
  const { write, read, run } = workspace(t);
  write('readout.csv', [
    readoutHeader,
    '008,B,checkout,primary,,,2026-12-07,.7,pp,.4,.9',
    '008,C,revenue,secondary,,,2026-12-08,.6,USD/user,.3,.9',
    '009,C,checkout,primary,,,2026-12-08,,pp,,',
  ]);
  write('empty.csv', [planHeader]);
  const args = ['--guardrail-plan', 'empty.csv', '--weekly-summary'];
  checkOutput(run(...args, '--out', 'week.csv'), '3 of 3 variants need review.', 'week.csv');
  const [heading, ...rows] = read('week.csv').trimEnd().split(/\r?\n/);
  assert.ok(!heading.includes('Owner'), heading);
  assert.ok(!heading.includes('Primary metric,'), heading);
  assert.match(rows[0], /^008,B,No guardrails planned,/);
  assert.match(rows[1], /^008,C,Missing primary readout,/);
  assert.match(rows[2], /^009,C,Missing primary readout,/);
  checkOutput(run(...args, '--format', 'markdown', '--out', 'week.md'), '3 of 3 variants need review.', 'week.md');
  assert.match(read('week.md'), /Primary change unit: pp\./);
  assert.doesNotMatch(read('week.md'), /pp \|/);
});

test('reports source cells for weekly input problems and leaves the destination unwritten', async t => {
  const primary = '009,B,checkout,primary,,Flow,2026-12-07,.8,pp,.5,1.1';
  const guard = '009,B,payment,guardrail,higher,Flow,2026-12-07,.4,pp,.1,.8';
  const plan = '009,B,payment,.30,pp';
  const cases = [
    ['duplicate primary', [primary, primary, guard], [plan], 'readout.csv', 3, /mark one metric as primary/i, '--weekly-summary'],
    ['unused register row', [primary, guard], [plan, '009,C,payment,.30,pp'], 'plan.csv', 3, /remove this row.*batch/i, '--weekly-summary'],
    ['unplanned guardrail', [primary, guard], [], 'readout.csv', 3, /add its limit/i, '--filter-plan'],
    ['duplicate guardrail', [primary, guard, guard], [plan], 'readout.csv', 4, /keep one result/i, '--filter-plan'],
    ['bad grouped number', [primary, guard.replace('.1,.8', '".1,25",.8')], [plan], 'readout.csv', 3, /quote grouped thousands/i, '--weekly-summary'],
  ];
  for (const [name, readout, register, file, line, advice, mode] of cases) {
    await t.test(name, child => {
      const { write, exists, run } = workspace(child);
      write('readout.csv', [readoutHeader, ...readout]);
      write('plan.csv', [planHeader, ...register]);
      const result = run('--guardrail-plan', 'plan.csv', mode, '--out', 'week.csv');
      assert.equal(result.status, 2, result.stderr);
      assert.ok(result.stderr.includes(`${JSON.stringify(file)}: line ${line}, column `), result.stderr);
      assert.match(result.stderr, advice);
      assert.equal(result.stdout, '');
      assert.equal(exists('week.csv'), false);
    });
  }
});
