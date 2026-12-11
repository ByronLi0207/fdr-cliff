'use strict';

const assert = require('node:assert/strict');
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
