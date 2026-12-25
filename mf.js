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
  let amcSnapshot = null;
  let amcPromise = null;

  function validate(data) {
    return data && data.version === 1 && data.signalVersion === 1 && /^\d{4}-\d{2}$/.test(data.asOf || '') &&
      Number.isInteger(data.schemesCompared) && data.schemesCompared > 0 &&
      data.stocks && typeof data.stocks === 'object' && !Array.isArray(data.stocks);
  }
  function get(symbol) {
    if (!snapshot || !Object.prototype.hasOwnProperty.call(snapshot.stocks, symbol)) return null;
    return snapshot.stocks[symbol];
  }
  function scoringSignal(data, symbol, now = new Date()) {
    if (!data || !/^\d{4}-(0[1-9]|1[0-2])$/.test(data.asOf || '')) return null;
    const [year, month] = data.asOf.split('-').map(Number);
    const age = now.getUTCFullYear() * 12 + now.getUTCMonth() + 1 - (year * 12 + month);
    if (age < 0 || age > 3) return null;
    const signal = data.stocks && data.stocks[symbol] && data.stocks[symbol].accumulation;
    return signal && Number.isFinite(signal.score) && signal.score >= 0 && signal.score <= 100 &&
      signal.participatingSchemes >= 3 && signal.participatingAmcs >= 2 ? signal : null;
  }
  function getScoringSignal(symbol) { return scoringSignal(snapshot, symbol); }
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
    const signal = get(symbol) && get(symbol).accumulation;
    if (filter === 'limited') return !signal || signal.status === 'Limited coverage';
    return !!signal && ({broad:'Broad accumulation', mixed:'Mixed', distribution:'Distribution'})[filter] === signal.status;
  }
  function signalLabel(row) {
    const signal = row && row.accumulation;
    return signal && signal.score != null ? String(signal.score) + '/100' : 'Limited';
  }
  function label(row) {
    if (!row) return '-';
    if (row.baseline3mQty === 0 && row.currentQty > 0) return 'New';
    if (!Number.isFinite(row.change3mPct)) return '-';
    return (row.change3mPct > 0 ? '+' : '') + row.change3mPct.toFixed(1) + '%';
  }
  function monthLabel(value) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value || '')) return value || '-';
    const parts = value.split('-');
    const names = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    return names[Number(parts[1]) - 1] + ' ' + parts[0];
  }
  async function loadAmcHoldings() {
    if (amcSnapshot) return amcSnapshot;
    if (amcPromise) return amcPromise;
    amcPromise = (async () => {
      try {
        const res = await fetch('mf_amc_holdings.json', {cache:'no-cache'});
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        if (!data || data.version !== 1 || !data.stocks || typeof data.stocks !== 'object') throw new Error('Invalid AMC holdings');
        amcSnapshot = data;
        return data;
      } catch (e) {
        amcPromise = null;
        throw e;
      }
    })();
    return amcPromise;
  }
  function getAmcRows(symbol) {
    if (!amcSnapshot || !Object.prototype.hasOwnProperty.call(amcSnapshot.stocks, symbol)) return null;
    return amcSnapshot.stocks[symbol];
  }
  function getAmcMonths() {
    return Array.isArray(amcSnapshot && amcSnapshot.months) ? amcSnapshot.months : [];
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
      const sources = Object.entries(data.sourceMonths || {});
      const dates = sources.map(([amc, month]) => (data.sourceLabels && data.sourceLabels[amc] || amc) + ' ' + month);
      const details = document.getElementById('mfSourceDetails');
      const list = document.getElementById('mfSourceList');
      if (details && list && dates.length) {
        list.replaceChildren(...dates.map(date => {
          const item = document.createElement('li');
          item.textContent = date;
          return item;
        }));
        details.hidden = false;
      }
      const scored = Object.values(data.stocks).filter(row => Number.isFinite(row && row.accumulation && row.accumulation.score)).length;
      if (status) status.textContent = 'MF holdings - ' + sources.length + ' AMCs - latest ' + data.asOf + ' - ' + data.scope +
        ' - ' + data.schemesCompared + '/' + data.schemesExpected + ' schemes - ' + scored +
        ' stocks scored. Quantities are unadjusted for corporate actions.';
    } catch (_) {
      if (status) status.textContent = 'MF signal data unavailable or outdated. Check the holdings updater. The scan can still run.';
    }
    document.dispatchEvent(new Event('mf-data-ready'));
  }
  return { validate, get, scoringSignal, getScoringSignal, matches, matchesRow, matchesSignal, signalLabel, label, load, loadAmcHoldings, getAmcRows, getAmcMonths, monthLabel };
});
