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
  assert.equal(heading, '\uFEFFExperiment key,Variant key,Review status,Owner,Readout date,Primary metric key,Primary metric,Primary change,Interval low,Interval high,Change unit,Crossing limit,Beyond limit,No interval,Planned guardrails,Source CI level');
  const rows = records.map(record => {
    const cells = record.split(',');
    return [...cells.slice(0, 7), ...cells.slice(7, 10).map(Number), cells[10], ...cells.slice(11, 15).map(Number), cells[15]];
  });
  // B straddles +.30 on payment, lies wholly below -.35 on revenue and has
  // an incomplete retry interval. Both other arms end at a safe boundary.
  assert.deepEqual(rows, [
    ['0007', '00B', 'Review guardrails', 'Checkout Flow', '2026-12-07', 'checkout', 'Checkout completion', .61, .3, .92, 'pp', 1, 1, 1, 3, '90%'],
    ['0007', '00C', 'All guardrails within limits', 'Payments', '12/07/2026', 'checkout', 'Checkout duration', 1250.25, 1200, 1300, 'ms', 0, 0, 0, 1, '90%'],
    ['Cafe\u0301', '00B', 'All guardrails within limits', 'Café Flow', '2026-12-08', 'checkout', 'Checkout completion', .2, -.1, .5, 'pp', 0, 0, 0, 1, '90%'],
  ]);
  const defaultLevel = path.join('out', 'week-default.csv');
  checkOutput(run(...input.slice(0, -2), '--out', defaultLevel), '1 of 3 variants need review.', defaultLevel);
  assert.equal(read(defaultLevel), read(csv).replaceAll(',90%\r\n', ',95%\r\n'));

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
    ['partial guardrail export', ['E1,B,g1,guardrail,higher,,,,pp,-.1,.2'], 3, 5, 'g2'],
    ['primary-only export', [], 2, 2, 'g1'],
  ];
  for (const [name, guardrails, batchLine, registerLine, missing] of cases) {
    await t.test(name, child => {
      const { write, read, exists, run } = workspace(child);
      write('readout.csv', [readoutHeader, 'E1,B,checkout,primary,,,2026-12-07,.7,pp,.4,.9', ...guardrails]);
      write('register.csv', [planHeader, first, 'E1,C,g1,.30,pp', 'E9,B,g1,.30,pp', second]);
      const filtered = run('--guardrail-plan', 'register.csv', '--filter-plan', '--out', 'batch.csv');
      assert.equal(filtered.status, 0, filtered.stderr);

      const summary = run('--guardrail-plan', 'batch.csv', '--weekly-summary', '--out', 'week.csv');
      assert.equal(summary.status, 2, summary.stdout);
      assert.ok(summary.stderr.includes(`"batch.csv": line ${batchLine}, column 3 ("metric_key")`), summary.stderr);
      assert.ok(summary.stderr.includes(`no guardrail result matches planned key ["E1","B","${missing}"] in "readout.csv"`), summary.stderr);
      assert.match(summary.stderr, /add the missing guardrail result or correct the result keys/i);
      assert.doesNotMatch(summary.stderr, /--filter-plan/);
      assert.equal(summary.stdout, '');
      assert.equal(exists('week.csv'), false);

      const details = run('--guardrail-plan', 'register.csv', '--review-details', '--out', 'issues.csv');
      assert.equal(details.status, 2, details.stdout);
      assert.ok(details.stderr.includes(`"register.csv": line ${registerLine}, column 3 ("metric_key")`), details.stderr);
      assert.ok(details.stderr.includes(`no guardrail result matches planned key ["E1","B","${missing}"] in "readout.csv"`), details.stderr);
      assert.match(details.stderr, /add the missing guardrail result or correct the result keys/i);
      assert.doesNotMatch(details.stderr, /--filter-plan/);
      assert.equal(exists('issues.csv'), false);

      checkOutput(filtered, 'Kept 2 of 4 plan rows for this readout.', 'batch.csv');
      assert.deepEqual(read('batch.csv').trimEnd().split(/\r?\n/), [`\uFEFF${planHeader}`, first, second]);
    });
  }
});

test('filters and reviews plans exported with spreadsheet key headings', t => {
  const { write, read, run } = workspace(t);
  write('readout.csv', [
    `${readoutHeader},metric`,
    'PLY-031,00B,startup_time,primary,,Player Runtime,2026-12-11,-125,ms,-170,-80,Video startup time',
    'PLY-031,00B,rebuffer_ratio,guardrail,higher,Playback QoE,2026-12-11,0.22,pp,0.09,0.36,Rebuffering time share',
    'PLY-031,00B,fatal_error,guardrail,higher,Playback Reliability,2026-12-11,0.03,pp,-0.01,0.07,Fatal playback error rate',
  ]);
  const header = 'Experiment key,Variant key,Metric key,Limit,Unit,Release note';
  const current = [
    'PLY-031,00B,rebuffer_ratio,0.30,pp,"Web, stable channel"',
    'PLY-031,00B,fatal_error,0.12,pp,"Web, stable channel"',
  ];
  write('register.csv', [header, ...current, 'PLY-032,00C,rebuffer_ratio,0.30,pp,Next rollout window']);
  checkOutput(run('--guardrail-plan', 'register.csv', '--filter-plan', '--out', 'batch.csv'),
    'Kept 2 of 3 plan rows for this readout.', 'batch.csv');
  assert.equal(read('batch.csv'), `\uFEFF${[header, ...current].join('\r\n')}\r\n`);

  const plan = ['--guardrail-plan', 'batch.csv', '--review-details'];
  checkOutput(run(...plan, '--weekly-summary', '--format', 'markdown', '--out', 'week.md'),
    '1 of 1 variant needs review. 1 of 2 guardrails needs review.', 'week.md');
  assert.match(read('week.md'), /00B.*Video startup time.*-125.*1 crossing \/ 2/);
  checkOutput(run(...plan, '--out', 'issues.csv'), '1 of 2 guardrails needs review.', 'issues.csv');
  assert.match(read('issues.csv'), /PLY-031,00B,rebuffer_ratio,Rebuffering time share,Playback QoE,0.09,0.36,0.30,Higher,pp,Crosses limit,95%/);
  assert.doesNotMatch(read('issues.csv'), /fatal_error|PLY-032/);
});

test('reads a one-row localized spreadsheet plan with a blank result bound', t => {
  const { write, read, run } = workspace(t);
  const experiment = 'Cafe\u0301';
  write('readout.csv', [
    `${readoutHeader},metric`,
    `${experiment},00B,stall_rate,guardrail,higher,Playback QoE,2026-12-11,0.12,pp,0.09,,Buffer stalls`,
  ]);
  const register = [
    '\uFEFFsep=;',
    ' Experiment Key ;Variant key;Metric key;Limit;Unit;Release note',
    'Café;00B;stall_rate;0,30;pp;"Stable; web"',
  ];
  write('register.csv', register);
  checkOutput(run('--guardrail-plan', 'register.csv', '--filter-plan', '--out', 'batch.csv'),
    'Kept 1 of 1 plan rows for this readout.', 'batch.csv');
  assert.equal(read('batch.csv'), register.join('\r\n') + '\r\n');
  checkOutput(run('--guardrail-plan', 'batch.csv', '--review-details', '--out', 'issues.csv'),
    '1 of 1 guardrail needs review.', 'issues.csv');
  assert.match(read('issues.csv'), new RegExp(`${experiment},00B,stall_rate,Buffer stalls,Playback QoE,0\\.09,0\\.30,Higher,pp,No interval,95%`));
});

test('prefers exact plan key headers and rejects blank or duplicate selected headers', t => {
  const { write, read, exists, run } = workspace(t);
  write('readout.csv', [
    readoutHeader,
    'PLY-031,00B,rebuffer_ratio,guardrail,higher,Playback QoE,2026-12-11,0.22,pp,0.09,0.36',
  ]);
  const mixedHeader = 'Experiment key,Variant key,Metric key,experiment_key,variant_key,metric_key,limit,unit';
  write('mixed.csv', [mixedHeader, 'OTHER,00F,unmapped,PLY-031,00B,rebuffer_ratio,0.30,pp']);
  checkOutput(run('--guardrail-plan', 'mixed.csv', '--review-details', '--out', 'issues.csv'),
    '1 of 1 guardrail needs review.', 'issues.csv');
  assert.match(read('issues.csv'), /PLY-031,00B,rebuffer_ratio,Playback QoE,0.09,0.36,0.30,Higher,pp,Crosses limit/);

  const cases = [
    ['blank', mixedHeader, 'OTHER,00F,rebuffer_ratio,PLY-031,00B,,0.30,pp', /line 2, column 6 \("metric_key"\): fill in this cell/],
    ['duplicate-alias', 'Experiment key,Variant key,Metric key, METRIC KEY ,limit,unit',
      'PLY-031,00B,rebuffer_ratio,unmapped,0.30,pp', /line 1, column 4 \(" METRIC KEY "\): duplicate header/],
    ['duplicate-exact', `${mixedHeader}, METRIC_KEY `, 'OTHER,00F,rebuffer_ratio,PLY-031,00B,rebuffer_ratio,0.30,pp,unmapped',
      /line 1, column 9 \(" METRIC_KEY "\): duplicate header/],
    ['bad-limit', '\uFEFFsep=;\r\nExperiment key;Variant key;Metric key;Limit;Unit',
      'PLY-031;00B;rebuffer_ratio;0,3,0;pp', /line 3, column 4 \("Limit"\): use a finite number/i],
  ];
  for (const [name, header, row, message] of cases) {
    write(`${name}.csv`, [header, row]);
    const result = run('--guardrail-plan', `${name}.csv`, '--review-details', '--out', `${name}-issues.csv`);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, message);
    assert.equal(exists(`${name}-issues.csv`), false);
  }
});

test('matches the spreadsheet plan dialect when an extra heading contains the exact key name', t => {
  const { write, read, run } = workspace(t);
  write('readout.csv', [
    readoutHeader,
    'PLY-031,00B,rebuffer_ratio,guardrail,higher,Playback QoE,2026-12-11,0.22,pp,0.09,0.36',
  ]);
  const register = [
    'Experiment key,Variant key,Metric key,Limit,Unit,Note;experiment_key;Archive',
    'PLY-031,00B,rebuffer_ratio,0.30,pp,Approved',
  ];
  write('register.csv', register);
  checkOutput(run('--guardrail-plan', 'register.csv', '--filter-plan', '--out', 'batch.csv'),
    'Kept 1 of 1 plan rows for this readout.', 'batch.csv');
  assert.equal(read('batch.csv'), `\uFEFF${register.join('\r\n')}\r\n`);
  checkOutput(run('--guardrail-plan', 'batch.csv', '--review-details', '--out', 'issues.csv'),
    '1 of 1 guardrail needs review.', 'issues.csv');
  assert.match(read('issues.csv'), /0.09,0.36,0.30,Higher,pp,Crosses limit/);
});

test('rejects an absent planned variant in weekly summaries with or without review details', t => {
  const { write, exists, run } = workspace(t);
  write('readout.csv', [readoutHeader, 'E1,B,retry,guardrail,higher,Operations,,,pp,.1,.2']);
  write('plan.csv', [planHeader, 'E1,B,retry,.30,pp', 'E1,C,retry,.30,pp']);
  const options = ['--guardrail-plan', 'plan.csv', '--weekly-summary', '--format', 'markdown'];

  for (const [output, flags] of [['week.md', []], ['week-with-details.md', ['--review-details']]]) {
    const result = run(...options, ...flags, '--out', output);
    assert.equal(result.status, 2, result.stdout);
    assert.ok(result.stderr.includes('"plan.csv": line 3, column 3 ("metric_key")'), result.stderr);
    assert.ok(result.stderr.includes('no guardrail result matches planned key ["E1","C","retry"] in "readout.csv"'), result.stderr);
    assert.match(result.stderr, /add the missing guardrail result or correct the result keys/i);
    assert.match(result.stderr, /if this variant is intentionally absent from the readout, run --filter-plan separately .*pass the filtered CSV to --guardrail-plan/i);
    assert.equal(result.stdout, '');
    assert.equal(exists(output), false);
  }
});

test('hands off guardrail issues with source keys, owners, and interval limits', t => {
  const { write, read, run } = workspace(t);
  write('readout.csv', [
    '\uFEFF Experiment_ID , Variant_Key , Metric_key , METRIC_ROLE , Bad_direction , Owner_team , Readout_date , Delta_pp , Unit , Ci_low_pp , CI_HIGH_PP , Metric ',
    '0007,00B,completion,primary,,Seller Operations,2026-12-07,1.2,pp,.4,2.0,Completion rate',
    ',,,,,,,,,,,',
    '0007,00B,verify_p95,guardrail, Higher ,Vérification Desk,12/07/2026,1200,ms,1150,"1,280",Verification p95',
    '0007,00B,pass_rate,guardrail,lower,,,-.75,pp,-.9,-.6,Verification pass rate',
    '0007,00B,retry_rate,guardrail,higher,,,,pp,,.18,Document retries',
    '0007,00C,completion,primary,,Onboarding Support,12/08/2026,.6,pp,.2,1.0,Completion rate',
    '0007,00C,retry_rate,guardrail,higher,,,.17,pp,.1,.2,Document retries',
  ]);
  write('register.csv', [
    '\uFEFF Experiment_KEY , Variant_Key , Metric_key , Limit , UNIT ',
    '0007,00B,verify_p95,"1,250",ms',
    '0007,00B,pass_rate,.5,PP',
    '0007,00B,retry_rate,.2,pp',
    '0007,00C,retry_rate,.2,pp',
    '0008,00B,retry_rate,.2,pp',
  ]);
  const register = ['--guardrail-plan', 'register.csv'];
  const options = ['--review-details', '--ci-level', '90'];
  const csv = path.join('out', 'issues.csv');
  checkOutput(run(...register, ...options, '--out', csv), '3 of 4 guardrails need review.', csv);
  // 1150 <= 1250 < 1280 crosses. Even the best pass-rate change is below -.5.
  // One interval is incomplete. The other retry interval ends exactly at .2 and is within its limit.
  assert.equal(read(csv), [
    '\uFEFFExperiment key,Variant key,Metric key,Metric,Owner,Interval low,Interval high,Planned limit,Worse when,Unit,Limit check,Source CI level',
    '0007,00B,verify_p95,Verification p95,Vérification Desk,1150,1280,1250,Higher,ms,Crosses limit,90%',
    '0007,00B,pass_rate,Verification pass rate,Seller Operations,-.9,-.6,-.5,Lower,pp,Beyond limit,90%',
    '0007,00B,retry_rate,Document retries,Seller Operations,,.18,.2,Higher,pp,No interval,90%',
    '',
  ].join('\r\n'));

  const standalone = path.join('out', 'issues.md');
  checkOutput(run(...register, ...options, '--format', 'markdown', '--out', standalone), '3 of 4 guardrails need review.', standalone);
  const batch = 'batch.csv';
  checkOutput(run(...register, '--filter-plan', '--out', batch), 'Kept 4 of 5 plan rows for this readout.', batch);
  const weekly = path.join('out', 'week.md');
  const combined = run('--guardrail-plan', batch, ...options, '--weekly-summary', '--format', 'markdown', '--out', weekly);
  checkOutput(combined, '1 of 2 variants need review. 3 of 4 guardrails need review.', weekly);
  const issueTable = markdown => markdown.split('\n').filter(line => line.startsWith('|')).slice(-5);
  const details = read(standalone);
  const report = read(weekly);
  assert.equal((report.match(/Source intervals: 90% confidence\./g) ?? []).length, 1);
  assert.match(report, /\| Change and interval \| Guardrails \|/);
  assert.match(report, /\| 0007 \| 00C \| All guardrails within limits \| Onboarding Support \| 12\/08\/2026 \|/);
  assert.match(details, /Changes are variant minus control\. Source intervals: 90% confidence\./);
  assert.match(details, /Readout: readout\.csv\. Plan: register\.csv\. fdr-cliff [\d.]+\./);
  assert.deepEqual(issueTable(report), issueTable(details));
  assert.equal(issueTable(details)[0], '| Experiment key | Variant key | Guardrail | Owner | Interval | Planned limit | Limit check |');
  assert.match(details, /Verification p95 \(verify\\_p95\).*\+1150.*\+1280.*ms.*≤ \+1250.*Crosses limit/);
  assert.match(details, /Verification pass rate \(pass\\_rate\).*≥ -\.5.*Beyond limit/);
  assert.match(details, /Document retries \(retry\\_rate\).*—.*\+\.18.*No interval/);
});

test('keeps unavailable R intervals on the weekly guardrail follow-up list', t => {
  const { exists, write, read, run } = workspace(t);
  const example = name => readFileSync(path.join(__dirname, '..', 'examples', name), 'utf8').trimEnd().split('\n');
  const readout = example('picking-readout.csv');
  const limits = example('picking-limits.csv');
  write('readout.csv', readout);
  write('limits.csv', limits);
  const options = ['--guardrail-plan', 'limits.csv', '--review-details'];
  checkOutput(run(...options, '--weekly-summary', '--format', 'markdown', '--out', 'week.md'),
    '1 of 1 variant needs review. 2 of 3 guardrails need review.', 'week.md');
  assert.match(read('week.md'), /Wrong-item pick rate .*\| Quality Audit \| — \| ≤ \+0\.2 \| No interval \|/);

  checkOutput(run(...options, '--out', 'issues.csv'), '2 of 3 guardrails need review.', 'issues.csv');
  assert.deepEqual(read('issues.csv').trimEnd().split('\r\n').slice(1), [
    '000421,Zone routing,short_pick,Short-pick rate,Inventory Control,0.03,0.63,0.3,Higher,pp,Crosses limit,95%',
    '000421,Zone routing,mispick,Wrong-item pick rate,Quality Audit,,,0.2,Higher,pp,No interval,95%',
  ]);

  write('limits.csv', limits.map(row => row.replace(',"mispick",0.2,', ',"mispick",NA,')));
  const invalid = run(...options, '--out', 'invalid.csv');
  assert.equal(invalid.status, 2, invalid.stdout);
  assert.match(invalid.stderr, /line 3, column 4 \("limit"\): Use a finite number/);
  assert.equal(exists('invalid.csv'), false);
});

test('omits empty issue columns and keeps headers when there are no issues', t => {
  const { write, read, run } = workspace(t);
  const args = ['--guardrail-plan', 'plan.csv', '--review-details'];
  write('plan.csv', [planHeader, '009,B,delay,30,ms', '009,B,retry,.2,pp']);
  write('readout.csv', [readoutHeader,
    '009,B,delay,guardrail,higher,,,,ms,,',
    '009,B,retry,guardrail,higher,,,,pp,.1,.2',
  ]);
  checkOutput(run(...args, '--out', 'missing.csv'), '1 of 2 guardrails needs review.', 'missing.csv');
  assert.equal(read('missing.csv'), [
    '\uFEFFExperiment key,Variant key,Metric key,Planned limit,Worse when,Unit,Limit check,Source CI level',
    '009,B,delay,30,Higher,ms,No interval,95%',
    '',
  ].join('\r\n'));
  checkOutput(run(...args, '--format', 'markdown', '--out', 'missing.md'), '1 of 2 guardrails needs review.', 'missing.md');
  assert.match(read('missing.md'), /Guardrail unit: ms\.\n\n\| Experiment key/);
  assert.match(read('missing.md'), /\| 009 \| B \| delay \| — \| ≤ \+30 \| No interval \|/);

  write('readout.csv', [readoutHeader,
    '009,B,delay,guardrail,higher,,,,ms,15,30',
    '009,B,retry,guardrail,higher,,,,pp,.1,.2',
  ]);
  checkOutput(run(...args, '--out', 'clear.csv'), '0 of 2 guardrails need review.', 'clear.csv');
  assert.equal(read('clear.csv').trimEnd().split(/\r?\n/).length, 1);
  assert.match(read('clear.csv'), /^\uFEFFExperiment key,Variant key,Metric key,.*Source CI level\r\n$/);
  checkOutput(run(...args, '--format', 'markdown', '--out', 'clear.md'), '0 of 2 guardrails need review.', 'clear.md');
  assert.doesNotMatch(read('clear.md'), /^\|/m);
});

test('rejects incompatible combinations with issue details before writing', t => {
  const { exists, run } = workspace(t);
  for (const [conflict, fix] of [
    ['--weekly-summary', /--format markdown/],
    ['--filter-plan', /--filter-plan/],
  ]) {
    const result = run('--guardrail-plan', 'plan.csv', '--review-details', conflict, '--out', 'issues.csv');
    assert.equal(result.status, 2, result.stdout);
    assert.match(result.stderr, /--review-details/);
    assert.match(result.stderr, fix);
    assert.equal(exists('issues.csv'), false);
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

test('filters and reviews semicolon exports with decimal-comma intervals and limits', t => {
  const { write, read, exists, run } = workspace(t);
  const primary = 'LINE-1;B;cycle_time;primary;;Process Engineering;2026-12-07;-1,25;ms;-2,50;-0,50';
  const crossing = 'LINE-1;B;reject_rate;guardrail;higher;;;;pp;-0,12;0,301';
  const boundary = 'LINE-1;B;seal_strength;guardrail;lower;;;;N;-0,30;0,12';
  const header = readoutHeader.replaceAll(',', ';');
  write('readout.csv', ['\uFEFFsep=;', header, primary, crossing, boundary]);
  const registerHeader = planHeader.replaceAll(',', ';') + ';Notes';
  const relevant = [
    'LINE-1;B;reject_rate;0,30;pp;"Check first shift; also retain lot records"',
    'LINE-1;B;seal_strength;0,30;N;',
  ];
  write('register.csv', [registerHeader, ...relevant, 'LINE-1;C;reject_rate;0,30;pp;Next week']);

  checkOutput(run('--guardrail-plan', 'register.csv', '--filter-plan', '--out', 'batch.csv'),
    'Kept 2 of 3 plan rows for this readout.', 'batch.csv');
  assert.deepEqual(read('batch.csv').replace(/^\uFEFF(?:sep=;\r?\n)?/, '').trimEnd().split(/\r?\n/),
    [registerHeader, ...relevant]);

  const args = ['--guardrail-plan', 'batch.csv', '--weekly-summary', '--review-details', '--format', 'markdown'];
  checkOutput(run(...args, '--out', 'week.md'), '1 of 1 variant needs review. 1 of 2 guardrails needs review.', 'week.md');
  const report = read('week.md');
  assert.match(report, /cycle\\_time \| -1\.25 \\\[-2\.50, -0\.50\\\] \| 1 crossing \/ 2 \|/);
  assert.match(report, /reject\\_rate.*\\\[-0\.12, \+0\.301\\\].*≤ \+0\.30.*Crosses limit/);
  assert.doesNotMatch(report, /seal\\_strength/);

  write('readout.csv', ['\uFEFFsep=;', header, primary, crossing.replace('0,301', '0,3,01'), boundary]);
  const invalid = run(...args, '--out', 'invalid.md');
  assert.equal(invalid.status, 2, invalid.stdout);
  assert.match(invalid.stderr, /"readout\.csv": line 4, column 11 \("ci_high_pp"\)/);
  assert.equal(exists('invalid.md'), false);
});

test('includes mapped inspection lots from guardrail rows in issue reports', t => {
  const { write, read, run } = workspace(t);
  write('readout.csv', [
    `${readoutHeader},metric,Inspection lot`,
    'LINE-1,B,cycle_time,primary,,Process Engineering,2026-12-07,-1.25,ms,-2.50,-.50,Cycle time,00031',
    'LINE-1,B,reject_rate,guardrail,higher,,,,pp,-.12,.301,Reject rate,00042',
  ]);
  write('plan.csv', [planHeader, 'LINE-1,B,reject_rate,.30,pp']);
  write('columns.json', [JSON.stringify({ keys: ['variant_key', 'metric_key', 'owner_team', ' inspection LOT ', 'Inspection lot'] })]);
  const args = ['--guardrail-plan', 'plan.csv', '--report-columns', 'columns.json', '--review-details'];

  checkOutput(run(...args, '--out', 'issues.csv'), '1 of 1 guardrail needs review.', 'issues.csv');
  assert.match(read('issues.csv'), /^\uFEFFExperiment key,Variant key,Metric key,Metric,Owner,Inspection lot,Interval low,/);
  assert.match(read('issues.csv'), /LINE-1,B,reject_rate,Reject rate,Process Engineering,00042,-\.12,\.301,\.30,Higher,pp,Crosses limit,95%/);

  checkOutput(run(...args, '--weekly-summary', '--format', 'markdown', '--out', 'week.md'),
    '1 of 1 variant needs review. 1 of 1 guardrail needs review.', 'week.md');
  const report = read('week.md');
  assert.match(report, /\| Guardrail \| Owner \| Inspection lot \| Interval \|/);
  assert.match(report, /\| Reject rate \(reject\\_rate\) \| Process Engineering \| 00042 \|/);
  assert.doesNotMatch(report, /00031/);
});

test('reports source cells for weekly input problems and leaves the destination unwritten', async t => {
  const primary = '009,B,checkout,primary,,Flow,2026-12-07,.8,pp,.5,1.1';
  const guard = '009,B,payment,guardrail,higher,Flow,2026-12-07,.4,pp,.1,.8';
  const plan = '009,B,payment,.30,pp';
  const cases = [
    ['duplicate primary', [primary, primary, guard], [plan], 'readout.csv', 3, /mark one metric as primary/i, '--weekly-summary'],
    ['unused register row', [primary, guard], [plan, '009,C,payment,.30,pp'], 'plan.csv', 3, /--filter-plan/, '--weekly-summary'],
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
