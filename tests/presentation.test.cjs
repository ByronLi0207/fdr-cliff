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

function render({signals, band, mode = 'moving', target = 1, canvasWidth = 0, validation}) {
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
    FalseDiscoveryValidation: validation,
    document: {getElementById: add, createElement: () => new Element()},
    window: {addEventListener() {}},
  });
  return elements;
}

test('the offline article renders its numeric validation and band comparison from supplied data', () => {
  const validation = {
    summary: {
      jointCells: 3001, caseCount: 80, maxAbsoluteDifference: 4e-15,
      simulationCases: 9, simulationRepetitions: 150000, maxStandardizedDifference: 2.55,
      bandGapPoints: 51.68, unitSdGapPoints: 0.37, unitSdTarget: 0.05, unitSdBands: [4, 5],
      batchOverload: 0.42, batchSlots: 600, batchTarget: 0.05, batchWithinCorrelation: 0.5, batchScreens: 1000,
    },
    rows: [{label: 'Probe pFDR', reference: 0.42, browser: 0.43, absoluteDifference: 0.01}],
  };
  assert.match(html, /<script src="validation-data\.js" defer><\/script>\s*<script src="app\.js" defer>/);
  const page = render({signals: 3, band: 4, target: 5, validation});
  assert.match(page.get('intro-unit-sd').textContent, /band 4 to 5.*51\.68.*0\.37.*unit-SD/i);
  assert.match(page.get('validation-coverage').textContent, /3,001.*80/);
  assert.match(page.get('validation-simulation').textContent, /9.*150,000.*2\.55/);
  assert.match(page.get('validation-batch').textContent, /42%.*600.*5%.*0\.50.*1,000/);
  const row = page.get('validation-body').firstChild;
  assert.equal(row.firstChild.textContent, 'Probe pFDR');
  assert.deepEqual(row.children.slice(1).map(cell => cell.dataset.value), [0.42, 0.43, 0.01]);
  assert.equal(page.get('validation-table').hidden, false);
});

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
  assert.ok(!narrow.get('chart').labels.includes('33.8%'));
  const justWide = render({signals: 3, band: 4, target: 20, canvasWidth: 490});
  assert.ok(!justWide.get('chart').labels.includes('33.8%'));
  const wide = render({signals: 3, band: 4, target: 20, canvasWidth: 850});
  assert.ok(wide.get('chart').labels.includes('33.8%'));
});

test('the accessible chart describes displayed values as rounded', () => {
  const page = render({signals: 3, band: 4, target: 5});
  assert.match(page.get('chart').attributes['aria-label'], /rounded/);
  assert.doesNotMatch(page.get('chart').attributes['aria-label'], /exact/);
});
