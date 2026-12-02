'use strict';

(() => {
  const byId = id => document.getElementById(id);
  const errorNotice = byId('calculator-error');
  const core = globalThis.FalseDiscoveryCliff;
  if (!core) {
    errorNotice.hidden = false;
    return;
  }

  const m = 24;
  const fixedEffects = [1, 2, 3];
  const workloadSize = 1000;
  const bandCount = Number(byId('band').max);
  const targetCount = Number(byId('target').max);
  const splitStep = Number(byId('late-fraction').step);
  const canvas = byId('chart');
  const setText = (id, value) => { byId(id).textContent = value; };
  const summaries = new Map();
  let activeView;
  let plotBounds;

  const models = {
    moving: {
      control: 'band',
      controlGroup: 'band-control',
      axis: 'Signal p-value band',
      heading: 'Signal band',
      note: 'Average false share (%) as the true signals move together between p-value bands. Changing the BH target moves both the cutoffs and these bands.',
      setting: value => `Band ${value}`,
      tick: value => String(value),
    },
    split: {
      control: 'late-fraction',
      controlGroup: 'split-control',
      axis: 'Chance a signal lands in the later band',
      heading: 'Chance of later band',
      note: 'Average false share (%) against the chance (%) that each signal independently lands in the later band. At either endpoint every signal lands in the same band.',
      setting: value => `${value}% late`,
      tick: value => `${value}%`,
    },
    fixed: {
      control: 'target',
      controlGroup: 'target-control',
      axis: 'BH target',
      heading: 'BH target',
      note: 'Average false share (%) across BH targets (%). The three Gaussian effect sizes stay fixed at every target.',
      setting: value => `${value}% target`,
      tick: value => `${value}%`,
    },
  };

  const numberFormats = new Map();
  function formatNumber(value, digits) {
    if (!numberFormats.has(digits)) {
      numberFormats.set(digits, new Intl.NumberFormat('en-US', {maximumFractionDigits: digits}));
    }
    if (value > 0 && value < 0.5 * 10 ** -digits) {
      const [mantissa, exponent] = value.toExponential(2).split('e');
      const superscripts = {'-': '⁻', '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴',
        '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹'};
      return `${mantissa} × 10${[...exponent].map(digit => superscripts[digit]).join('')}`;
    }
    return numberFormats.get(digits).format(value);
  }

  function percent(probability, digits = 2, belowOne = false) {
    if (probability === null) return '—';
    const value = Math.min(1, Math.max(0, probability)) * 100;
    const text = formatNumber(value, digits);
    if (text === '100' && belowOne) return '<100%';
    const nearlyCertain = text === '100' && probability < 1;
    return `${nearlyCertain ? '≈' : ''}${text}%`;
  }

  function metricPercent(point, key, digits) {
    // True discoveries make both conditional false shares strictly less than one.
    const conditionalFalseShare = key === 'pfdr' || key === 'falseOnlyGivenReport';
    return percent(point[key], digits, conditionalFalseShare && point.trueDiscoveryProbability > 0);
  }

  function groupedLaw(signals, q, cdf) {
    return core.bhLaw({m, q, alternatives: [{count: signals, cdf}]}).summary;
  }

  function series(mode, {signals, target, band}) {
    const key = mode === 'fixed' ? 'fixed' : `${signals}/${target}/${mode === 'split' ? band : ''}`;
    const previous = summaries.get(mode);
    if (previous?.key === key) return previous.points;

    let values;
    let evaluate;
    const q = target / 100;
    if (mode === 'moving') {
      values = Array.from({length: bandCount}, (_, i) => i + 1);
      evaluate = band => groupedLaw(signals, q, core.bandCdf(m, band));
    } else if (mode === 'split') {
      values = Array.from({length: 100 / splitStep + 1}, (_, i) => i * splitStep);
      evaluate = late => groupedLaw(signals, q, core.splitBandCdf(m, band, late / 100));
    } else {
      values = Array.from({length: targetCount}, (_, i) => i + 1);
      evaluate = value => {
        const fixedQ = value / 100;
        const alternatives = fixedEffects.map(effect => ({count: 1, cdf: core.gaussianCdf(m, fixedQ, effect)}));
        return core.bhLaw({m, q: fixedQ, alternatives}).summary;
      };
    }
    const points = values.map(value => ({value, ...evaluate(value)}));
    summaries.set(mode, {key, points});
    return points;
  }

  function mechanism(mode, {value, signals}) {
    if (mode === 'fixed') {
      return ['Lower targets give fewer lists', 'Changing the cutoff changes how often a screen reports and which discoveries reach review.'];
    }
    if (mode === 'split') {
      const earlyWeight = (1 - value / 100) ** signals;
      return [
        `All signals land early in ${percent(earlyWeight)} of screens`,
        'With any late signal, BH rejects the same hypotheses as if every signal landed in the later band.',
      ];
    }
    const nullsNeeded = Math.max(0, value - signals);
    if (nullsNeeded === 0) {
      return ['The signals clear their cutoff', 'Every screen returns a list, so the two averages coincide.'];
    }
    if (nullsNeeded === 1) {
      return ['One null hit can unlock the signals', 'Every nonempty list in this band includes the entire signal cluster.'];
    }
    return [
      `The signals need ${nullsNeeded} null hits`,
      'A lone null below the first cutoff can still produce an entirely false list.',
    ];
  }

  function figureTitle({mode, points, comparisons, band}) {
    const at = value => points.find(point => point.value === value);
    if (mode === 'split') {
      return `When each signal independently has a 50% chance of entering band ${band + 1} instead of band ${band}, pFDR is ${metricPercent(at(50), 'pfdr')}.`;
    }
    if (mode === 'fixed') {
      return `With fixed effects, raising the target from 1% to 5% raises pFDR from ${metricPercent(at(1), 'pfdr')} to ${metricPercent(at(5), 'pfdr')}.`;
    }
    const [earlier, later] = comparisons;
    return `pFDR rises from ${metricPercent(at(earlier), 'pfdr')} to ${metricPercent(at(later), 'pfdr')} between bands ${earlier} and ${later}.`;
  }

  function updateControls(mode, state) {
    const selectedModel = models[mode];
    const primary = byId('primary-control');
    const previousControl = primary.firstElementChild;
    const nextControl = byId(selectedModel.controlGroup);
    if (previousControl !== nextControl) {
      if (previousControl) byId('settings-controls').append(previousControl);
      primary.append(nextControl);
    }
    const {band} = state;
    const late = Number(byId('late-fraction').value);
    const increment = state.target / (100 * m);
    byId('signal-control').hidden = mode === 'fixed';
    byId('band-control').hidden = mode === 'fixed';
    byId('split-control').hidden = mode !== 'split';
    byId('fixed-control').hidden = mode !== 'fixed';
    byId('explorer').dataset.signalModel = mode;
    setText('signal-value', state.signals);
    setText('band-label', mode === 'split' ? 'Earlier signal band' : 'Signal p-value band');
    setText('band-value', band);
    setText('late-value', `${late}%`);
    setText('target-value', `${state.target}%`);
    const interval = `Band ${band} spans BH cutoffs ${((band - 1) * increment).toFixed(5)} to ${(band * increment).toFixed(5)}.`;
    setText('interval', interval);
    setText('split-bands', `Each signal can arrive in band ${band} or ${band + 1}.`);
    setText('target-note', mode === 'fixed' ? 'The effect sizes stay fixed.' : 'Changing the target rescales every band.');
    setText('fixed-effects', fixedEffects.join(' · '));
    byId('band').setAttribute('aria-valuetext', mode === 'split' ? `Earlier band ${band}, later band ${band + 1}` : `Band ${band}`);
    byId('target').setAttribute('aria-valuetext', `${state.target} percent`);
    byId('late-fraction').setAttribute('aria-valuetext', `${late} percent`);
    setText('plot-title', figureTitle(activeView));
    setText('plot-subtitle', mode === 'fixed' ?
      `${m} independent tests · ${fixedEffects.length} fixed Gaussian effects` :
      `${m} independent tests · ${state.signals} ${state.signals === 1 ? 'signal' : 'signals'} · ${state.target}% BH target`);
    const bandNote = mode === 'moving' ? ` ${interval}` : mode === 'split' ? ` The current pair is bands ${band} and ${band + 1}.` : '';
    setText('chart-note', selectedModel.note + bandNote);
    const [title, detail] = mechanism(mode, state);
    setText('mechanism-title', `${title}.`);
    setText('mechanism-detail', detail);
  }

  function updateMetrics(selected) {
    const fields = [
      ['pfdr', 'pfdr', 2],
      ['fdr', 'fdr', 3],
      ['report', 'reportProbability', 2],
      ['true-discovery', 'trueDiscoveryProbability', 2],
      ['false-only-given-report', 'falseOnlyGivenReport', 2],
    ];
    for (const [id, key, digits] of fields) {
      const element = byId(id);
      element.textContent = metricPercent(selected, key, digits);
      element.dataset.probability = String(selected[key]);
    }
    const {mode, model} = activeView;
    const setting = mode === 'split' ? `a ${selected.value}% chance of the later band` :
      mode === 'fixed' ? `a ${selected.value}% BH target` : `band ${selected.value}`;
    setText('current-setting', setting);
    canvas.setAttribute('aria-label', `False discovery rates by ${model.axis.toLowerCase()}. See the readout and chart data table for exact values.`);
  }

  function comparisonValues(mode, signals) {
    if (mode === 'moving') return [signals + 1, signals + 2];
    if (mode === 'split') return [0, 50, 100];
    return [1, 5, 10];
  }

  function createRow(point, isSelected, setting) {
    const row = document.createElement('tr');
    row.dataset.value = point.value;
    row.toggleAttribute('data-selected', isSelected);
    const heading = document.createElement('th');
    heading.scope = 'row';
    heading.textContent = setting(point.value);
    row.append(heading);
    return row;
  }

  function appendCell(row, label, raw, className = '') {
    const cell = document.createElement('td');
    cell.textContent = label;
    cell.dataset.value = raw;
    if (className) cell.className = className;
    row.append(cell);
  }

  function updateTables({mode, model, points, selected, comparisons, band}) {
    setText('comparison-setting', model.heading);
    setText('series-setting', model.heading);
    const example = mode === 'moving' ? 'The two bands immediately after the signal count.' :
      mode === 'split' ? `Bands ${band} and ${band + 1}, with the later-band chance applied independently to each signal.` : 'A fixed-effects benchmark at three BH targets.';
    setText('comparison-note', `Expected counts per ${formatNumber(workloadSize, 0)} screens. ${example}`);
    const comparisonRows = comparisons.map(value => {
      const point = points.find(candidate => candidate.value === value);
      const row = createRow(point, selected.value === value, model.setting);
      const button = document.createElement('button');
      button.className = 'compare-set';
      button.type = 'button';
      button.dataset.setting = value;
      button.textContent = model.setting(value);
      button.setAttribute('aria-label', `Explore ${model.setting(value).toLowerCase()}`);
      if (selected.value === value) button.setAttribute('aria-current', 'true');
      row.firstChild.replaceChildren(button);
      for (const key of ['reportProbability', 'trueDiscoveryProbability', 'falseOnlyProbability']) {
        appendCell(row, formatNumber(point[key] * workloadSize, 1), point[key], key === 'reportProbability' ? 'workload' : '');
      }
      appendCell(row, metricPercent(point, 'pfdr'), point.pfdr);
      appendCell(row, metricPercent(point, 'falseOnlyGivenReport'), point.falseOnlyGivenReport);
      return row;
    });
    byId('comparison-body').replaceChildren(...comparisonRows);

    const seriesRows = points.map(point => {
      const row = createRow(point, selected.value === point.value, model.setting);
      for (const key of ['pfdr', 'fdr', 'reportProbability', 'trueDiscoveryProbability', 'falseOnlyGivenReport']) {
        appendCell(row, metricPercent(point, key, key === 'fdr' ? 3 : 2), point[key]);
      }
      return row;
    });
    byId('series-body').replaceChildren(...seriesRows);
  }

  function trace(ctx, points, x, y, key, stepped) {
    ctx.moveTo(x(points[0].value), y(points[0][key]));
    for (let i = 1; i < points.length; i++) {
      const previous = points[i - 1];
      const point = points[i];
      if (stepped) {
        const middle = (x(previous.value) + x(point.value)) / 2;
        ctx.lineTo(middle, y(previous[key]));
        ctx.lineTo(middle, y(point[key]));
      }
      ctx.lineTo(x(point.value), y(point[key]));
    }
  }

  function drawChart() {
    if (!activeView) return;
    const {mode, model, points, selected, comparisons} = activeView;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width < 120 || height === 0) return;
    const scale = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    const narrow = width < 490;
    const padding = {left: narrow ? 39 : 51, right: narrow ? 44 : 89, top: 24, bottom: 38};
    const first = points[0].value;
    const last = points.at(-1).value;
    const x = value => padding.left + (value - first) * (width - padding.left - padding.right) / (last - first);
    const yMax = mode === 'fixed' ? Math.ceil(Math.max(...points.map(point => Math.max(point.fdr, point.pfdr))) * 20) / 20 : 1;
    const y = value => padding.top + (1 - value / yMax) * (height - padding.top - padding.bottom);
    const low = y(0);
    const left = x(first);
    const right = x(last);
    const selectedX = x(selected.value);
    plotBounds = {left, right, top: y(yMax), bottom: low};

    ctx.font = `${narrow ? 11 : 12}px -apple-system, BlinkMacSystemFont, sans-serif`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    const yTicks = mode === 'fixed' ? Math.round(yMax * 20) : 4;
    for (let i = 0; i <= yTicks; i++) {
      const value = yMax * i / yTicks;
      ctx.strokeStyle = i === 0 ? '#777' : '#e5e5e5';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(left, y(value));
      ctx.lineTo(right, y(value));
      ctx.stroke();
      ctx.fillStyle = '#4d4d4d';
      ctx.fillText(percent(value, 0), left - 9, y(value));
    }

    const stepped = mode === 'moving';
    ctx.strokeStyle = '#006699';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    trace(ctx, points, x, y, 'pfdr', stepped);
    ctx.stroke();
    ctx.strokeStyle = '#515151';
    ctx.lineWidth = 1.15;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    trace(ctx, points, x, y, 'fdr', stepped);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.textAlign = 'center';
    for (const point of points) {
      const current = point.value === selected.value;
      const edge = point.value === first || point.value === last;
      const major = mode === 'split' ? point.value % 25 === 0 : point.value % 5 === 0;
      const label = edge || (stepped ? !narrow || current || point.value % 2 === 1 : major);
      if (label) {
        ctx.fillStyle = current ? '#006699' : '#4d4d4d';
        ctx.fillText(model.tick(point.value), x(point.value), low + 13);
      }
    }

    const selectedY = y(selected.pfdr);
    ctx.fillStyle = '#006699';
    ctx.beginPath();
    ctx.arc(selectedX, selectedY, 4, 0, 2 * Math.PI);
    ctx.fill();
    const label = metricPercent(selected, 'pfdr', 1);
    const labelHalfWidth = ctx.measureText(label).width / 2;
    const labelX = Math.min(right - labelHalfWidth, Math.max(left + labelHalfWidth, selectedX));
    const labelY = selectedY < padding.top + 12 ? selectedY + 13 : selectedY - 12;
    ctx.fillText(label, labelX, labelY);

    if (stepped && !narrow) {
      const opposite = comparisons.findLast(value => value !== selected.value);
      const point = points.find(candidate => candidate.value === opposite);
      if (point && Math.abs(y(point.pfdr) - selectedY) > 35) {
        ctx.fillText(metricPercent(point, 'pfdr', 1), x(point.value), Math.max(13, y(point.pfdr) - 15));
      }
    }

    ctx.textAlign = 'left';
    const end = points.at(-1);
    const upper = y(end.pfdr);
    const lower = y(end.fdr);
    const direct = right + 6;
    if (Math.abs(upper - lower) < 1e-7) {
      ctx.fillStyle = '#4d4d4d';
      ctx.fillText(narrow ? 'Both' : `pFDR = FDR`, direct, lower);
    } else {
      ctx.fillStyle = '#006699';
      ctx.fillText(narrow ? 'pFDR' : `pFDR ${metricPercent(end, 'pfdr', 1)}`, direct, Math.min(upper, lower - 13));
      ctx.fillStyle = '#4d4d4d';
      ctx.fillText(narrow ? 'FDR' : `FDR ${percent(end.fdr, 3)}`, direct, lower);
    }
    ctx.fillStyle = '#4d4d4d';
    ctx.textAlign = 'center';
    ctx.fillText(model.axis, (left + right) / 2, height - 7);
  }

  function update() {
    const mode = byId('signal-model').value;
    const model = models[mode];
    const signals = Number(byId('signals').value);
    const target = Number(byId('target').value);
    const band = Number(byId('band').value);
    const value = Number(byId(model.control).value);
    const state = {signals, target, band, value};
    const points = series(mode, state);
    const selected = points.find(point => point.value === value);
    activeView = {mode, model, points, selected, band, comparisons: comparisonValues(mode, signals)};
    updateControls(mode, state);
    updateMetrics(selected);
    updateTables(activeView);
    drawChart();
  }

  function selectValue(value) {
    const input = byId(activeView.model.control);
    input.value = value;
    update();
  }

  byId('signal-model').addEventListener('change', update);
  for (const id of ['signals', 'band', 'target', 'late-fraction']) byId(id).addEventListener('input', update);
  byId('comparison-body').addEventListener('click', event => {
    const button = event.target.closest('button[data-setting]');
    if (!button) return;
    const value = button.dataset.setting;
    selectValue(value);
    byId('comparison-body').querySelector(`button[data-setting="${value}"]`)?.focus({preventScroll: true});
  });
  canvas.addEventListener('click', event => {
    if (!plotBounds) return;
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const {left, right, top, bottom} = plotBounds;
    if (x < left - 7 || x > right + 7 || y < top - 7 || y > bottom + 24) return;
    const index = Math.max(0, Math.min(activeView.points.length - 1, Math.round((x - left) * (activeView.points.length - 1) / (right - left))));
    selectValue(activeView.points[index].value);
  });
  if (typeof ResizeObserver === 'function') new ResizeObserver(drawChart).observe(canvas);
  else window.addEventListener('resize', drawChart);

  try {
    update();
  } catch (error) {
    errorNotice.hidden = false;
    throw error;
  }
})();
