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
  function tone(value) {
    return !Number.isFinite(value) || value === 0 ? 'fund-neutral' :
      value > 0 ? 'fund-positive' : 'fund-negative';
  }
  function quarterLabel(period) {
    const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(period || '');
    if (!match) return period || '—';
    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    return months[Number(match[2])-1] + '-' + match[1].slice(-2);
  }
  function mount(doc) {
    const $ = id => doc.getElementById(id);
    if (!$('fundDialog')) return;
    let active = '', controller = null, request = 0;
    const status = text => { $('fundStatus').textContent = text; };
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
      values.forEach(value => tr.append(typeof value === 'object' && value !== null
        ? el('td',value.text,tone(value.number)) : el('td',value)));
      body.append(tr);
    }
    const datum = (number, text = fmt(number)) => ({number,text});
    function render(data, source) {
      $('fundCompany').textContent = data.company + ' · ' + data.symbol;
      $('fundSource').textContent = source + (data.statementType ? ' · ' + data.statementType : '') + (data.asOf ? ' · ' + data.asOf : '');
      for (const id of ['fundQuarterly','fundAnnual','fundMetrics','fundGrowth']) $(id).replaceChildren();
      const periods = new Map(data.quarterly.map(r => [r.period,r]));
      for (const q of data.quarterly) {
        const prior = periods.get(String(Number(q.period.slice(0,4))-1) + q.period.slice(4));
        const epsGrowth = yoy(q.eps,prior?.eps), salesGrowth = yoy(q.sales,prior?.sales);
        tableRow($('fundQuarterly'),[quarterLabel(q.period),datum(q.eps),datum(epsGrowth,pct(epsGrowth)),
          datum(q.sales),datum(salesGrowth,pct(salesGrowth))]);
      }
      data.annual.forEach(a => tableRow($('fundAnnual'),[a.year,datum(a.eps)]));
      const latest = data.annual[0], prior = latest && data.annual.find(a => a.year === latest.year-1);
      const epsGrowth = yoy(latest?.eps,prior?.eps);
      for (const [label,value,display] of [['EPS growth',epsGrowth,pct(epsGrowth)],
        ['P/E',data.ratios.pe,fmt(data.ratios.pe)], ['Return on equity',data.ratios.roe,fmt(data.ratios.roe,'%')]]) {
        const card = el('div',null,'fund-card');
        card.append(el('span',label,'fund-label'),el('strong',display,tone(value)));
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
          const value = data.growth[key][p];
          row.append(el('span',label),el('b',fmt(value,'%'),tone(value)));
          card.append(row);
        });
        $('fundGrowth').append(card);
      }
      $('fundSnapshot').hidden = false;
      status('');
    }
    async function load(symbol) {
      const id = ++request;
      controller?.abort(); controller = null;
      $('fundSnapshot').hidden = true;
      if (!validSymbol(symbol)) { status('Enter a valid NSE symbol.'); return; }
      $('fundScreenerLink').href = 'https://www.screener.in/company/' + encodeURIComponent(symbol) + '/consolidated/';
      const worker = globalThis.NSE_WORKER_URL || '';
      if (!worker) { status('The fundamentals Worker is not configured.'); return; }
      const currentController = new AbortController();
      controller = currentController;
      const timer = setTimeout(() => currentController.abort(),25000);
      status('Loading ' + symbol + '…');
      try {
        const url = new URL(worker);
        url.searchParams.set('fundamentals',symbol);
        if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Invalid HTTPS endpoint');
        const response = await fetch(url, {signal:currentController.signal, credentials:'omit', redirect:'error'});
        if (!response.ok) throw new Error('Feed returned HTTP ' + response.status);
        const data = normalize(await response.json(),symbol);
        if (id === request) render(data,'Screener.in');
      } catch (e) {
        if (id === request) status('Could not load fundamentals. ' + e.message + '. Check the deployed Worker or open Screener directly.');
      } finally { clearTimeout(timer); }
    }
    doc.addEventListener('stock-analyzed', e => {
      active = symbolOf(e.detail.symbol);
    });
    doc.addEventListener('stock-loading', () => { active = ''; });
    const dialog = $('fundDialog');
    $('openFundamentals').addEventListener('click', () => {
      if (!dialog.open) dialog.showModal();
      $('fundScreenerLink').hidden = !validSymbol(active);
      $('fundDialogTitle').textContent = active ? 'Fundamentals · ' + active : 'Fundamentals snapshot';
      if (active) load(active);
      else { $('fundSnapshot').hidden = true; status('Analyze a stock first to view its fundamentals.'); }
    });
    $('closeFundamentals').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', e => {
      if (e.target !== dialog) return;
      const r = dialog.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
    });
    dialog.addEventListener('close', () => {
      ++request; controller?.abort();
    });
  }
  return {symbolOf, validSymbol, normalize, yoy, tone, quarterLabel, mount};
});
