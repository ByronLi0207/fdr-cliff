const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { recordRun } = require('../bin/record-run.js');

const root = path.join(__dirname, '..');
const git = (...args) => spawnSync('git', ['--no-optional-locks', '-C', root, ...args], { encoding: 'utf8' });
const head = git('rev-parse', 'HEAD');

function workspace(t) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'fdr-cliff-replay-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(path.join(cwd, 'bin'));
  return cwd;
}

test('replay saves the source checkout commit and protects the original arguments', {
  skip: head.status !== 0 && 'Git source checkout required',
}, t => {
  const args = ['--apply', "input with 'quotes'.csv", '--guardrail-plan', 'plans/$weekly.csv',
    '--report-columns', 'column\n```\nmap.json', '--q=0.025', '--p-column', 'p two sided',
    '--ci-level', '90', '--out', 'weekly.md', '--replay'];
  const lines = recordRun(args);
  assert.ok(lines.includes(`Source commit \`${head.stdout.trim()}\`.`));
  const status = git('status', '--porcelain=v1', '--untracked-files=all', '--', 'bin', 'docs/core.js', 'package.json');
  assert.equal(status.status, 0, status.stderr);
  assert.equal(lines.some(line => line.includes('used local source changes')), status.stdout.trim() !== '');
  const fence = lines.indexOf('````sh');
  assert.ok(fence > 0);
  assert.equal(lines[fence + 2], '````');
  const command = lines[fence + 1];
  assert.match(command, /^node bin\/fdr-cliff\.js --apply 'input with '\"'\"'quotes'\"'\"'\.csv'/);
  assert.match(command, /--guardrail-plan 'plans\/\$weekly\.csv'/);
  if (process.platform === 'win32') return;
  const cwd = workspace(t);
  writeFileSync(path.join(cwd, 'bin', 'fdr-cliff.js'), 'console.log(JSON.stringify(process.argv.slice(2)));');
  const replay = spawnSync('sh', ['-c', command], { cwd, encoding: 'utf8' });
  assert.equal(replay.status, 0, replay.stderr);
  assert.deepEqual(JSON.parse(replay.stdout), args);
});

test('a packaged copy cannot claim the caller checkout commit', t => {
  const cwd = workspace(t);
  const installedPath = path.join(cwd, 'bin', 'record-run.js');
  copyFileSync(path.join(root, 'bin', 'record-run.js'), installedPath);
  const installed = require(installedPath);
  assert.throws(() => installed.recordRun([]), /run bin\/fdr-cliff\.js from a Git checkout of fdr-cliff/);
});

test('the Markdown guardrail report records the real replay before its tables', {
  skip: head.status !== 0 && 'Git source checkout required',
}, t => {
  const output = path.join(workspace(t), 'guardrail review.md');
  const args = ['bin/fdr-cliff.js', '--apply', 'examples/weekly-checkout.csv',
    '--guardrail-plan', 'examples/weekly-guardrail-plan.csv',
    '--report-columns', 'examples/weekly-checkout-columns.json',
    '--p-column', 'p_two_sided', '--group-column', 'experiment_key', '--q', '0.04',
    '--ci-level', '90', '--format', 'markdown', '--replay', '--out', output];
  const run = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /^25 of 72 guardrails need review/);
  const report = readFileSync(output, 'utf8');
  assert.ok(report.includes(`Source commit \`${head.stdout.trim()}\`.`));
  const command = report.split(/\r?\n/).find(line => line.startsWith('node bin/fdr-cliff.js '));
  assert.ok(command && report.indexOf(command) < report.indexOf('| Experiment key |'), report);
  for (const pathOrArgument of args.slice(1)) assert.ok(command.includes(pathOrArgument), command);
});
