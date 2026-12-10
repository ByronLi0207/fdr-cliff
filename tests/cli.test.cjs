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

test('a global null gives a discovery with probability q', () => {
  const { stdout } = run('--tests', '20', '--effects', '0', '--q', '0.1');
  assert.match(stdout, /At least one discovery\s+10\.00%/);
});

test('invalid input exits with status 2', () => {
  const { status, stderr } = run('--tests', '1000', '--effects', '2');
  assert.equal(status, 2);
  assert.match(stderr, /Usage:/);
});
