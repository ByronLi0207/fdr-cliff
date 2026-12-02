'use strict';

const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const {runInNewContext} = require('node:vm');
const core = require('../docs/core.js');

const app = readFileSync(path.join(__dirname, '../docs/app.js'), 'utf8');

class Element {
  constructor() {
    this.dataset = {};
    this.children = [];
    this.clientWidth = 0;
  }

  get firstChild() { return this.children[0]; }

  append(...children) {
    this.children.push(...children);
  }

  replaceChildren(...children) { this.children = children; }
  setAttribute() {}
  toggleAttribute() {}
  addEventListener() {}
}

function render({signals, band, mode = 'moving'}) {
  const elements = new Map();
  const add = id => {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id);
  };
  for (const [id, value, settings] of [
    ['signal-model', mode], ['signals', signals], ['band', band, {max: 12}],
    ['target', 1, {max: 20}], ['late-fraction', 50, {step: 5}],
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
  assert.ok(Number(page.get('true-discovery').dataset.probability) > 0);
  for (const id of ['pfdr', 'false-only-given-report']) {
    const share = page.get(id);
    assert.equal(Number(share.dataset.probability), 1, id);
    assert.equal(share.textContent, '<100%', id);
  }
  const row = page.get('series-body').children.at(-1);
  assert.equal(row.children[5].textContent, '<100%');
});

test('the midpoint describes independent per-signal assignment', () => {
  const page = render({signals: 3, band: 4, mode: 'split'});
  assert.match(page.get('plot-title').textContent, /each signal independently has a 50% chance/i);
});
