(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const read = (key, fallback) => {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
  };
  const write = (key, value) => {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
  };
  const watched = new Set(read('nse_watchlist_v1', []));
  const fields = ['resultSearch','baseFilter','deliveryFilter','mfFilter','mfSignalFilter','trendFilter','stageFilter','rsMin','volumeFilter','vcpFilter','qualityMin','qualityFilter','watchOnly'];
  let selected = null, requestId = 0, previewRows = null, lastResults = [], lastSignalResult = null;
  const cache = new Map();
  const notify = () => document.dispatchEvent(new Event('scan-filters-changed'));
  function theme(dark) {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    $('themeToggle').textContent = dark ? '☀ Light theme' : '◐ Dark theme';
    $('themeToggle').setAttribute('aria-pressed', String(dark));
    write('nse_theme', dark);
    document.dispatchEvent(new Event('dashboard-theme-changed'));
    draw();
  }
  $('themeToggle').addEventListener('click', () => theme(document.documentElement.dataset.theme !== 'dark'));

  function matches(r) {
    const query = $('resultSearch').value.trim().toUpperCase();
    const base = $('baseFilter').value, delivery = $('deliveryFilter').value;
    const trend = $('trendFilter').value;
    const stage = $('stageFilter').value;
    const volume = $('volumeFilter').value, vcp = $('vcpFilter').value;
    const vp = r.patterns?.volume, cp = r.patterns?.vcp;
    const volumeOK = !volume || (volume === 'confirmed'
      ? ['Confirmed Breakout','Strong Breakout'].includes(vp?.status) : vp?.status === volume);
    const vcpOK = !vcp || (vcp === 'ready' ? !!cp?.ready : cp?.score != null && cp.score >= Number(vcp));
    return (!query || r.symbol.includes(query)) && (!base || r.baseStatus === base)
      && (!delivery || (delivery === 'missing' ? r.deliveryPct == null : r.deliveryPct != null && r.deliveryPct >= Number(delivery)))
      && (!$('mfFilter').value || !!window.NSEMF?.matches(r.symbol, $('mfFilter').value))
      && (!$('mfSignalFilter').value || !!window.NSEMF?.matchesSignal(r.symbol, $('mfSignalFilter').value))
      && (!trend || r.ttCount >= Number(trend))
      && (!stage || (!!r.stage && (stage === 'unknown' ? r.stage.stage == null : r.stage.stage === Number(stage))))
      && (!Number($('rsMin').value) || (r.rsRating != null && r.rsRating >= Number($('rsMin').value)))
      && volumeOK && vcpOK
      && (!Number($('qualityMin').value) || (r.setup != null && r.setup.score >= Number($('qualityMin').value)))
      && (!$('qualityFilter').value || r.setup?.status === $('qualityFilter').value)
      && (!$('watchOnly').checked || watched.has(r.symbol));
  }
  function toggleWatch(sym) {
    if (watched.has(sym)) watched.delete(sym); else watched.add(sym);
    write('nse_watchlist_v1', [...watched]);
    renderWatchlist();
  }
  function update(all, visible) {
    lastResults = all;
    const valid = all.filter(r => !r.error);
    const min = Number($('scanThreshold').value) || 0;
    const stats = [
      ['Scanned', all.length], ['Qualified', valid.filter(r => r.finalScore >= min).length],
      ['Breakouts', valid.filter(r => r.baseStatus === 'Breakout').length],
      ['Highest score', valid.length ? Math.max(...valid.map(r => r.finalScore)) + '%' : '—']
    ];
    $('dashStats').innerHTML = stats.map(([k,v]) => '<div class="dash-stat"><span>' + k + '</span><strong>' + v + '</strong></div>').join('');
    const failed = all.length - valid.length;
    $('resultCount').textContent = visible.length + ' shown · ' + failed + ' failed';
    if (selected) {
      const r = all.find(item => item.symbol === selected);
      if (r && r !== lastSignalResult) signals(r);
    }
  }
  function signals(r) {
    lastSignalResult = r;
    $('previewSymbol').textContent = r.symbol + (r.price != null ? ' · ₹' + r.price.toFixed(2) : '');
    $('previewSignals').innerHTML = [
      ['Final score', r.finalScore + '%'], ['Trend Template', r.ttCount + '/8'],
      ['RS Rating', r.rsRating ?? 'Run full scan'],
      ['Weinstein stage', r.stage ? r.stage.label + (r.stage.phase ? ' · ' + r.stage.phase : '') : 'Rescan required'],
      ['Stage evidence', r.stage?.confidence == null ? '—' : r.stage.confidence + '/100' + (r.stage.provisional ? ' · Current week' : '')],
      ['Setup quality', r.setup ? r.setup.score + '/100 · ' + r.setup.status : 'Rescan required'],
      ['Base', r.baseStatus], ['Delivery', r.deliveryPct == null ? 'Unavailable' : r.deliveryPct.toFixed(1) + '%'],
      ['Volume breakout', r.patterns?.volume ? r.patterns.volume.status + ' · ' + (r.patterns.volume.score ?? '—') + '/100' : 'Rescan required'],
      ['RVOL', r.patterns?.volume?.rvol == null ? '—' : r.patterns.volume.rvol.toFixed(2) + 'x'],
      ['VCP', r.patterns?.vcp ? r.patterns.vcp.status + ' · ' + (r.patterns.vcp.score ?? '—') + '/100' : 'Rescan required'],
      ['VCP contractions', r.patterns?.vcp?.contractions?.map(c => c.depth.toFixed(1) + '%').join(' → ') || '—'],
      ['VCP pivot', r.patterns?.vcp?.pivot == null ? '—' : '₹' + r.patterns.vcp.pivot.toFixed(2)],
      ['Institutional', r.instPass + '/' + r.instAvailable], ['Bulk deal', r.bulkRecent ? (r.bulkSide || 'Yes') : '—'],
      ['Delivery data date', r.deliveryTradeDate || 'Unknown'],
      ['Scanned', r.ts ? new Date(r.ts).toLocaleString() : 'Unknown']
    ].map(([k,v]) => '<div class="preview-signal"><span>' + k + '</span><strong>' + v + '</strong></div>').join('');
    const panel = $('previewConditions');
    panel.replaceChildren();
    if (Array.isArray(r.conditions)) {
      const details = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = 'Checklist signals · ' + r.conditions.filter(c => c.met).length + '/' + r.conditions.length;
      details.append(summary);
      const labels = new Map(window.ScorecardApp.checklistData.map(item => [item.id, item.label]));
      r.conditions.forEach(c => {
        const row = document.createElement('div');
        row.className = 'condition-row';
        const state = document.createElement('span');
        state.className = c.met ? 'condition-pass' : 'condition-miss';
        state.textContent = c.met ? '✓' : '−';
        row.append(state, document.createTextNode(labels.get(c.id) || c.id));
        details.append(row);
      });
      panel.append(details);
    } else {
      panel.textContent = 'Run a new scan to see individual checklist signals.';
    }
  }
  function draw() {
    const canvas = $('previewChart');
    if (!canvas || !previewRows) return;
    const width = canvas.clientWidth || 280, height = 190, dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr; canvas.height = height * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr,dpr);
    const vals = previewRows.slice(-90).map(r => r.c);
    if (vals.length < 2) return;
    const min = Math.min(...vals), max = Math.max(...vals), range = max - min || 1;
    const left = 8, right = width - 65, top = 12, bottom = 164;
    const x = i => left + i * (right-left) / (vals.length-1);
    const y = v => bottom - (v-min) / range * (bottom-top);
    ctx.font = '10px Segoe UI, sans-serif';
    for (let i=0;i<=3;i++) {
      const v = min + range*i/3, yy = y(v);
      ctx.strokeStyle = '#879ab444'; ctx.beginPath(); ctx.moveTo(left,yy); ctx.lineTo(right,yy); ctx.stroke();
      ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--muted').trim() || '#60728b';
      ctx.fillText(v.toFixed(1),right+4,yy+3);
    }
    ctx.beginPath(); vals.forEach((v,i) => i ? ctx.lineTo(x(i),y(v)) : ctx.moveTo(x(i),y(v)));
    ctx.strokeStyle = vals.at(-1) >= vals[0] ? '#16a37a' : '#e05b63'; ctx.lineWidth = 2; ctx.stroke();
  }
  async function select(sym, all, retry = false) {
    if (selected === sym && !retry) return;
    selected = sym; previewRows = null;
    const id = ++requestId, r = all.find(item => item.symbol === sym);
    if (r) signals(r);
    $('openStock').disabled = false;
    $('retryPreview').hidden = true;
    $('previewChart').getContext('2d').clearRect(0,0,$('previewChart').width,$('previewChart').height);
    $('previewStatus').textContent = 'Loading recent closing prices…';
    try {
      const rows = cache.get(sym) || (await window.ScorecardApp.loadDaily(sym.includes('.') ? sym : sym + '.NS')).rows;
      cache.set(sym, rows);
      if (id !== requestId) return;
      previewRows = rows;
      $('previewStatus').textContent = 'Last 90 daily closes · ' + new Date(rows.at(-1).t).toLocaleDateString();
      draw();
    } catch {
      if (id === requestId) {
        $('previewStatus').textContent = 'Chart data unavailable.';
        $('retryPreview').hidden = false;
      }
    }
  }
  $('retryPreview').addEventListener('click', () => { if (selected) select(selected, lastResults, true); });
  function openAnalysis(sym) {
    document.querySelector('.tab-btn[data-tab="chart"]').click();
    $('symbolInput').value = sym;
    window.ScorecardApp.searchStock(sym);
  }
  function renderWatchlist() {
    $('watchCount').textContent = String(watched.size);
    const container = $('watchItems');
    container.replaceChildren();
    if (!watched.size) {
      container.textContent = 'Add a symbol here or star a scanner result.';
      return;
    }
    [...watched].sort().forEach(sym => {
      const row = document.createElement('div');
      row.className = 'watch-row';
      const open = document.createElement('button');
      open.className = 'dash-button'; open.textContent = sym;
      open.addEventListener('click', () => {
        const result = lastResults.find(r => r.symbol === sym && !r.error);
        if (result) { select(sym, lastResults); notify(); }
        else openAnalysis(sym);
      });
      const remove = document.createElement('button');
      remove.className = 'dash-button'; remove.textContent = 'Remove';
      remove.setAttribute('aria-label', 'Remove ' + sym + ' from watchlist');
      remove.addEventListener('click', () => { toggleWatch(sym); notify(); });
      row.append(open, remove); container.append(row);
    });
  }
  function addWatch() {
    const sym = $('watchSymbol').value.trim().toUpperCase().replace(/\.NS$/, '');
    if (!/^[A-Z0-9&-]{1,20}$/.test(sym)) {
      $('watchMessage').textContent = 'Enter a valid NSE symbol.'; return;
    }
    if (!watched.has(sym)) toggleWatch(sym);
    $('watchSymbol').value = '';
    $('watchMessage').textContent = sym + ' is on your watchlist.';
    notify();
  }
  $('watchAdd').addEventListener('click', addWatch);
  $('watchSymbol').addEventListener('keydown', e => { if (e.key === 'Enter') addWatch(); });
  renderWatchlist();
  $('openStock').addEventListener('click', () => {
    if (!selected) return;
    openAnalysis(selected);
  });
  const presets = {
    breakout: {baseFilter:'Breakout'}, base: {baseFilter:'Base'},
    delivery: {deliveryFilter:'70'}, watch: {watchOnly:true},
    volume: {volumeFilter:'confirmed'}, vcp: {vcpFilter:'ready'},
    strong: {qualityMin:'80', qualityFilter:'Strong setup'}
  };
  const saved = read('nse_filter_presets_v1', {});
  function snapshot() {
    return Object.fromEntries([...fields,'scanThreshold'].map(id => [id, id === 'watchOnly' ? $(id).checked : $(id).value]));
  }
  function apply(values) {
    fields.forEach(id => {
      if (id === 'watchOnly') $(id).checked = !!values[id];
      else $(id).value = values[id] || '';
    });
    if (values.scanThreshold != null) $('scanThreshold').value = values.scanThreshold;
  }
  function addPresets() {
    const select = $('filterPreset');
    select.querySelectorAll('[data-saved]').forEach(o => o.remove());
    Object.keys(saved).forEach(name => {
      const o = document.createElement('option'); o.value = 'saved:' + name; o.textContent = name; o.dataset.saved = '1'; select.append(o);
    });
  }
  addPresets();
  $('filterPreset').addEventListener('change', e => {
    const val = e.target.value;
    apply(val.startsWith('saved:') ? (saved[val.slice(6)] || {}) : (presets[val] || {})); notify();
  });
  fields.forEach(id => $(id).addEventListener(id === 'resultSearch' ? 'input' : 'change', () => {
    $('filterPreset').value = ''; notify();
  }));
  $('scanThreshold').addEventListener('input', () => { $('filterPreset').value = ''; });
  $('resetFilters').addEventListener('click', () => {
    apply({scanThreshold:0, qualityMin:0}); $('filterPreset').value = ''; notify();
  });
  $('savePreset').addEventListener('click', () => {
    const name = $('presetName').value.trim().slice(0,40);
    if (!name) { $('presetName').focus(); return; }
    Object.defineProperty(saved, name, {value:snapshot(), enumerable:true, configurable:true, writable:true});
    write('nse_filter_presets_v1', saved); addPresets();
    $('filterPreset').value = 'saved:' + name; $('presetName').value = '';
  });
  $('compactToggle').addEventListener('click', () => {
    const compact = document.body.classList.toggle('compact-results');
    $('compactToggle').setAttribute('aria-pressed', String(compact)); write('nse_compact', compact);
  });
  document.body.classList.toggle('compact-results', !!read('nse_compact', false));
  $('compactToggle').setAttribute('aria-pressed', String(document.body.classList.contains('compact-results')));
  const overlay = document.querySelector('#ovEMA10').closest('.chart-controls');
  if (overlay) {
    const details = document.createElement('details'), summary = document.createElement('summary');
    details.className = 'overlay-details'; summary.textContent = 'Chart overlays';
    overlay.before(details); details.append(summary, overlay);
  }
  const tabs = [...document.querySelectorAll('.tab-btn[data-tab]')];
  document.querySelector('.tab-nav').setAttribute('role', 'tablist');
  function syncTabs() {
    tabs.forEach(tab => {
      const name = tab.dataset.tab, active = tab.classList.contains('active');
      tab.id = 'nav-' + name;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String(active));
      tab.setAttribute('aria-controls', 'tab-' + name);
      tab.tabIndex = active ? 0 : -1;
      const panel = $('tab-' + name);
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', tab.id);
    });
  }
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', syncTabs);
    tab.addEventListener('keydown', e => {
      let next;
      if (e.key === 'ArrowRight') next = (i + 1) % tabs.length;
      else if (e.key === 'ArrowLeft') next = (i + tabs.length - 1) % tabs.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = tabs.length - 1;
      else return;
      e.preventDefault(); tabs[next].click(); tabs[next].focus();
    });
  });
  syncTabs();
  const scanTable = document.getElementById('scanTable');
  const scanWrap = document.getElementById('scanTableWrap');
  const scanHeaders = scanTable?.tHead?.rows?.[0]?.cells;
  if (scanWrap?.style && scanHeaders?.length >= 3) {
    const updateFrozenColumns = () => {
      const starWidth = scanHeaders[0].getBoundingClientRect().width;
      const symbolWidth = scanHeaders[1].getBoundingClientRect().width;
      if (starWidth && symbolWidth) {
        scanWrap.style.setProperty('--scan-star-width', starWidth + 'px');
        scanWrap.style.setProperty('--scan-symbol-width', symbolWidth + 'px');
      }
    };
    updateFrozenColumns();
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(updateFrozenColumns);
      observer.observe(scanHeaders[0]);
      observer.observe(scanHeaders[1]);
    }
    window.addEventListener('resize', updateFrozenColumns);
    tabs.forEach(tab => tab.addEventListener('click', updateFrozenColumns));
  }
  window.addEventListener('resize', draw);
  theme(!!read('nse_theme', false));
  window.ScanDashboard = {matches, toggleWatch, isWatched: s => watched.has(s), update, select, openAnalysis, get selected() { return selected; }};
})();
