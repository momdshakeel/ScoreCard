(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) {
    root.NSEMF = api;
    api.load();
  }
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';
  let snapshot = null;
  let started = false;

  function validate(data) {
    return data && data.version === 1 && data.signalVersion === 1 && /^\d{4}-\d{2}$/.test(data.asOf || '') &&
      Number.isInteger(data.schemesCompared) && data.schemesCompared > 0 &&
      data.stocks && typeof data.stocks === 'object' && !Array.isArray(data.stocks);
  }
  function get(symbol) {
    if (!snapshot || !Object.prototype.hasOwnProperty.call(snapshot.stocks, symbol)) return null;
    return snapshot.stocks[symbol];
  }
  function matchesRow(row, filter) {
    if (!filter) return true;
    if (!row) return false;
    if (filter === 'up') return Number.isFinite(row.delta3m) && row.delta3m > 0;
    if (filter === 'down') return Number.isFinite(row.delta3m) && row.delta3m < 0;
    if (filter === 'new') return row.baseline3mQty === 0 && row.currentQty > 0;
    return false;
  }
  function matches(symbol, filter) { return matchesRow(get(symbol), filter); }
  function matchesSignal(symbol, filter) {
    if (!filter) return true;
    const signal = get(symbol)?.accumulation;
    if (filter === 'limited') return !signal || signal.status === 'Limited coverage';
    return !!signal && ({broad:'Broad accumulation', mixed:'Mixed', distribution:'Distribution'})[filter] === signal.status;
  }
  function signalLabel(row) {
    const signal = row?.accumulation;
    return signal?.score == null ? 'Limited' : String(signal.score) + '/100';
  }
  function label(row) {
    if (!row) return '—';
    if (row.baseline3mQty === 0 && row.currentQty > 0) return 'New';
    if (!Number.isFinite(row.change3mPct)) return '—';
    return (row.change3mPct > 0 ? '+' : '') + row.change3mPct.toFixed(1) + '%';
  }
  async function load() {
    if (started || typeof document === 'undefined') return;
    started = true;
    const status = document.getElementById('mfStatus');
    try {
      const response = await fetch('mf_holdings_v2.json', {cache:'no-cache'});
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const data = await response.json();
      if (!validate(data)) throw new Error('Outdated snapshot');
      snapshot = data;
      const dates = Object.entries(data.sourceMonths || {}).map(([amc, month]) => amc + ' ' + month).join(' · ');
      const scored = Object.values(data.stocks).filter(row => Number.isFinite(row?.accumulation?.score)).length;
      if (status) status.textContent = 'MF holdings · ' + (dates || data.asOf) + ' · ' + data.scope +
        ' · ' + data.schemesCompared + '/' + data.schemesExpected + ' schemes · ' + scored +
        ' stocks scored. Quantities are unadjusted for corporate actions.';
    } catch (_) {
      if (status) status.textContent = 'MF signal data unavailable or outdated. Check the holdings updater. The scan can still run.';
    }
    document.dispatchEvent(new Event('mf-data-ready'));
  }
  return { validate, get, matches, matchesRow, matchesSignal, signalLabel, label, load };
});
