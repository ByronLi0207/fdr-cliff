const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const test = require('node:test');

const cli = path.join(__dirname, '..', 'bin', 'fdr-cliff.js');
const run = (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });

test('prints the summary for three unequal effects', () => {
  const { status, stdout } = run('--tests', '24', '--effects', '1,2,3');
  assert.equal(status, 0);
  assert.match(stdout, /At least one discovery\s+67\.83%/);
  assert.match(stdout, /FDR .*\s4\.38%/);
  assert.match(stdout, /Average false share when there are discoveries\s+6\.45%/);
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
  assert.match(stdout, /0 with a true effect\n/);
  assert.match(stdout, /At least one discovery\s+5\.00%/);
  assert.match(stdout, /At least one true discovery\s+0\.00%/);
  assert.match(stdout, /Discoveries made, all of them false\s+5\.00%/);
  assert.match(stdout, /FDR .*\s5\.00%/);
  assert.match(stdout, /Average false share when there are discoveries\s+100\.00%/);
  assert.match(stdout, /Discoveries  Probability\n\s+0\s+0\.950000\n\s+1\s+0\.050000/);
});

test('zero effects in a mixed screen are counted among the nulls', () => {
  const { status, stdout } = run('--tests', '4', '--effects', '0,2,-0,1');
  assert.equal(status, 0);
  assert.match(stdout, /2 with a true effect \(z = 2, 1\)/);
  assert.match(stdout, /FDR .*\s2\.50%/);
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

test('an over-budget design suggests how to stay within the state limit', () => {
  const effects = Array.from({ length: 18 }, (_, index) => index + 1).join(',');
  const { status, stderr } = run('--tests', '19', '--effects', effects);
  assert.equal(status, 2);
  assert.match(stderr, /262144-state limit/);
  assert.match(stderr, /fewer tests or combine cohorts that share a p-value distribution/);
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
