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
    return data && data.version === 1 && /^\d{4}-\d{2}$/.test(data.asOf || '') &&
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
      const response = await fetch('mf_holdings.json');
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const data = await response.json();
      if (!validate(data)) throw new Error('Invalid snapshot');
      snapshot = data;
      if (status) status.textContent = 'MF holdings · ' + data.asOf + ' · ' + data.scope +
        ' · ' + data.schemesCompared + '/' + data.schemesExpected + ' schemes. Quantities are unadjusted for corporate actions.';
    } catch (_) {
      if (status) status.textContent = 'MF holdings unavailable. The scan can still run.';
    }
    document.dispatchEvent(new Event('mf-data-ready'));
  }
  return { validate, get, matches, matchesRow, label, load };
});
