(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Fundamentals = api;
  if (typeof document !== 'undefined') api.mount(document);
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const symbolOf = s => String(s || '').trim().toUpperCase().replace(/\.(NS|BO)$/, '');
  const validSymbol = s => /^[A-Z0-9][A-Z0-9&.-]{0,19}$/.test(s) && !s.includes('..');
  const number = n => typeof n === 'number' && Number.isFinite(n) ? n : null;
  const growthKeys = {
    sales:['10Y','5Y','3Y','TTM'], profit:['10Y','5Y','3Y','TTM'],
    price:['10Y','5Y','3Y','1Y'], roe:['10Y','5Y','3Y','LastYear']
  };
  function normalize(input, expected) {
    if (!input || typeof input !== 'object') throw new Error('Invalid snapshot.');
    const symbol = symbolOf(input.symbol);
    if (!validSymbol(symbol) || (expected && symbol !== symbolOf(expected)))
      throw new Error('Snapshot symbol does not match the selected stock.');
    const quarterly = (Array.isArray(input.quarterly) ? input.quarterly : [])
      .filter(r => r && /^\d{4}-(0[1-9]|1[0-2])$/.test(r.period))
      .slice(0,40).map(r => ({period:r.period, eps:number(r.eps), sales:number(r.sales)}))
      .sort((a,b) => b.period.localeCompare(a.period));
    const annual = (Array.isArray(input.annual) ? input.annual : [])
      .filter(r => r && Number.isInteger(r.year) && r.year >= 1900 && r.year <= 2200)
      .slice(0,30).map(r => ({year:r.year, eps:number(r.eps)})).sort((a,b) => b.year-a.year);
    const growth = {};
    for (const [group, keys] of Object.entries(growthKeys)) {
      growth[group] = {};
      for (const key of keys) growth[group][key] = number(input.growth?.[group]?.[key]);
    }
    if (!quarterly.length && !annual.length && !Object.values(input.ratios || {}).some(v => number(v) != null))
      throw new Error('Snapshot has no quarterly, annual or ratio data.');
    return {symbol, company:String(input.company || symbol).slice(0,120),
      statementType:['Consolidated','Standalone'].includes(input.statementType) ? input.statementType : '',
      asOf:String(input.asOf || '').slice(0,40), quarterly, annual, growth,
      ratios:{pe:number(input.ratios?.pe), roe:number(input.ratios?.roe)}};
  }
  function yoy(current, previous) {
    return current == null || previous == null || previous <= 0 ? null : 100 * (current / previous - 1);
  }
  function mount(doc) {
    const $ = id => doc.getElementById(id);
    if (!$('fundLoad')) return;
    const read = key => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
    const write = (key,value) => { try { localStorage.setItem(key,JSON.stringify(value)); return true; } catch { return false; } };
    let active = '', controller = null, request = 0;
    let endpoint = read('fund_endpoint_v1') || '';
    $('fundEndpoint').value = endpoint;
    const status = text => { $('fundStatus').textContent = text; };
    function selection() {
      const s = symbolOf($('fundSymbol').value);
      $('fundScreenerLink').hidden = !validSymbol(s);
      if (validSymbol(s)) $('fundScreenerLink').href = 'https://www.screener.in/company/' + encodeURIComponent(s) + '/consolidated/';
      return s;
    }
    const fmt = (n, suffix = '') => n == null ? '—' : n.toLocaleString('en-IN',{maximumFractionDigits:2}) + suffix;
    const pct = n => n == null ? '—' : (n > 0 ? '+' : '') + n.toFixed(1) + '%';
    function el(tag, text, cls) {
      const node = doc.createElement(tag);
      if (text != null) node.textContent = text;
      if (cls) node.className = cls;
      return node;
    }
    function tableRow(body, values) {
      const tr = el('tr');
      values.forEach(value => tr.append(el('td',value)));
      body.append(tr);
    }
    function render(data, source) {
      $('fundCompany').textContent = data.company + ' · ' + data.symbol;
      $('fundSource').textContent = source + (data.statementType ? ' · ' + data.statementType : '') + (data.asOf ? ' · ' + data.asOf : '');
      for (const id of ['fundQuarterly','fundAnnual','fundMetrics','fundGrowth']) $(id).replaceChildren();
      const periods = new Map(data.quarterly.map(r => [r.period,r]));
      for (const q of data.quarterly) {
        const prior = periods.get(String(Number(q.period.slice(0,4))-1) + q.period.slice(4));
        tableRow($('fundQuarterly'),[q.period,fmt(q.eps),pct(yoy(q.eps,prior?.eps)),fmt(q.sales),pct(yoy(q.sales,prior?.sales))]);
      }
      data.annual.forEach(a => tableRow($('fundAnnual'),[a.year,fmt(a.eps)]));
      const latest = data.annual[0], prior = latest && data.annual.find(a => a.year === latest.year-1);
      for (const [label,value] of [['EPS growth',pct(yoy(latest?.eps,prior?.eps))],
        ['P/E',fmt(data.ratios.pe)], ['Return on equity',fmt(data.ratios.roe,'%')]]) {
        const card = el('div',null,'fund-card');
        card.append(el('span',label,'fund-label'),el('strong',value));
        $('fundMetrics').append(card);
      }
      const titles = {sales:'Compounded sales growth',profit:'Compounded profit growth',
        price:'Stock price CAGR',roe:'Return on equity'};
      for (const [key,periods] of Object.entries(growthKeys)) {
        const card = el('section',null,'fund-card');
        card.append(el('h4',titles[key]));
        periods.forEach(p => {
          const row = el('div',null,'fund-growth-row');
          const label = p.endsWith('Y') ? p.slice(0,-1) + (p === '1Y' ? ' Year' : ' Years') : p === 'LastYear' ? 'Last year' : p;
          row.append(el('span',label),el('b',fmt(data.growth[key][p],'%')));
          card.append(row);
        });
        $('fundGrowth').append(card);
      }
      $('fundSnapshot').hidden = false;
      status('Snapshot loaded. Verify figures against the source filings.');
    }
    async function load() {
      const symbol = selection(), id = ++request;
      controller?.abort(); controller = null;
      $('fundSnapshot').hidden = true;
      if (!validSymbol(symbol)) { status('Enter a valid NSE symbol.'); return; }
      active = symbol;
      const worker = typeof CUSTOM_PROXY !== 'undefined' ? CUSTOM_PROXY : '';
      if (!endpoint && !worker) {
        const imported = read('fund_snapshot_v1_' + symbol);
        if (imported) {
          try { render(normalize(imported,symbol),'Imported snapshot'); return; } catch {}
        }
        status('Connect an authorized data feed or import JSON in Data source settings. You can also open Screener directly.');
        $('fundSettings').open = true; return;
      }
      const currentController = new AbortController();
      controller = currentController;
      const timer = setTimeout(() => currentController.abort(),15000);
      status('Loading ' + symbol + '…');
      try {
        const url = new URL(endpoint || worker);
        url.searchParams.set(endpoint ? 'symbol' : 'fundamentals',symbol);
        if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Invalid HTTPS endpoint');
        const response = await fetch(url, {signal:currentController.signal, credentials:'omit', redirect:'error'});
        if (!response.ok) throw new Error('Feed returned HTTP ' + response.status);
        const data = normalize(await response.json(),symbol);
        if (id === request) render(data,endpoint ? url.hostname : 'Screener.in');
      } catch (e) {
        if (id === request) status('Could not load fundamentals. ' + e.message + '. Check the deployed Worker or open Screener directly.');
      } finally { clearTimeout(timer); }
    }
    $('fundSymbol').addEventListener('input', () => {
      ++request; controller?.abort(); selection(); $('fundSnapshot').hidden = true;
    });
    $('fundSymbol').addEventListener('keydown', e => { if (e.key === 'Enter') load(); });
    $('fundLoad').addEventListener('click', load);
    $('fundSaveEndpoint').addEventListener('click', () => {
      const value = $('fundEndpoint').value.trim();
      if (value) {
        try {
          const url = new URL(value);
          if (url.protocol !== 'https:' || url.username || url.password) throw new Error();
        } catch { status('Enter a valid HTTPS endpoint without credentials.'); return; }
      }
      endpoint = value; write('fund_endpoint_v1',endpoint);
      status('Source saved. Select Load snapshot to continue.');
    });
    $('fundImport').addEventListener('change', async e => {
      const file = e.target.files[0]; if (!file) return;
      try {
        if (file.size > 1000000) throw new Error('Snapshot exceeds 1 MB.');
        const data = normalize(JSON.parse(await file.text()));
        ++request; controller?.abort();
        $('fundSymbol').value = data.symbol; selection();
        const saved = write('fund_snapshot_v1_' + data.symbol,data);
        render(data,saved ? 'Imported snapshot' : 'Imported for this session');
      } catch (err) { status('Import failed. ' + err.message); }
      e.target.value = '';
    });
    doc.addEventListener('stock-analyzed', e => {
      active = symbolOf(e.detail.symbol); $('fundSymbol').value = active; selection();
    });
    $('openFundamentals').addEventListener('click', () => {
      if (active) $('fundSymbol').value = active;
      doc.querySelector('.tab-btn[data-tab="fundamentals"]').click();
    });
    doc.querySelector('.tab-btn[data-tab="fundamentals"]').addEventListener('click', () => {
      if (active && !$('fundSymbol').value) $('fundSymbol').value = active;
      load();
    });
    selection();
  }
  return {symbolOf, validSymbol, normalize, yoy, mount};
});
