const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const test = require('node:test');

const cli = path.join(__dirname, '..', 'bin', 'fdr-cliff.js');
const sourceHeader = 'experiment_id,variant_key,metric_key,metric,metric_role,bad_direction,delta_pp,unit,ci_low_pp,ci_high_pp,p_value';
const planHeader = 'experiment_key,variant_key,metric_key,limit,unit';
const csvHeader = 'Experiment key,Variant key,Metric key,Interval low,Interval high,Planned limit,Worse direction,Unit,Limit check';
const sourceRow = '007,00B,payment_failure,Payment failures,guardrail,higher,.190,pp,-.026,.406,.10';
const planRow = '007,00B,payment_failure,.30,pp';

function workspace(t) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'fdr-cliff-guardrail-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(path.join(cwd, 'out'));
  return {
    write: (name, data) => writeFileSync(path.join(cwd, name), data),
    read: name => readFileSync(path.join(cwd, name), 'utf8'),
    exists: name => existsSync(path.join(cwd, name)),
    run: (...args) => spawnSync(process.execPath, [cli, ...args], {
      cwd, encoding: 'utf8', env: { ...process.env, LANG: 'C', LC_ALL: 'C' },
    }),
  };
}

function checkDestination(result, expected) {
  assert.equal(result.status, 0, result.stderr);
  const lines = result.stdout.trimEnd().split(/\r?\n/);
  assert.match(lines[0], /^\d+ of \d+ guardrails? needs? review\b/);
  const destination = lines.at(-1).match(/^Open ("(?:[^"\\]|\\.)*") /);
  assert.ok(destination, lines.at(-1));
  assert.equal(path.normalize(JSON.parse(destination[1])), path.normalize(expected));
}

test('guardrail plan preserves keys and classifies both directions at the planned boundary', t => {
  const { write, read, run } = workspace(t);
  write('input.csv', '\uFEFF\r\n Batch , Arm , Measure key , Metric , Metric_Role , Bad_Direction , Delta_PP , Unit , CI_Low_PP , CI_High_PP , P_Value , Readout date \r\n'
    + `${sourceRow},2026-11-30\r\n`
    + '007,00C,payment_failure,Payment failures,guardrail,higher,.64,pp,.44,.84,.001,2026-11-30\r\n'
    + '\r\n\t\r\n'
    + 'É008,00B,success_rate,Payment success,GUARDRAIL, LOWER ,-.35,pp,-.40,-.30,.29,11/30/2026\r\n'
    + 'É008,00C,success_rate,Payment success,guardrail,lower,-.46,PP,-.51,-.41,.002,11/30/2026\r\n'
    + '007,00B,latency,Payment latency,guardrail,higher,750,ms,250,"1,250",.3,2026-11-30\r\n'
    + '007,00C,latency,Payment latency,guardrail,higher,"1,325",ms,"1,250","1,400",.22,2026-11-30\r\n'
    + 'É008,00B,retries,Retry success,guardrail,lower,-.1,pp,-.30,.1,.31,11/30/2026\r\n'
    + 'É008,00C,retries,Retry success,guardrail,lower,,pp,,,,11/30/2026\r\n'
    + '007,00B,checkout,Checkout rate,primary,,.6,pp,.5,.7,.0001,2026-11-30\r\n');
  write('plan.csv', '\uFEFF\r\n Experiment_KEY , Variant_Key , Metric_key , Limit , UNIT \r\n'
    + 'É008,00C,retries,.30,pp\r\n'
    + `${planRow}\r\n`
    + '007,00C,payment_failure,.30,pp\r\n'
    + '\r\nÉ008,00B,success_rate,.30,pp\r\n'
    + 'É008,00C,success_rate,.30,pp\r\n'
    + '007,00B,latency,"1,250",ms\r\n'
    + '007,00C,latency,"1,250",ms\r\n'
    + 'É008,00B,retries,.30,pp\r\n');
  write('columns.json', JSON.stringify({ variantKey: 'ARM', metricKey: 'measure key', keys: ['Readout date'] }));
  const options = ['--guardrail-plan', 'plan.csv', '--group-column', ' BaTcH ', '--report-columns', 'columns.json'];
  const csvPath = path.join('out', 'guards.csv');
  const direct = run('--apply', 'input.csv', '--keep-missing', ...options, '--out', csvPath);
  checkDestination(direct, csvPath);
  assert.match(direct.stdout, /^6 of 8 guardrails need review \(3 crossing, 2 beyond, 1 without a complete interval\)\./);
  const [heading, ...rows] = read(csvPath).trimEnd().split(/\r?\n/);
  assert.equal(heading, `\uFEFF${csvHeader}`);
  // Hand checks use the safe ranges (-Infinity, .30], [-.30, Infinity) and (-Infinity, 1250].
  // The two intervals ending on their safe boundary sit inside it. The intervals starting
  // on that boundary and extending into the worse region cross it, for either direction.
  assert.deepEqual(rows.map(row => {
    const [experiment, arm, metric, low, high, limit, direction, unit, result] = row.split(',');
    const number = value => value === '' ? null : Number(value);
    return [experiment, arm, metric, number(low), number(high), number(limit), direction, unit, result];
  }), [
    ['007', '00B', 'payment_failure', -.026, .406, .30, 'Higher', 'pp', 'Crosses limit'],
    ['007', '00C', 'payment_failure', .44, .84, .30, 'Higher', 'pp', 'Beyond limit'],
    ['É008', '00B', 'success_rate', -.40, -.30, -.30, 'Lower', 'pp', 'Crosses limit'],
    ['É008', '00C', 'success_rate', -.51, -.41, -.30, 'Lower', 'pp', 'Beyond limit'],
    ['007', '00B', 'latency', 250, 1250, 1250, 'Higher', 'ms', 'Within limit'],
    ['007', '00C', 'latency', 1250, 1400, 1250, 'Higher', 'ms', 'Crosses limit'],
    ['É008', '00B', 'retries', -.30, .1, -.30, 'Lower', 'pp', 'Within limit'],
    ['É008', '00C', 'retries', null, null, -.30, 'Lower', 'pp', 'No interval'],
  ]);

  const markdownPath = path.join('out', 'guards.md');
  const rendered = run('--apply', 'input.csv', '--format', 'markdown', '--keep-missing', ...options, '--out', markdownPath);
  checkDestination(rendered, markdownPath);
  const markdown = read(markdownPath);
  const firstExperiment = markdown.indexOf('## Experiment 007');
  const reviewHeading = markdown.indexOf('## Guardrails to review');
  assert.ok(reviewHeading >= 0 && firstExperiment > reviewHeading);
  const review = markdown.slice(reviewHeading, firstExperiment);
  assert.equal((review.match(/Crosses limit/g) || []).length, 3);
  assert.equal((review.match(/Beyond limit/g) || []).length, 2);
  assert.equal((review.match(/No interval/g) || []).length, 1);
  assert.doesNotMatch(review, /Within limit|Checkout rate/);
  assert.match(review, /≤\s*\+?0?\.30?\b/);
  assert.match(review, /≥\s*-0?\.30?\b/);
  const experiments = markdown.slice(firstExperiment);
  assert.match(experiments, /Planned limit.*Limit check/);
  assert.match(experiments, /Readout date 2026-11-30\./);
  assert.match(experiments, /Readout date 11\/30\/2026\./);
  // In 007, BH gives min(5 * .10 / 3, 5 * .22 / 4, .30) = 1 / 6.
  assert.match(experiments, /\| Payment failures \|.*\| 0\.167 \|.*No discovery.*Crosses limit/);
  assert.match(experiments, /\| Checkout rate \|.*Discovery/);
  assert.match(experiments, /\| Retry success \|.*No p-value.*No interval/);

  const adjusted = run('--apply', 'input.csv', '--group-column', 'batch', '--keep-missing', '--out', 'adjusted.csv');
  assert.equal(adjusted.status, 0, adjusted.stderr);
  const imported = run('--report', 'adjusted.csv', '--q', '.05', '--format', 'csv', ...options, '--out', 'imported.csv');
  checkDestination(imported, 'imported.csv');
  assert.equal(read('imported.csv'), read(csvPath));
  const importedMarkdown = run('--report', 'adjusted.csv', '--q', '.05', ...options, '--out', 'imported.md');
  checkDestination(importedMarkdown, 'imported.md');
  assert.equal(read('imported.md').replaceAll('adjusted.csv', 'input.csv'), markdown);
});

test('guardrail CSV omits interval columns when every bound is missing', t => {
  const { write, read, run } = workspace(t);
  write('input.csv', `${sourceHeader}\n007,00B,payment_failure,Payment failures,guardrail,higher,,pp,,,\n`);
  write('plan.csv', `${planHeader}\n${planRow}\n`);
  const result = run('--apply', 'input.csv', '--keep-missing', '--guardrail-plan', 'plan.csv', '--out', 'result.csv');
  checkDestination(result, 'result.csv');
  const [heading, row] = read('result.csv').trimEnd().split(/\r?\n/);
  assert.equal(heading, '\uFEFFExperiment key,Variant key,Metric key,Planned limit,Worse direction,Unit,Limit check');
  assert.match(row, /^007,00B,payment_failure,\+?0?\.3(?:0)?,Higher,pp,No interval$/);
});

test('guardrail joins trim and normalize keys while retaining the readout spelling', t => {
  const { write, read, run } = workspace(t);
  const key = 'Cafe\u0301';
  write('input.csv', `${sourceHeader}\n${key},00B,payment_failure,Payment failures,guardrail,lower,-.15,pp,-.20,,.10\n`);
  write('plan.csv', `${planHeader}\n Café , 00B , payment_failure ,0,pp\n`);
  const result = run('--apply', 'input.csv', '--guardrail-plan', 'plan.csv', '--out', 'result.csv');
  checkDestination(result, 'result.csv');
  const [heading, row] = read('result.csv').trimEnd().split(/\r?\n/);
  assert.equal(heading, '\uFEFFExperiment key,Variant key,Metric key,Interval low,Planned limit,Worse direction,Unit,Limit check');
  const [experiment, variant, metric, low, threshold, direction, unit, status] = row.split(',');
  assert.deepEqual([experiment, variant, metric, Number(low), direction, unit, status],
    [key, '00B', 'payment_failure', -.20, 'Lower', 'pp', 'No interval']);
  assert.ok(threshold && Number(threshold) === 0);
});

test('guardrail report states when everything is within its limit', t => {
  const { write, read, run } = workspace(t);
  write('input.csv', `${sourceHeader}\n${sourceRow.replace('.406', '.22')}\n`);
  write('plan.csv', `${planHeader}\n${planRow}\n`);
  const result = run('--apply', 'input.csv', '--guardrail-plan', 'plan.csv', '--format', 'markdown',
    '--ci-level', '90', '--out', 'result.md');
  checkDestination(result, 'result.md');
  assert.match(result.stdout, /^0 of 1 guardrail need review/);
  const markdown = read('result.md');
  assert.match(markdown, /## Guardrails to review\n\nAll guardrail intervals are within their limits\./);
  assert.match(markdown, /Change \(90% CI\)/);
  assert.match(markdown, /\| Payment failures \|.*Within limit/);

  const csv = run('--apply', 'input.csv', '--guardrail-plan', 'plan.csv', '--ci-level', '90', '--out', 'result.csv');
  assert.equal(csv.status, 2, csv.stderr);
  assert.match(csv.stderr, /--ci-level.*Markdown/);
});

test('guardrail plan reports the file and cell for inconsistent or invalid inputs', async t => {
  const source = `${sourceHeader}\n\n${sourceRow}\n`;
  const plan = `${planHeader}\n\n${planRow}\n`;
  const cases = [
    ['duplicate plan key', source, plan + `${planRow}\n`, 'plan.csv', 4, /duplicate/i],
    ['duplicate source key', source + `${sourceRow}\n`, plan, 'input.csv', 4, /duplicate/i],
    ['missing plan key', source, plan.replace('payment_failure', 'something_else'), 'input.csv', 3, /plan.*(add|match|include)|(?:add|match|include).*plan/i],
    ['unused plan key', source, plan + '008,00B,payment_failure,.30,pp\n', 'plan.csv', 4, /(?:matches|no guardrail result).*keys/i],
    ['unit mismatch', source, plan.replace(',pp', ',ms'), 'input.csv', 3, /unit.*(?:differs|same unit)/i],
    ['malformed limit', source, plan.replace('.30', '"1,25"'), 'plan.csv', 3, /decimal point/i],
    ['negative limit', source, plan.replace('.30', '-.30'), 'plan.csv', 3, /nonnegative|non-negative|zero or greater/i],
    ['reversed interval for a non-discovery', source.replace('-.026,.406', '.406,-.026'), plan, 'input.csv', 3, /upper.*lower/i],
    ['unrecognized direction for a non-discovery', source.replace('higher', 'up'), plan, 'input.csv', 3, /higher.*lower/i],
  ];
  for (const [name, sourceCsv, planCsv, file, line, fix] of cases) {
    await t.test(name, child => {
      const { write, exists, run } = workspace(child);
      write('input.csv', sourceCsv);
      write('plan.csv', planCsv);
      const result = run('--apply', 'input.csv', '--format', 'markdown', '--guardrail-plan', 'plan.csv', '--out', 'result.md');
      assert.equal(result.status, 2, result.stderr);
      assert.ok(result.stderr.includes(`${JSON.stringify(file)}: line ${line}, column `), result.stderr);
      assert.match(result.stderr, fix);
      assert.equal(result.stdout, '');
      assert.equal(exists('result.md'), false);
    });
  }
});
