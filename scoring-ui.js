(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const weights = window.NSEScoring.weights;
  const labels = {trend:'Trend structure', stage:'Weinstein stage', relative:'Relative strength', setup:'Base / VCP',
    volume:'Breakout volume', risk:'Risk & liquidity', mf:'MF accumulation'};
  let current = null, currentSymbol = null;
  const make = (tag, cls, text) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  };
  function render(setup, symbol) {
    current = setup; currentSymbol = symbol;
    $('setupSymbol').textContent = setup ? symbol : 'Analyze a stock to begin';
    $('setupStatus').textContent = setup ? setup.status : 'Search a symbol or open a scanner result.';
    $('setupScore').textContent = setup ? setup.score : '—';
    $('setupStatus').dataset.rating = setup ? setup.status : '';
    const components = $('setupComponents'), gates = $('setupGates');
    components.replaceChildren(); gates.replaceChildren();
    for (const [key, weight] of Object.entries(weights)) {
      const item = setup && setup.components.find(c => c.key === key);
      const row = make('div','setup-component');
      const header = make('div','setup-component-head');
      header.append(make('b','',labels[key]), make('span','',item ? item.points.toFixed(1) + ' / ' + weight + ' pts' : weight + ' pts'));
      const track = make('div','setup-track'), fill = make('div','setup-fill');
      fill.style.width = (item && item.value != null ? item.value : 0) + '%';
      track.append(fill);
      row.append(header,track);
      if (item && item.value == null) row.append(make('small','setup-muted',
        item.optional ? 'Limited or stale data · neutral 2.5 / 5 pts' : 'Data unavailable'));
      components.append(row);
    }
    if (!setup) {
      gates.append(make('p','setup-muted','Eligibility checks appear after analysis.'));
      return;
    }
    for (const gate of setup.gates) {
      const row = make('div','setup-gate');
      row.append(make('span',gate.pass === true ? 'gate-pass' : gate.pass === false ? 'gate-fail' : 'gate-na',
        gate.pass === true ? '✓' : gate.pass === false ? '×' : '—'), make('span','',gate.label));
      gates.append(row);
    }
    const m = setup.metrics;
    const fmt = (n, suffix) => n == null ? '—' : n.toFixed(2) + suffix;
    gates.append(make('p','setup-muted', 'RS Rating ' + (m.rsRating ?? '—') +
      ' · EMA50 distance ' + fmt(m.atr,' ATR') + ' · Turnover ' +
      (m.turnover == null ? '—' : '₹' + (m.turnover/1e7).toFixed(1) + ' Cr') +
      ' · Pivot distance ' + fmt(m.distance,'%')));
  }
  document.addEventListener('setup-scored', e => render(e.detail.setup, e.detail.symbol));
  document.addEventListener('setup-clear', () => render(null));
  document.addEventListener('mf-data-ready', () => {
    if (current && currentSymbol) render(window.NSEScoring.withMF(current,
      window.NSEMF.getScoringSignal(currentSymbol)), currentSymbol);
  });
  render(null);
})();
