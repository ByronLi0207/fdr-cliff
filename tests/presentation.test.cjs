'use strict';

const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const {runInNewContext} = require('node:vm');
const core = require('../docs/core.js');

const app = readFileSync(path.join(__dirname, '../docs/app.js'), 'utf8');
const html = readFileSync(path.join(__dirname, '../docs/index.html'), 'utf8');

class Element {
  constructor() {
    this.attributes = {};
    this.dataset = {};
    this.children = [];
    this.clientWidth = 0;
    this.listeners = {};
  }

  get firstChild() { return this.children[0]; }

  append(...children) {
    this.children.push(...children);
  }

  replaceChildren(...children) { this.children = children; }
  setAttribute(name, value) { this.attributes[name] = value; }
  toggleAttribute() {}
  addEventListener(type, handler) { this.listeners[type] = handler; }
}

function render({signals, band, mode = 'moving', target = 1, canvasWidth = 0}) {
  const elements = new Map();
  const add = id => {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id);
  };
  for (const [, id, title] of html.matchAll(/<th id="([^"]+)" scope="col"[^>]*>([^<]+)<\/th>/g)) {
    add(id).textContent = title;
  }
  for (const [id, value, settings] of [
    ['signal-model', mode], ['signals', signals], ['band', band, {max: 12}],
    ['target', target, {max: 20}], ['late-fraction', 50, {step: 5}],
    ['design-tests', '24'], ['design-effects', '1,2,3'], ['design-target', '0.05'],
  ]) {
    Object.assign(add(id), {value}, settings);
  }
  const canvas = add('chart');
  canvas.clientWidth = canvasWidth;
  canvas.clientHeight = 255;
  canvas.labels = [];
  canvas.getContext = () => ({
    scale() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, setLineDash() {}, arc() {}, fill() {},
    measureText: () => ({width: 32}), fillText: text => canvas.labels.push(text),
  });
  runInNewContext(app, {
    FalseDiscoveryCliff: core,
    document: {getElementById: add, createElement: () => new Element()},
    window: {addEventListener() {}},
  });
  return elements;
}

test('a pFDR just below one displays as strictly below 100 percent', () => {
  const page = render({signals: 1, band: 9});
  const pfdr = page.get('pfdr');
  assert.ok(Number(pfdr.dataset.probability) < 1);
  assert.equal(pfdr.textContent, '<100%');
  const row = page.get('series-body').children.find(candidate => candidate.dataset.value === 9);
  assert.equal(row.children[1].children[1].textContent, '<100%');
});

test('the readout shows exact certainty when every screen returns a list', () => {
  const page = render({signals: 3, band: 1, target: 5});
  assert.equal(page.get('report').textContent, '100%');
  assert.match(page.get('mechanism-detail').textContent, /Every screen returns a list/);
  const row = page.get('series-body').firstChild;
  assert.equal(row.children[3].children[1].textContent, '100%');
  assert.equal(row.children[4].children[1].textContent, '100%');
});

test('positive true-discovery mass keeps conditional false shares below a rounded one', () => {
  const page = render({signals: 1, band: 12});
  const row = page.get('series-body').children.at(-1);
  assert.ok(Number(row.children[4].dataset.value) > 0);
  assert.equal(Number(page.get('pfdr').dataset.probability), 1);
  assert.equal(page.get('pfdr').textContent, '<100%');
  assert.equal(Number(row.children[5].dataset.value), 1);
  assert.equal(row.children[5].children[1].textContent, '<100%');
});

test('the midpoint describes independent per-signal assignment', () => {
  const page = render({signals: 3, band: 4, mode: 'split'});
  assert.match(page.get('plot-title').textContent, /each signal independently has a 50% chance/i);
});

test('the split chart title follows the selected chance of entering the later band', () => {
  const page = render({signals: 3, band: 5, mode: 'split', target: 5});
  const slider = page.get('late-fraction');
  slider.value = 20;
  slider.listeners.input();
  assert.equal(page.get('pfdr').textContent, '86.89%');
  assert.match(page.get('plot-title').textContent, /86\.89%.*20%.*band 6/i);
});

test('the introductory FDR follows the BH target and signal count', () => {
  const intro = html.split('<figure')[0];
  assert.match(intro, /<strong id="fdr">4\.375%<\/strong>/);
  const page = render({signals: 3, band: 4, target: 5});
  assert.equal(page.get('fdr').textContent, '4.375%');
  for (const [q, fdr] of [[6, '5.25%'], [20, '17.5%']]) {
    page.get('target').value = q;
    page.get('target').listeners.input();
    assert.equal(page.get('fdr').textContent, fdr);
  }
  page.get('signals').value = 6;
  page.get('signals').listeners.input();
  assert.equal(page.get('fdr').textContent, '15%');
  page.get('signal-model').value = 'fixed';
  page.get('signal-model').listeners.change();
  assert.equal(page.get('fdr').textContent, '17.5%');
});

test('the 0.37-point change is described separately from the interactive comparison', () => {
  const page = render({signals: 3, band: 4, target: 5});
  assert.equal(page.get('pfdr').textContent, '27.01%');
  page.get('band').value = 5;
  page.get('band').listeners.input();
  assert.equal(page.get('pfdr').textContent, '78.69%');

  const intro = html.split('<figure')[0];
  assert.doesNotMatch(intro, /0\.37 percentage points/);
  const limitations = html.split('<h2 id="limitations">')[1].split('<h2')[0];
  const report = limitations.match(/\bseparate <a href="([^"]+)">[^<]+<\/a>[^<]*0\.37 percentage points/);
  assert.ok(report, 'The 0.37-point comparison should identify a separate linked calculation');
  const url = new URL(report[1]);
  assert.equal(url.pathname, '/ByronLi0207/fdr-cliff/blob/main/validation/results.md');
  assert.equal(url.hash, '#continuous-alternatives-centered-in-adjacent-bands');
});

test('pFDR comparisons use two decimal places in prose and tables', () => {
  const fixed = render({signals: 3, band: 4, mode: 'fixed', target: 1});
  assert.match(fixed.get('plot-title').textContent, /from 2\.00% to 6\.45%/);
  assert.equal(fixed.get('pfdr').textContent, '2.00%');
  assert.equal(fixed.get('comparison-body').firstChild.children[4].children[1].textContent, '2.00%');

  const moving = render({signals: 5, band: 7, target: 10});
  assert.match(moving.get('plot-title').textContent, /from 20\.62% to 52\.00%/);
  assert.equal(moving.get('pfdr').textContent, '52.00%');
});

test('the main slider exposes the selected band’s p-value boundaries', () => {
  assert.match(html, /<span id="interval" class="band-interval">/);
  const page = render({signals: 3, band: 4, target: 5});
  assert.equal(page.get('interval').textContent, 'Band 4 p-values ≈ (0.00625, 0.00833]');
  page.get('band').value = 5;
  page.get('band').listeners.input();
  assert.equal(page.get('interval').textContent, 'Band 5 p-values ≈ (0.00833, 0.01042]');
});

test('each comparison and chart cell retains its column label when rows stack', () => {
  const page = render({signals: 3, band: 4, target: 5});
  const comparison = page.get('comparison-body').firstChild;
  const series = page.get('series-body').firstChild;
  assert.equal(comparison.attributes.role, 'row');
  assert.equal(comparison.firstChild.attributes.role, 'rowheader');
  for (const [row, labels] of [
    [comparison, ['Lists to review', 'With a true discovery', 'All false', 'pFDR', 'All false among lists']],
    [series, ['pFDR', 'FDR', 'P(list)', 'P(any true discovery)', 'P(all false | list)']],
  ]) {
    assert.deepEqual(row.children.slice(1).map(cell => cell.firstChild.textContent), labels);
    for (const cell of row.children.slice(1)) {
      assert.equal(cell.attributes.role, 'cell');
      assert.equal(cell.firstChild.attributes['aria-hidden'], 'true');
    }
  }
});

test('a narrow chart gives its selected percentage in the readout without overlaying a step', () => {
  const narrow = render({signals: 3, band: 4, target: 20, canvasWidth: 360});
  assert.equal(narrow.get('pfdr').textContent, '33.79%');
  assert.ok(!narrow.get('chart').labels.includes('33.79%'));
  const justWide = render({signals: 3, band: 4, target: 20, canvasWidth: 490});
  assert.ok(!justWide.get('chart').labels.includes('33.79%'));
  const wide = render({signals: 3, band: 4, target: 20, canvasWidth: 850});
  assert.ok(wide.get('chart').labels.includes('33.79%'));
});

test('a sloped chart gives its selected percentage in the readout instead of over the curve', () => {
  const page = render({signals: 3, band: 4, mode: 'fixed', target: 1, canvasWidth: 920});
  assert.equal(page.get('pfdr').textContent, '2.00%');
  assert.ok(!page.get('chart').labels.some(label => /^2(?:\.0+)?%$/.test(label)));
});

test('the accessible chart describes displayed values as rounded', () => {
  const page = render({signals: 3, band: 4, target: 5});
  assert.match(page.get('chart').attributes['aria-label'], /rounded/);
  assert.doesNotMatch(page.get('chart').attributes['aria-label'], /exact/);
});

function submitDesign(page, tests, effects, target) {
  page.get('design-tests').value = tests;
  page.get('design-effects').value = effects;
  page.get('design-target').value = target;
  let prevented = false;
  page.get('design-form').listeners.submit({preventDefault: () => { prevented = true; }});
  assert.equal(prevented, true);
  return page.get('design-message').textContent;
}

test('the custom design reports the same summary as the CLI for the same inputs', () => {
  const page = render({signals: 3, band: 4, target: 5});
  const summary = submitDesign(page, '12', '1.5, 1.5, 0', '0.08');
  const cli = execFileSync(process.execPath, [path.join(__dirname, '../bin/fdr-cliff.js'),
    '--tests', '12', '--effects', '1.5,1.5,0', '--q', '0.08'], {encoding: 'utf8'});
  assert.equal(summary, cli.split('\n')[0]);
  assert.match(page.get('design-settings').textContent, /12 tests, 2 with a true effect.*q = 0\.08/);
  const [, reported] = cli.split('Among screens with discoveries');
  for (const [id, output, pattern] of [
    ['design-true', cli, /At least one true discovery\s+(\S+)/],
    ['design-false-only', cli, /At least one discovery, all of them false\s+(\S+)/],
    ['design-fdr', cli, /Average false share \(FDR, empty lists count as zero\)\s+(\S+)/],
    ['design-conditional-false', reported, /All discoveries false\s+(\S+)/],
    ['design-pfdr', reported, /Average false share\s+(\S+)/],
  ]) {
    assert.equal(page.get(id).textContent, output.match(pattern)[1]);
  }
  const expectedTrue = cli.match(/Expected true discoveries\s+(\S+)/)[1];
  const expectedFalse = cli.match(/Expected false discoveries\s+(\S+)/)[1];
  assert.equal(page.get('design-expected').textContent, `${expectedTrue} true, ${expectedFalse} false`);
  assert.equal(page.get('design-results').hidden, false);
  assert.equal(page.get('design-warning').hidden, true);
  assert.equal(page.get('pfdr').textContent, '27.01%');
});

test('custom design validates inputs and can recover from errors', () => {
  const page = render({signals: 3, band: 4, target: 5});
  submitDesign(page, '4', '-1,2', '0.12');
  assert.equal(page.get('design-warning').hidden, false);

  for (const [tests, effects, target, error] of [
    ['2.5', '0', '0.12', /whole number of tests/],
    ['257', '0', '0.12', /1 to 256/],
    ['1', '0,2', '0.12', /at most 1 effect/],
    ['2', '1,', '0.12', /number or 0 for effect 2/],
    ['2', '1,Infinity', '0.12', /number or 0 for effect 2/],
    ['2', '0', '0', /target greater than 0/],
  ]) {
    assert.match(submitDesign(page, tests, effects, target), error);
    assert.equal(page.get('design-results').hidden, true);
  }

  // With one true null, the p-value is uniform and BH rejects exactly for p <= q.
  assert.equal(submitDesign(page, '1', '0', '0.12'), 'At least one discovery in 12.00% of screens.');
  assert.equal(page.get('design-expected').textContent, '0.000 true, 0.120 false');
  assert.equal(page.get('design-fdr').textContent, '12.00%');
  assert.equal(page.get('design-pfdr').textContent, '100.00%');
  assert.equal(page.get('design-results').hidden, false);
  assert.equal(page.get('design-warning').hidden, true);
});
