const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const test = require('node:test');

const cli = path.join(__dirname, '..', 'bin', 'fdr-cliff.js');
const run = (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });

function applyFixture(t, name, csv) {
  const directory = mkdtempSync(path.join(tmpdir(), 'fdr-cliff-cli-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const input = path.join(directory, name);
  writeFileSync(input, csv);
  return { input, output: path.join(directory, 'adjusted.csv'), reportPath: path.join(directory, 'readout.md') };
}

test('prints the summary for three unequal effects', () => {
  const { status, stdout } = run('--tests', '24', '--effects', '1,2,3');
  assert.equal(status, 0);
  assert.match(stdout, /^At least one discovery in 67\.83% of screens\./);
  assert.match(stdout, /Across all screens\n[\s\S]*At least one discovery, all of them false\s+1\.06%/);
  assert.match(stdout, /Average false share \(FDR, empty lists count as zero\)\s+4\.38%/);
  assert.match(stdout, /Among screens with discoveries\n\s+All discoveries false\s+1\.56%\n\s+Average false share\s+6\.45%/);
});

test('--table lists probabilities that sum to one', () => {
  const { stdout } = run('--tests', '24', '--effects', '2,2,2', '--table');
  const rows = stdout.split('Discoveries  Probability\n')[1].trim().split('\n');
  const total = rows.reduce((sum, row) => sum + Number(row.trim().split(/\s+/)[1]), 0);
  assert.ok(Math.abs(total - 1) < 1e-4);
});

test('an all-null screen counts every discovery as false', () => {
  const { status, stdout } = run('--tests', '1', '--effects', '0', '--table');
  assert.equal(status, 0);
  assert.match(stdout, /0 with a true effect\./);
  assert.match(stdout, /^At least one discovery in 5\.00% of screens\./);
  assert.match(stdout, /At least one true discovery\s+0\.00%/);
  assert.match(stdout, /At least one discovery, all of them false\s+5\.00%/);
  assert.match(stdout, /Average false share \(FDR, empty lists count as zero\)\s+5\.00%/);
  assert.match(stdout, /Among screens with discoveries\n\s+All discoveries false\s+100\.00%\n\s+Average false share\s+100\.00%/);
  assert.match(stdout, /Discoveries  Probability\n\s+0\s+0\.950000\n\s+1\s+0\.050000/);
});

test('negative effects explain how to read point-null counts', () => {
  const { status, stdout } = run('--tests', '1', '--effects=-0.1');
  assert.equal(status, 0);
  assert.match(stdout, /^At least one discovery in 4\.05% of screens\./);
  const intro = stdout.split('\nAcross all screens')[0].replace(/\s+/g, ' ');
  assert.match(intro, /point null at zero/);
  assert.match(intro, /effect <= 0.*rejections at negative effects are false/);
  assert.match(intro, /use only the total discovery results/);
  assert.match(stdout, /At least one true discovery\s+4\.05%/);
  assert.match(stdout, /All discoveries false\s+0\.00%/);
  assert.match(run('--help').stdout, /upper-tail z-tests[\s\S]*point null at zero[\s\S]*effect <= 0/);
});

test('tiny discovery probabilities use scientific notation', () => {
  for (const [effect, percent] of [['-6', '1.05e-12%'], ['-45', '2.99e-473%']]) {
    const { status, stdout } = run('--tests', '1', `--effects=${effect}`);
    assert.equal(status, 0);
    assert.ok(stdout.startsWith(`At least one discovery in ${percent} of screens.`), stdout);
    assert.equal(stdout.match(/At least one true discovery\s+(\S+)/)?.[1], percent, stdout);
    assert.match(stdout, /At least one discovery, all of them false\s+0\.00%/);
  }
});

test('zero effects in a mixed screen are counted among the nulls', () => {
  const { status, stdout } = run('--tests', '4', '--effects', '0,2,-0,1');
  assert.equal(status, 0);
  assert.match(stdout, /2 with a true effect \(z = 2, 1\)/);
  assert.match(stdout, /Average false share \(FDR, empty lists count as zero\)\s+2\.50%/);
});

test('a missing effect reports its position and how to fill it', () => {
  const { status, stdout, stderr } = run('--tests', '3', '--effects', '1,,2');
  assert.equal(status, 2);
  assert.equal(stdout, '');
  assert.match(stderr, /--effects entry 2.*Supply an effect size/);
});

test('the effect list cannot describe more tests than the design contains', () => {
  const { status, stderr } = run('--tests', '1', '--effects', '0,0');
  assert.equal(status, 2);
  assert.match(stderr, /--effects.*--tests/);
});

test('many distinct effects can exceed the calculation limit below 256 tests', () => {
  const effects = Array.from({ length: 20 }, (_, index) => (index + 1) / 10).join(',');
  const { status, stdout, stderr } = run('--tests', '100', '--effects', effects);
  assert.equal(status, 2);
  assert.equal(stdout, '');
  assert.match(stderr, /Too many combinations of counts below a BH cutoff for an exact calculation/);
  assert.match(stderr, /Try fewer tests or fewer groups with distinct p-value distributions/);
});

test('an invalid test count identifies the option and allowed range', () => {
  for (const count of ['0', '1000']) {
    const { status, stderr } = run('--tests', count, '--effects', '2');
    assert.equal(status, 2);
    assert.match(stderr, /--tests must be an integer from 1 to 256/);
    assert.match(stderr, /Usage:/);
  }
});

test('an invalid target identifies the option and allowed range', () => {
  const { status, stderr } = run('--tests', '24', '--effects', '2', '--q', '0');
  assert.equal(status, 2);
  assert.match(stderr, /--q must be greater than 0 and at most 1/);
});

test('conflicting scalar options fail before producing results', (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'fdr-cliff-options-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const input = path.join(directory, 'opts.csv');
  const output = path.join(directory, 'adjusted.csv');
  writeFileSync(input, 'family,segment,p_value,p_secondary\nA,X,0.01,0.2\nB,X,0.2,0.01\n');

  for (const [option, args] of [
    ['--p-column', ['--apply', input, '--out', output, '--p-column', 'p_value', '--p-column=p_secondary']],
    ['--group-column', ['--apply', input, '--out', output, '--group-column', 'family', '--group-column=segment']],
    ['--effects', ['--tests', '2', '--effects', '2', '--effects', '3']],
  ]) {
    const { status, stdout, stderr } = run(...args);
    assert.equal(status, 2, option);
    assert.equal(stdout, '');
    assert.ok(stderr.includes(`${option} has conflicting values`), stderr);
    assert.equal(existsSync(output), false);
  }

  const args = ['--tests', '2', '--effects', '2'];
  const single = run(...args, '--table');
  const repeated = run(...args, '--effects=2', '--table', '--table');
  assert.equal(single.status, 0);
  assert.equal(repeated.status, 0);
  assert.equal(repeated.stdout, single.stdout);
});

test('rejects design targets above one before rounding', () => {
  const args = ['--tests', '24', '--effects', '1,2,3', '--table'];
  for (const target of ['1.0000000000000001', '10000000000000001e-16']) {
    const { status, stdout, stderr } = run(...args, '--q', target);
    assert.equal(status, 2, target);
    assert.equal(stdout, '');
    assert.match(stderr, /--q must be greater than 0 and at most 1/);
  }

  for (const target of ['100e-2', '0x1', '0b01', '0o1']) {
    const { status, stdout } = run(...args, `--q=${target}`);
    assert.equal(status, 0, target);
    assert.match(stdout, /BH target q = 1\./);
    assert.match(stdout, /\n\s+24\s+1\.000000\n$/);
  }
});

test('uses the full source precision of decimal-comma bounds in grouped apply', (t) => {
  const { input, output } = applyFixture(t, 'warehouse.csv', '\uFEFFExperiment;Metric; P.VALUE ;Samples\r\n'
    + 'Payments;Authorization;≤2,5000000000000001e-2;12.500\r\n'
    + 'Search;Suggestions;<0,00625;9.500\r\n'
    + 'Payments;Order retries;0,21;12.100\r\n'
    + 'Search;Search conversion;0,021;9.200\r\n'
    + 'Search;Empty queries;;8.820\r\n');
  const { status, stdout, stderr } = run('--apply', input, '--group-column', 'experiment',
    '--keep-missing', '--details', '--out', output);
  assert.equal(status, 0, stderr);
  assert.match(stdout, /rejected 2 of 5 tests across 2 families \(1 without a p-value\)/);
  assert.match(stdout, /^Payments,Authorization,"≤2,5000000000000001e-2",12\.500,0\.05,false,true$/m);
  assert.match(stdout, /^Search,Suggestions,"<0,00625",9\.500,0\.01875,true,true$/m);
});

test('ranks p-values that round to the same number using the source decimals', (t) => {
  const { input, output } = applyFixture(t, 'experiment.csv',
    'Metric;P-Value\nLarger;<=0,050000000000000001\nSmaller;0,05\n');
  const { status, stdout, stderr } = run('--apply', input, '--details', '--out', output);
  assert.equal(status, 0, stderr);
  assert.match(stdout, /rejected 0 of 2 tests/);
  assert.match(stdout, /^Larger,"<=0,050000000000000001",0\.05,false,true$/m);
  assert.match(stdout, /^Smaller,"0,05",0\.05,false,false$/m);
});

test('retains a subnormal CSV target and bound in BH decisions and report labels', (t) => {
  const { input, output, reportPath } = applyFixture(t, 'rare-event.csv',
    'Family;Metric;P-Value\nSupply;Return errors;≤6,0e-324\n');
  const args = ['--apply', input, '--group-column', 'Family', '--q', '4e-324'];
  const result = run(...args, '--details', '--out', output);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /q = 4e-324 rejected 0 of 1 test/);
  assert.match(result.stdout, /^Supply,Return errors,"≤6,0e-324",5e-324,false,true$/m);

  const report = run(...args, '--readout', '--out', reportPath);
  assert.equal(report.status, 0, report.stderr);
  assert.match(report.stdout, /^0 discoveries in 1 experiment\./);
  assert.match(readFileSync(reportPath, 'utf8'), /BH target q = 4e-324 within each experiment/);
});

test('points to an underflowing censored cell and explains how to fix it', (t) => {
  const { input, output } = applyFixture(t, 'rare-event.csv', 'Metric;P-Value\nReturn errors;<1,0e-400\n');
  const { status, stderr } = run('--apply', input, '--out', output);
  assert.equal(status, 2, stderr);
  assert.match(stderr, /line 2, column 2 \("P-Value"\).*too small.*supply a representable p-value/i);
  assert.equal(existsSync(output), false);
});
