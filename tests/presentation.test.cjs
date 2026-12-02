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
  setAttribute() {}
  toggleAttribute() {}
  addEventListener(type, handler) { this.listeners[type] = handler; }
}

function render({signals, band, mode = 'moving', target = 1}) {
  const elements = new Map();
  const add = id => {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id);
  };
  for (const [id, value, settings] of [
    ['signal-model', mode], ['signals', signals], ['band', band, {max: 12}],
    ['target', target, {max: 20}], ['late-fraction', 50, {step: 5}],
  ]) {
    Object.assign(add(id), {value}, settings);
  }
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
  assert.equal(row.children[1].textContent, '<100%');
});

test('positive true-discovery mass keeps conditional false shares below a rounded one', () => {
  const page = render({signals: 1, band: 12});
  const row = page.get('series-body').children.at(-1);
  assert.ok(Number(row.children[4].dataset.value) > 0);
  for (const share of [page.get('pfdr'), row.children[5]]) {
    assert.equal(Number(share.dataset.probability ?? share.dataset.value), 1);
    assert.equal(share.textContent, '<100%');
  }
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
