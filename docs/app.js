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
      note: 'A band spans consecutive BH cutoffs and includes its upper endpoint.',
      setting: value => `Band ${value}`,
      tick: value => String(value),
    },
    split: {
      control: 'late-fraction',
      controlGroup: 'split-control',
      axis: 'Chance a signal lands in the later band',
      heading: 'Chance of later band',
      note: 'Each signal independently lands in one of two adjacent bands.',
      setting: value => `${value}% late`,
      tick: value => `${value}%`,
    },
    fixed: {
      control: 'target',
      controlGroup: 'target-control',
      axis: 'BH target',
      heading: 'BH target',
      note: 'The Gaussian effect sizes stay fixed at every target.',
      setting: value => `${value}% target`,
      tick: value => `${value}%`,
    },
  };

  const numberFormats = new Map();
  function formatNumber(value, digits, minimumDigits = 0) {
    const key = `${minimumDigits}/${digits}`;
    if (!numberFormats.has(key)) {
      numberFormats.set(key, new Intl.NumberFormat('en-US', {
        minimumFractionDigits: minimumDigits,
        maximumFractionDigits: digits,
      }));
    }
    if (value > 0 && value < 0.5 * 10 ** -digits) {
      const [mantissa, exponent] = value.toExponential(2).split('e');
      const superscripts = {'-': '⁻', '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴',
        '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹'};
      return `${mantissa} × 10${[...exponent].map(digit => superscripts[digit]).join('')}`;
    }
    return numberFormats.get(key).format(value);
  }

  function percent(probability, digits = 2, belowOne = false) {
    if (probability === null) return '—';
    const value = Math.min(1, Math.max(0, probability)) * 100;
    const minimumDigits = digits === 2 && value > 0 && value < 100 ? 2 : 0;
    const text = formatNumber(value, digits, minimumDigits);
    if (Number(text) === 100) {
      if (belowOne) return '<100%';
      return probability < 1 ? '≈100%' : '100%';
    }
    return `${text}%`;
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

  function figureTitle({mode, points, selected, comparisons, band}) {
    const at = value => points.find(point => point.value === value);
    if (mode === 'split') {
      return `pFDR is ${metricPercent(selected, 'pfdr')} when each signal independently has a ${selected.value}% chance of entering band ${band + 1}.`;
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
    const interval = `Band ${band} p-values ≈ (${((band - 1) * increment).toFixed(5)}, ${(band * increment).toFixed(5)}]`;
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
      `${m} independent tests · ${state.signals} ${state.signals === 1 ? 'signal' : 'signals'} · ${state.target}% target`);
    setText('chart-note', selectedModel.note);
    const [title, detail] = mechanism(mode, state);
    setText('mechanism-title', `${title}.`);
    setText('mechanism-detail', detail);
  }

  function updateMetrics(selected) {
    const fields = [
      ['pfdr', 'pfdr', 2],
      ['fdr', 'fdr', 3],
      ['report', 'reportProbability', 2],
    ];
    for (const [id, key, digits] of fields) {
      const element = byId(id);
      element.textContent = metricPercent(selected, key, digits);
      element.dataset.probability = String(selected[key]);
    }
    const {model} = activeView;
    canvas.setAttribute('aria-label', `False discovery rates by ${model.axis.toLowerCase()}. The readout and chart table show rounded values.`);
  }

  function comparisonValues(mode, signals) {
    if (mode === 'moving') return [signals + 1, signals + 2];
    if (mode === 'split') return [0, 50, 100];
    return [1, 5, 10];
  }

  function createRow(point, isSelected, setting) {
    const row = document.createElement('tr');
    row.setAttribute('role', 'row');
    row.dataset.value = point.value;
    row.toggleAttribute('data-selected', isSelected);
    const heading = document.createElement('th');
    heading.scope = 'row';
    heading.setAttribute('role', 'rowheader');
    heading.textContent = setting(point.value);
    row.append(heading);
    return row;
  }

  function appendCell(row, columnId, display, raw) {
    const cell = document.createElement('td');
    cell.setAttribute('role', 'cell');
    cell.dataset.value = raw;
    const label = document.createElement('span');
    label.className = 'table-label';
    label.setAttribute('aria-hidden', 'true');
    label.textContent = byId(columnId).textContent;
    const value = document.createElement('span');
    value.textContent = display;
    cell.append(label, value);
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
        appendCell(row, `comparison-${key}`, formatNumber(point[key] * workloadSize, 1), point[key]);
      }
      appendCell(row, 'comparison-pfdr', metricPercent(point, 'pfdr'), point.pfdr);
      appendCell(row, 'comparison-falseOnlyGivenReport', metricPercent(point, 'falseOnlyGivenReport'), point.falseOnlyGivenReport);
      return row;
    });
    byId('comparison-body').replaceChildren(...comparisonRows);

    const seriesRows = points.map(point => {
      const row = createRow(point, selected.value === point.value, model.setting);
      for (const key of ['pfdr', 'fdr', 'reportProbability', 'trueDiscoveryProbability', 'falseOnlyGivenReport']) {
        appendCell(row, `series-${key}`, metricPercent(point, key, key === 'fdr' ? 3 : 2), point[key]);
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
    // On narrow charts and sloped curves, the readout carries the selected value.
    if (!narrow && stepped) {
      const label = metricPercent(selected, 'pfdr');
      const labelHalfWidth = ctx.measureText(label).width / 2;
      const labelX = Math.min(right - labelHalfWidth, Math.max(left + labelHalfWidth, selectedX));
      const labelY = selectedY < padding.top + 12 ? selectedY + 13 : selectedY - 12;
      const halfStep = (right - left) / (2 * (last - first));
      if (labelHalfWidth + Math.abs(labelX - selectedX) + 2 <= halfStep) {
        ctx.fillText(label, labelX, labelY);
      }

      const opposite = comparisons.findLast(value => value !== selected.value);
      const point = points.find(candidate => candidate.value === opposite);
      if (point && Math.abs(y(point.pfdr) - selectedY) > 35) {
        const comparisonLabel = metricPercent(point, 'pfdr');
        if (ctx.measureText(comparisonLabel).width / 2 + 2 <= halfStep) {
          ctx.fillText(comparisonLabel, x(point.value), Math.max(13, y(point.pfdr) - 15));
        }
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
      ctx.fillText(narrow ? 'pFDR' : `pFDR ${metricPercent(end, 'pfdr')}`, direct, Math.min(upper, lower - 13));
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

  function designPercent(probability, logProbability = null) {
    if (probability === null) return 'n/a';
    const value = 100 * probability;
    const rounded = (value + 1e-9).toFixed(2);
    if (rounded !== '0.00') return `${rounded}%`;
    if (value > 0) return `${value.toExponential(2)}%`;
    if (logProbability === null) return '0.00%';

    const logPercent = logProbability / Math.LN10 + 2;
    const exponent = Math.floor(logPercent);
    if (!Number.isSafeInteger(exponent)) return '<1e-323%';
    const [coefficient, shift] = (10 ** (logPercent - exponent)).toExponential(2).split('e');
    return `${coefficient}e${exponent + Number(shift)}%`;
  }

  function showDesign(event) {
    event.preventDefault();
    const results = byId('design-results');
    const tests = Number(byId('design-tests').value);
    const target = Number(byId('design-target').value);
    const entries = byId('design-effects').value.split(',').map(text => text.trim());
    try {
      if (!Number.isInteger(tests) || tests < 1 || tests > 256) {
        throw new Error('Enter a whole number of tests from 1 to 256.');
      }
      if (entries.length > tests) throw new Error(`Enter at most ${tests} effects to match the test count.`);
      const effects = entries.map((entry, index) => {
        const effect = Number(entry);
        if (!entry || !Number.isFinite(effect)) throw new Error(`Enter a number or 0 for effect ${index + 1}.`);
        return effect;
      }).filter(effect => effect !== 0);
      if (!(target > 0 && target <= 1)) throw new Error('Enter a BH target greater than 0 and at most 1.');

      const counts = new Map();
      for (const effect of effects) counts.set(effect, (counts.get(effect) || 0) + 1);
      const alternatives = Array.from(counts, ([effect, count]) => ({count, cdf: core.gaussianCdf(tests, target, effect)}));
      const s = core.bhLaw({m: tests, q: target, alternatives}).summary;
      const logConditionalFalse = s.logFalseOnlyProbability === null || s.logReportProbability === null
        ? null : s.logFalseOnlyProbability - s.logReportProbability;

      const testLabel = tests === 1 ? 'test' : 'tests';
      setText('design-settings', `${tests} ${testLabel}, ${effects.length} with a true effect. BH target q = ${target}.`);
      byId('design-warning').hidden = !effects.some(effect => effect < 0);
      setText('design-true', designPercent(s.trueDiscoveryProbability, s.logTrueDiscoveryProbability));
      setText('design-false-only', designPercent(s.falseOnlyProbability, s.logFalseOnlyProbability));
      setText('design-expected', `${s.expectedTrueRejections.toFixed(3)} true, ${s.expectedFalseRejections.toFixed(3)} false`);
      setText('design-fdr', designPercent(s.fdr));
      setText('design-conditional-false', designPercent(s.falseOnlyGivenReport, logConditionalFalse));
      setText('design-pfdr', designPercent(s.pfdr));
      setText('design-message', `At least one discovery in ${designPercent(s.reportProbability, s.logReportProbability)} of screens.`);
      results.hidden = false;
    } catch (error) {
      results.hidden = true;
      setText('design-message', error.message);
    }
  }

  byId('design-form').addEventListener('submit', showDesign);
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
