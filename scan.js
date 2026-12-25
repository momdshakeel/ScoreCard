(function () {
  "use strict";

  const app = window.ScorecardApp;
  if (!app) { console.error("ScorecardApp not ready"); return; }

  const $ = id => document.getElementById(id);
  const tbody = document.querySelector('#scanTable tbody');

  const FALLBACK = ["RELIANCE","TCS","HDFCBANK","ICICIBANK","INFY","SBIN","BHARTIARTL","ITC","LT",
    "KOTAKBANK","AXISBANK","HINDUNILVR","BAJFINANCE","ASIANPAINT","MARUTI","TITAN","SUNPHARMA",
    "WIPRO","TATAMOTORS","TATASTEEL","ADANIENT","POWERGRID","NTPC","ONGC","COALINDIA","HCLTECH",
    "TECHM","ULTRACEMCO","JSWSTEEL","GRASIM","DRREDDY","CIPLA","DIVISLAB","NESTLEIND","BRITANNIA",
    "EICHERMOT","HEROMOTOCO","BAJAJ-AUTO","INDUSINDBK","SBILIFE","HDFCLIFE","TATACONSUM","BPCL",
    "IOC","GAIL","VEDL","HINDALCO","DLF","ZOMATO","PIDILITIND","SIEMENS","ABB","BOSCHLTD","DMART"];

  const BASE_RANK = { "Breakout": 4, "Base": 3, "Weak BO": 2, "—": 1 };
  // Fixed multi-timeframe EMA cross panel. Lookbacks cap "Aged" so a stale
  // fast cross from months ago is not reported as a fresh signal.
  const EMA_PAIRS = [
    { fast: 10, slow: 20, lookback: 60, alwaysAlign: false },
    { fast: 20, slow: 50, lookback: 120, alwaysAlign: false },
    { fast: 50, slow: 200, lookback: 300, alwaysAlign: true }
  ];
  const SORT_KEYS = {
    symbol:   r => (r.symbol || "").toUpperCase(),
    price:    r => (r.price != null ? r.price : -Infinity),
    basic:    r => (r.basicPercent != null ? r.basicPercent : -1),
    weighted: r => (r.weighted != null ? r.weighted : -1),
    final:    r => (r.finalScore != null ? r.finalScore : -1),
    quality:  r => (r.setup != null ? r.setup.score : -1),
    tt:       r => (r.ttCount != null ? r.ttCount : -1),
    rs:       r => r.rsRating ?? -1,
    stage:    r => r.stage?.stage ?? -1,
    base:     r => (BASE_RANK[r.baseStatus] || 0),
    volume:   r => r.patterns?.volume?.score ?? -1,
    vcp:      r => r.patterns?.vcp?.score ?? -1,
    delivery: r => (r.deliveryPct != null ? r.deliveryPct : -1),
    mf:       r => { const m = window.NSEMF.get(r.symbol); return m?.change3mPct ?? (m?.baseline3mQty === 0 && m?.currentQty > 0 ? Infinity : -Infinity); },
    mfSignal: r => window.NSEMF.get(r.symbol)?.accumulation?.score ?? -1,
    bulk:     r => (r.bulkRecent ? 100 : 0),
    inst:     r => (r.instPass != null ? r.instPass : -1)
  };

  let symbols = [];
  let symbolSource = '';
  let results = [];
  let scanning = false;
  let stopRequested = false;

  let sortCol = "quality";
  let sortDir = "desc";

  function filteredResults() {
    const min = Number($("scanThreshold").value) || 0;
    return results.filter(r => !r.error && r.finalScore >= min && window.ScanDashboard.matches(r));
  }

  async function loadSymbols() {
    const candidates = ["nse_total.json", "nse500.json"];
    for (const file of candidates) {
      try {
        const res = await fetch(file, { cache: "no-store" });
        if (!res.ok) throw new Error("HTTP " + res.status);
        const arr = await res.json();
        if (Array.isArray(arr) && arr.length > 20) {
          return { list: arr.map(s => String(s).toUpperCase()), source: file, warning: false };
        }
      } catch (e) { /* try next */ }
    }
    return { list: FALLBACK.slice(), source: "fallback list", warning: true };
  }

  function computeScore(auto) {
    const items = app.checklistData;
    const weights = app.weightMap;
    let totalW = 0, earnedW = 0, checked = 0;
    for (const it of items) {
      const w = weights[it.weight] || 7;
      totalW += w;
      if (auto[it.id]) { earnedW += w; checked++; }
    }
    const basicPercent = items.length ? Math.round((checked / items.length) * 100) : 0;
    const weighted = totalW ? Math.round((earnedW / totalW) * 100) : 0;

    const ids = items.filter(it => auto[it.id]).map(it => it.id);
    const has = id => ids.includes(id);

    let bonus = 0;
    const mc = ["a5","a6","a7"].filter(has).length;
    if (mc >= 2) bonus += 3;
    if (mc === 3) bonus += 5;
    const mac = ["a7","a8","a9"].filter(has).length;
    if (mac >= 2) bonus += 3;
    if (mac === 3) bonus += 5;
    const atrC = ["b1","b2","b3"].filter(has).length;
    if (atrC === 3) bonus += 5; else if (atrC >= 2) bonus += 3;
    const wein = ["c1","c2","c3"].filter(has).length;
    if (wein === 3) bonus += 5; else if (wein >= 2) bonus += 3;
    const trend = ["a1","a10","a2"].filter(has).length;
    if (trend === 3) bonus += 5; else if (trend >= 2) bonus += 3;
    bonus = Math.min(bonus, 20);

    let contradictions = 0;
    if (has("a5") && !has("a6")) contradictions++;
    if (has("a7") && !has("a8")) contradictions++;
    if (has("b1") && has("b2") && !has("b3")) contradictions++;

    const finalScore = Math.min(Math.max(weighted + bonus - contradictions * 5, 0), 100);
    return { basicPercent, weighted, bonus, contradictions, finalScore };
  }

  function setProgress(done, total, text) {
    const pct = total ? Math.round((done / total) * 100) : 0;
    const fill = $("scanProgressFill");
    if (fill) fill.style.width = pct + "%";
    $("scanProgress").setAttribute("aria-valuenow", String(pct));
    const st = $("scanStatus");
    if (st) st.textContent = text || "";
  }

  function updateSortIndicators() {
    document.querySelectorAll('#scanTable thead th[data-sort]').forEach(th => {
      const col = th.dataset.sort;
      const arrow = th.querySelector('.sort-arrow');
      th.classList.toggle('sort-active', col === sortCol);
      th.setAttribute('aria-sort', col === sortCol ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none');
      if (arrow) arrow.textContent = (col === sortCol) ? (sortDir === 'asc' ? '▲' : '▼') : '↕';
    });
  }

  function patternCell(pattern, kind) {
    if (!pattern || pattern.score == null) return '<span class="pattern-cell">—</span>';
    const labels = kind === 'volume'
      ? {'Strong Breakout':'Strong', 'Confirmed Breakout':'Confirmed', 'Weak Breakout':'Weak',
         'Failed Breakout':'Failed', 'No Breakout':'None'}
      : {'VCP Ready':'Ready', 'Contracting':'Contracting', 'No VCP':'None'};
    const tone = ['Strong Breakout','Confirmed Breakout','VCP Ready'].includes(pattern.status) ? 'pass'
      : ['Weak Breakout','Contracting'].includes(pattern.status) ? 'caution'
      : pattern.status === 'Failed Breakout' ? 'fail' : 'na';
    const label = labels[pattern.status] || '—';
    const score = Number.isFinite(pattern.score) ? pattern.score : '—';
    return `<span class="pattern-cell"><b>${score}/100</b><small class="pattern-tag ${tone}">${label}</small></span>`;
  }

  function emaSeries(closes, period) {
    const out = new Array(closes.length).fill(null);
    if (closes.length < period) return out;
    const k = 2 / (period + 1);
    let sum = 0;
    for (let i = 0; i < period; i++) sum += closes[i];
    let ema = sum / period;
    out[period - 1] = ema;
    for (let i = period; i < closes.length; i++) {
      ema = closes[i] * k + ema * (1 - k);
      out[i] = ema;
    }
    return out;
  }

  function emaCrossDate(ts) {
    return new Date(ts).toLocaleDateString('en-GB', {
      timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric'
    });
  }

  function computeEmaCross(rows) {
    if (!Array.isArray(rows) || rows.length < 21) return null;
    const closes = rows.map(r => r.c);
    if (closes.some(v => !Number.isFinite(v))) return null;
    const last = rows.length - 1;
    return EMA_PAIRS.map(pair => {
      const fast = emaSeries(closes, pair.fast);
      const slow = emaSeries(closes, pair.slow);
      const align = fast[last] != null && slow[last] != null
        ? (fast[last] >= slow[last] ? 'up' : 'down') : null;
      let crossIdx = -1, dir = null;
      for (let i = last; i >= 1; i--) {
        if (fast[i] == null || slow[i] == null || fast[i-1] == null || slow[i-1] == null) break;
        const cur = fast[i] - slow[i], prev = fast[i-1] - slow[i-1];
        if (prev <= 0 && cur > 0) { crossIdx = i; dir = 'up'; break; }
        if (prev >= 0 && cur < 0) { crossIdx = i; dir = 'down'; break; }
      }
      const age = crossIdx >= 0 ? last - crossIdx : null;
      const inLookback = age != null && age <= pair.lookback;
      return {
        dir: inLookback ? dir : null,
        bucket: inLookback ? (age <= 5 ? 'Fresh' : age <= 20 ? 'Recent' : 'Aged') : null,
        age: inLookback ? age : null,
        date: inLookback && rows[crossIdx]?.t != null ? emaCrossDate(rows[crossIdx].t) : null,
        align
      };
    });
  }

  function escAttr(s) {
    return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  }

  function emaCrossCell(entries) {
    if (!Array.isArray(entries) || entries.length !== EMA_PAIRS.length) {
      return '<span class="ema-cross" title="Run a scan to compute EMA crosses">Rescan</span>';
    }
    const lines = [], tips = [];
    let allUp = true, allDown = true;
    entries.forEach((e, i) => {
      const p = EMA_PAIRS[i], label = p.fast + '/' + p.slow, info = e || {};
      const dir = info.dir || (p.alwaysAlign ? info.align : null);
      const hasCross = !!info.bucket;
      const arrow = dir === 'up' ? '↑' : dir === 'down' ? '↓' : '—';
      const tone = hasCross ? (info.dir === 'up' ? 'up' : 'down')
        : (p.alwaysAlign && info.align ? 'align-' + info.align : 'none');
      const tag = hasCross ? info.bucket : '—';
      lines.push(`<span class="ema-line ${tone}"><span class="ema-pair">${label}</span><span class="ema-arrow">${arrow}</span><span class="ema-tag">${tag}</span></span>`);
      if (hasCross) {
        tips.push(`${label}: ${info.dir === 'up' ? '↑ Bullish' : '↓ Bearish'} cross ${info.date || '—'} (${info.age} candle${info.age === 1 ? '' : 's'} ago) · ${info.bucket}`);
      } else if (p.alwaysAlign && info.align) {
        tips.push(`${label}: ${info.align === 'up' ? '↑ 50 EMA > 200 EMA (primary uptrend)' : '↓ 50 EMA < 200 EMA (primary downtrend)'} · no cross in ${p.lookback} candles`);
      } else {
        tips.push(`${label}: no cross in ${p.lookback} candles`);
      }
      if (dir !== 'up') allUp = false;
      if (dir !== 'down') allDown = false;
    });
    const conf = allUp ? ' ema-bull' : allDown ? ' ema-bear' : '';
    return `<span class="ema-cross${conf}" title="${tips.map(escAttr).join('&#10;')}">${lines.join('')}</span>`;
  }

  function emaCrossText(entries) {
    if (!Array.isArray(entries) || entries.length !== EMA_PAIRS.length) return '';
    return entries.map((e, i) => {
      const p = EMA_PAIRS[i], info = e || {};
      const dir = info.dir || (p.alwaysAlign ? info.align : null);
      const arrow = dir === 'up' ? '↑' : dir === 'down' ? '↓' : '—';
      const tag = info.bucket ? ' ' + info.bucket : '';
      return `${p.fast}/${p.slow}:${arrow}${tag}`;
    }).join(' | ');
  }

  function renderTable() {
    if (!tbody) return;
    const focusedRow = document.activeElement && document.activeElement.closest('#scanTable tbody tr[data-sym]');
    const focusedSymbol = focusedRow && focusedRow.dataset.sym;
    const focusStar = focusedRow && document.activeElement.classList.contains('star-btn');
    const keyFn = SORT_KEYS[sortCol] || SORT_KEYS.final;

    const list = filteredResults()
      .sort((a, b) => {
        const ka = keyFn(a), kb = keyFn(b);
        if (typeof ka === 'string' || typeof kb === 'string') {
          const sa = String(ka || '').toUpperCase();
          const sb = String(kb || '').toUpperCase();
          return sortDir === 'asc' ? sa.localeCompare(sb) : sb.localeCompare(sa);
        }
        if (ka === kb && sortCol === 'quality') return (b.finalScore || 0) - (a.finalScore || 0);
        return sortDir === 'asc' ? ka - kb : kb - ka;
      });

    tbody.innerHTML = list.map(r => {
      const cls = r.finalScore >= 80 ? "good" : (r.finalScore >= 60 ? "mid" : "bad");
      const delTxt = (r.deliveryPct != null) ? r.deliveryPct.toFixed(1) + "%" : "—";
      const delCls = (r.deliveryPct != null && r.deliveryPct >= 50) ? "good" : "";
      const delCell = (r.deliveryPct != null)
        ? `<span class="badge ${delCls}">${delTxt}</span>`
        : `<span>—</span>`;
      const bulkCell = r.bulkRecent
        ? `<span class="badge good">${r.bulkSide ? r.bulkSide : 'YES'}</span>`
        : `<span>—</span>`;
      const mf = window.NSEMF.get(r.symbol);
      const mfTone = !mf ? '' : mf.delta3m > 0 ? 'good' : mf.delta3m < 0 ? 'bad' : '';
      const mfCell = `<span class="badge ${mfTone}" title="Reported share quantity change over 3 months; unadjusted for corporate actions">${window.NSEMF.label(mf)}</span>`;
            const signal = mf?.accumulation;
      const signalTone = signal?.status === 'Broad accumulation' ? 'good' : signal?.status === 'Distribution' ? 'bad' : '';
      const signalInner = signal ? `<span class="pattern-cell" title="${signal.status} - ${signal.participatingSchemes} schemes - ${signal.participatingAmcs} AMCs - ${signal.flaggedSchemes} large jumps excluded"><b>${window.NSEMF.signalLabel(mf)}</b><small class="pattern-tag ${signalTone === 'good' ? 'pass' : signalTone === 'bad' ? 'fail' : 'na'}">${signal.status}</small></span>` : '<span class="muted-dash">—</span>';
      const signalCell = `<button type="button" class="mf-signal-btn" data-mf-symbol="${r.symbol}" aria-label="View MF holdings for ${r.symbol}">${signalInner}</button>`;
      return `<tr data-sym="${r.symbol}" class="${window.ScanDashboard.selected === r.symbol ? 'selected-result' : ''}">
        <td><button class="star-btn" type="button" aria-label="Toggle watchlist for ${r.symbol}" aria-pressed="${window.ScanDashboard.isWatched(r.symbol)}">${window.ScanDashboard.isWatched(r.symbol) ? '★' : '☆'}</button></td>
        <td class="sym"><button class="symbol-link" type="button" aria-label="Open chart for ${r.symbol}">${r.symbol}</button></td>
        <td>₹${r.price != null ? r.price.toFixed(2) : "—"}</td>
        <td>${r.basicPercent}%</td>
        <td>${r.weighted}%</td>
        <td><span class="score-meter ${cls}" style="--score:${r.finalScore}%"><span>${r.finalScore}%</span></span></td>
        <td><span class="pattern-cell"><b>${r.setup ? r.setup.score + '/100' : '—'}</b><small class="pattern-tag ${r.setup?.status === 'Strong setup' ? 'pass' : r.setup?.status === 'Filtered out' ? 'fail' : 'na'}">${r.setup?.status || 'Rescan'}</small></span></td>
        <td>${r.ttCount}/8</td>
        <td><span class="stage-badge stage-${r.rsRating == null ? 'unknown' : r.rsRating >= 80 ? 2 : r.rsRating < 50 ? 4 : 1}">${r.rsRating ?? '—'}</span></td>
        <td>${r.stage ? `<span class="stage-badge stage-${r.stage.stage || 'unknown'}" title="Evidence score: ${r.stage.confidence ?? '—'}/100">${r.stage.label}</span><small class="stage-detail">${r.stage.phase || 'Unclassified'}${r.stage.volumeConfirmed ? ' · Vol ✓' : ''}${r.stage.provisional ? ' · Partial week' : ''}</small>` : '<span class="stage-badge stage-unknown">Rescan</span>'}</td>
        <td>${r.baseStatus === 'Breakout' && r.breakoutAge != null && r.breakoutAge <= 5
          ? '<span class="inst-badge pass">Fresh BO</span>' : r.baseStatus}</td>
        <td>${emaCrossCell(r.emaCross)}</td>
        <td>${patternCell(r.patterns?.volume, 'volume')}</td>
        <td>${patternCell(r.patterns?.vcp, 'vcp')}</td>
        <td>${delCell}</td>
        <td>${mfCell}</td>
        <td>${signalCell}</td>
        <td>${bulkCell}</td>
        <td>${r.instPass != null ? r.instPass : "—"}/${r.instAvailable != null ? r.instAvailable : 5}</td>
      </tr>`;
    }).join("") || `<tr><td colspan="19" style="text-align:center;padding:18px;">No stocks match the current filters.</td></tr>`;

    window.ScanDashboard.update(results, list);

    tbody.querySelectorAll("tr[data-sym]").forEach(tr => {
      tr.tabIndex = 0;
      tr.addEventListener("keydown", e => {
        if (e.target === tr && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault(); window.ScanDashboard.select(tr.dataset.sym, results);
        }
      });
      tr.querySelector('.star-btn').addEventListener('click', e => {
        e.stopPropagation(); window.ScanDashboard.toggleWatch(tr.dataset.sym); renderTable();
      });
      tr.querySelector('.symbol-link').addEventListener('click', e => {
        e.stopPropagation(); window.ScanDashboard.openAnalysis(tr.dataset.sym);
      });
      tr.addEventListener("click", (e) => {
        if (e.target.closest('.mf-signal-btn')) return;
        window.ScanDashboard.select(tr.dataset.sym, results); renderTable();
      });
    });

    if (focusedSymbol) {
      const row = Array.from(tbody.querySelectorAll('tr[data-sym]')).find(tr => tr.dataset.sym === focusedSymbol);
      if (row) (focusStar ? row.querySelector('.star-btn') : row).focus({preventScroll:true});
    }
    updateSortIndicators();
  }

  function saveResults() {
    try {
      localStorage.setItem("nse_total_scan_v1", JSON.stringify({ ts: Date.now(), results }));
    } catch (e) { /* quota */ }
  }

  function loadSaved() {
    try {
      const raw = localStorage.getItem("nse_total_scan_v1");
      if (!raw) return;
      const obj = JSON.parse(raw);
      if (obj && Array.isArray(obj.results)) {
        results = obj.results.map(r => r.setup && !r.setup.components?.some(c => c.key === 'mf')
          ? {...r, setup:null} : r);
        refreshMF();
        renderTable();
        const st = $("scanStatus");
        if (st) st.textContent = "Loaded saved scan from " + new Date(obj.ts).toLocaleString();
      }
    } catch (e) { /* ignore */ }
  }

  function refreshMF() {
    for (const r of results) {
      if (r.setup) r.setup = window.NSEScoring.withMF(r.setup, window.NSEMF.getScoringSignal(r.symbol));
    }
  }

  function exportCSV() {
    const keyFn = SORT_KEYS[sortCol] || SORT_KEYS.final;
    const rows = [["Symbol","Price","Basic %","Weighted %","Final %","Setup score","Setup rating","Trend Template","RS Rating","RS weighted return %","Weinstein stage","Stage phase","Stage confidence","Stage volume confirmed","Base","EMA Cross (10/20 | 20/50 | 50/200)","Volume BO score","Volume BO status","RVOL","VCP score","VCP status","VCP pivot","VCP contractions %","Delivery %","MF 1M %","MF 3M %","MF 3M quantity change","MF signal score","MF signal status","Bulk Deal","Institutional"]];
    filteredResults()
      .sort((a, b) => {
        const ka = keyFn(a), kb = keyFn(b);
        if (typeof ka === 'string' || typeof kb === 'string') {
          const sa = String(ka || '').toUpperCase();
          const sb = String(kb || '').toUpperCase();
          return sortDir === 'asc' ? sa.localeCompare(sb) : sb.localeCompare(sa);
        }
        return sortDir === 'asc' ? ka - kb : kb - ka;
      })
      .forEach(r => rows.push([
        r.symbol,
        r.price != null ? r.price.toFixed(2) : "",
        r.basicPercent, r.weighted, r.finalScore,
        r.setup?.score ?? "", r.setup?.status ?? "",
        r.ttCount + "/8", r.rsRating ?? "", r.rsRaw == null ? "" : (100*r.rsRaw.value).toFixed(2), r.stage?.label ?? "", r.stage?.phase ?? "", r.stage?.confidence ?? "",
        r.stage ? String(r.stage.volumeConfirmed) : "", r.baseStatus, emaCrossText(r.emaCross),
        r.patterns?.volume?.score ?? "", r.patterns?.volume?.status ?? "",
        r.patterns?.volume?.rvol?.toFixed(2) ?? "", r.patterns?.vcp?.score ?? "",
        r.patterns?.vcp?.status ?? "", r.patterns?.vcp?.pivot?.toFixed(2) ?? "",
        r.patterns?.vcp?.contractions?.map(c => c.depth.toFixed(1)).join(" > ") ?? "",
        r.deliveryPct != null ? r.deliveryPct.toFixed(1) : "",
        window.NSEMF.get(r.symbol)?.change1mPct ?? "", window.NSEMF.get(r.symbol)?.change3mPct ?? "",
        window.NSEMF.get(r.symbol)?.delta3m ?? "",
        window.NSEMF.get(r.symbol)?.accumulation?.score ?? "", window.NSEMF.get(r.symbol)?.accumulation?.status ?? "",
        r.bulkRecent ? (r.bulkSide || "YES") : "",
        (r.instPass != null ? r.instPass : "") + "/" + (r.instAvailable != null ? r.instAvailable : 5)
      ]));
    const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `nse_total_scan_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  async function runScan() {
    if (scanning) return;
    const startBtn = $("scanStartBtn");
    const stopBtn = $("scanStopBtn");
    scanning = true;
    stopRequested = false;
    startBtn.disabled = true;
    stopBtn.disabled = false;
    results = [];
    tbody.innerHTML = "";
    setProgress(0, 0, "Loading symbol list...");

    if (!symbols.length) {
      const loaded = await loadSymbols();
      symbols = loaded.list;
      symbolSource = loaded.source;
      if (loaded.warning) {
        console.warn("nse_total.json / nse500.json not found — using fallback list of " + symbols.length);
      }
    }

    const total = symbols.length;
    setProgress(0, total, `Scanning ${total} symbols...`);

    const started = Date.now();
    let done = 0, ok = 0, fail = 0, index = 0;
    function updateTiming() {
      const seconds = Math.floor((Date.now() - started) / 1000);
      const remaining = done ? Math.ceil(seconds * (total - done) / done) : null;
      $("scanTiming").textContent = `Elapsed ${Math.floor(seconds / 60)}m ${seconds % 60}s · ${total - done} remaining` +
        (remaining != null && done < total ? ` · ~${Math.ceil(remaining / 60)} min estimated` : "");
    }
    updateTiming();
    const timingTimer = setInterval(updateTiming, 1000);
    await app.ensureDeliveryData();
    const benchRows = await app.getBenchmarkRows();
    const bench = benchRows ? benchRows.map(r => r.c) : null;

    const concurrency = 3;

    async function worker() {
      while (!stopRequested) {
        const i = index++;
        if (i >= symbols.length) break;
        const sym = symbols[i];
        const ysym = sym.includes(".") ? sym : sym + ".NS";
        try {
          const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 15000));
          const data = await Promise.race([app.loadDaily(ysym), timeout]);
          const analysis = app.analyze(data.rows);
          const baseInfo = app.detectBase(data.rows, bench, benchRows);
          const sc = computeScore(analysis.auto);
          const patterns = window.NSEPatterns.analyzePatterns(data.rows, baseInfo);
          const setup = window.NSEScoring.withMF(
            window.NSEScoring.scoreSetup(data.rows, analysis, baseInfo, patterns, benchRows, analysis.stage, null),
            window.NSEMF.getScoringSignal(sym));
          const delInfo = (baseInfo.institutional && baseInfo.institutional.delivery)
            ? baseInfo.institutional.delivery
            : (typeof app.getDeliveryInfo === 'function' ? app.getDeliveryInfo(sym) : null);
          results.push({
            symbol: sym,
            price: analysis.metrics.price,
            ...sc,
            patterns, setup, stage:analysis.stage, rsRaw:window.NSERS.rawScore(data.rows), rsRating:null,
            conditions: app.checklistData.map(it => ({id: it.id, met: !!analysis.auto[it.id]})),
            ttCount: baseInfo.ttDetails ? baseInfo.ttDetails.count : 0,
            baseStatus: baseInfo.active ? "Base" : (baseInfo.lastBreakout ? (baseInfo.lastBreakout.vol ? "Breakout" : "Weak BO") : "—"),
            breakoutAge: baseInfo.lastBreakout ? data.rows.length - 1 - baseInfo.lastBreakout.bar : null,
            emaCross: computeEmaCross(data.rows),
            deliveryPct: delInfo && delInfo.deliveryPct != null ? delInfo.deliveryPct : null,
            deliveryTradeDate: delInfo && delInfo.tradeDate ? delInfo.tradeDate : null,
            bulkRecent: !!(delInfo && delInfo.bulkRecent),
            bulkSide: (delInfo && delInfo.bulk && delInfo.bulk.side) ? delInfo.bulk.side : null,
            instPass: baseInfo.instPass != null ? baseInfo.instPass : 0,
            instAvailable: baseInfo.instAvailable != null ? baseInfo.instAvailable : 5,
            ts: Date.now()
          });
          ok++;
        } catch (e) {
          fail++;
          results.push({ symbol: sym, error: e.message, ts: Date.now() });
        }
        done++;
        if (done % 5 === 0 || done === total) {
          setProgress(done, total, `Scanned ${done}/${total} — loaded ${ok}, failed ${fail}`);
          renderTable();
        }
        await new Promise(r => setTimeout(r, 200));
      }
    }

    const workers = Array.from({ length: concurrency }, () => worker());
    await Promise.all(workers);

    clearInterval(timingTimer);
    updateTiming();
    scanning = false;
    startBtn.disabled = false;
    stopBtn.disabled = true;
    setProgress(done, total, stopRequested ? `Stopped at ${done}/${total}` : `Scan complete: ${ok} loaded, ${fail} failed`);
    const coverageOK = !stopRequested && ok / total >= 0.8 && symbolSource === 'nse_total.json';
    const ranked = coverageOK ? window.NSERS.ratings(results.filter(r => r.rsRaw).map(r => ({symbol:r.symbol,...r.rsRaw}))) : new Map();
    for (const r of results) {
      r.rsRating = ranked.get(r.symbol) ?? null;
      if (r.setup) r.setup = window.NSEScoring.withRating(r.setup,r.rsRating);
    }
    renderTable();
    $("scanStatus").textContent += ' · RS rated ' + ranked.size + '/' + total +
      (ranked.size ? '' : ' (complete a full universe scan with sufficient data)');
    saveResults();
  }

  function init() {
    const startBtn = $("scanStartBtn");
    const stopBtn = $("scanStopBtn");
    const exportBtn = $("scanExportBtn");
    const threshold = $("scanThreshold");

    if (!startBtn) return;
    startBtn.addEventListener("click", runScan);
    stopBtn.addEventListener("click", () => { stopRequested = true; });
    exportBtn.addEventListener("click", exportCSV);
    threshold.addEventListener("input", renderTable);
    document.addEventListener('scan-filters-changed', renderTable);
    document.addEventListener('mf-data-ready', () => { refreshMF(); renderTable(); if (!scanning) saveResults(); });

    document.querySelectorAll('#scanTable thead th[data-sort]').forEach(th => {
      th.tabIndex = 0;
      th.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); th.click(); }
      });
      th.addEventListener('click', () => {
        const col = th.dataset.sort;
        if (sortCol === col) {
          sortDir = sortDir === 'asc' ? 'desc' : 'asc';
        } else {
          sortCol = col;
          sortDir = (col === 'symbol' || col === 'base') ? 'asc' : 'desc';
        }
        renderTable();
      });
    });

    initMfModal();
    updateSortIndicators();
    loadSaved();
    renderTable();
  }

  // --- MF holdings modal (AMC-level drilldown) ---
  let mfModalSymbol = '';
  function fmtQty(n) { return Number.isFinite(n) ? Math.round(n).toLocaleString('en-IN') : '-'; }
  function fmtPct(n) {
    if (!Number.isFinite(n)) return '-';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtDelta(n) {
    if (!Number.isFinite(n)) return '-';
    return (n > 0 ? '+' : '') + Math.round(n).toLocaleString('en-IN');
  }
  function pctTone(n) { return (!Number.isFinite(n) || n === 0) ? 'muted' : (n > 0 ? 'pos' : 'neg'); }
  function amcRowMatches(row, filter) {
    if (!filter || filter === 'all') return true;
    if (filter === 'increased') return Number.isFinite(row.delta3m) && row.delta3m > 0 && row.m3 > 0;
    if (filter === 'new') return row.m3 === 0 && row.m1 > 0;
    if (filter === 'reduced') return Number.isFinite(row.delta3m) && row.delta3m < 0 && row.m1 > 0;
    if (filter === 'exited') return row.m3 > 0 && row.m1 === 0;
    return true;
  }
  function sortAmcRows(rows, mode) {
    const list = rows.slice();
    const byM1 = (a,b) => (b.m1-a.m1) || ((b.m3||0)-(a.m3||0)) || a.amc.localeCompare(b.amc);
    if (mode === 'amc') return list.sort((a,b) => a.amc.localeCompare(b.amc) || byM1(a,b));
    if (mode === 'd3desc') return list.sort((a,b) => (((b.d3 == null ? -Infinity : b.d3) - (a.d3 == null ? -Infinity : a.d3)) || byM1(a,b)));
    if (mode === 'd3asc') return list.sort((a,b) => (((a.d3 == null ? Infinity : a.d3) - (b.d3 == null ? Infinity : b.d3)) || byM1(a,b)));
    if (mode === 'delta3desc') return list.sort((a,b) => (((b.delta3m == null ? -Infinity : b.delta3m) - (a.delta3m == null ? -Infinity : a.delta3m)) || byM1(a,b)));
    return list.sort(byM1);
  }
  function renderMfModal() {
    const body = $("mfModalBody");
    const status = $("mfModalStatus");
    const summary = $("mfModalSummary");
    if (!body || !mfModalSymbol) return;
    const sym = mfModalSymbol;
    const row = window.NSEMF.get(sym);
    const signal = row && row.accumulation;
    const months = window.NSEMF.getAmcMonths();
    const m1 = months[0] ? window.NSEMF.monthLabel(months[0]) : 'Latest';
    const m2 = months[1] ? window.NSEMF.monthLabel(months[1]) : 'Prev month';
    const m3 = months[2] ? window.NSEMF.monthLabel(months[2]) : '3M ago';
    $("mfColM1").textContent = m1;
    $("mfColM2").textContent = m2;
    $("mfColM3").textContent = m3;

    const tone = !signal ? 'na' : signal.status === 'Broad accumulation' ? 'good' : signal.status === 'Distribution' ? 'bad' : 'mid';
    const sigLabel = window.NSEMF.signalLabel(row);
    const sigStatus = signal ? signal.status : 'No MF data';
    summary.innerHTML =
      '<div class="mf-summary-main">' +
        '<div class="mf-summary-symbol">' + sym + '</div>' +
        '<div class="mf-summary-signal ' + tone + '"><strong>' + sigLabel + '</strong><span>' + sigStatus + '</span></div>' +
      '</div>' +
      '<div class="mf-summary-stats">' +
        '<div><span>Latest total</span><strong>' + fmtQty(row && row.currentQty) + '</strong></div>' +
        '<div><span>3M ago total</span><strong>' + fmtQty(row && row.baseline3mQty) + '</strong></div>' +
        '<div><span>1M change</span><strong class="' + pctTone(row && row.change1mPct) + '">' + fmtPct(row && row.change1mPct) + '</strong></div>' +
        '<div><span>3M change</span><strong class="' + pctTone(row && row.change3mPct) + '">' + fmtPct(row && row.change3mPct) + '</strong></div>' +
        '<div><span>AMCs / schemes</span><strong>' + (signal ? signal.participatingAmcs + ' / ' + signal.participatingSchemes : '-') + '</strong></div>' +
        '<div><span>Increased / Decreased</span><strong>' + (row ? (row.increased3m + ' / ' + row.decreased3m) : '-') + '</strong></div>' +
      '</div>';

    const all = window.NSEMF.getAmcRows(sym);
    if (!all) {
      body.innerHTML = '<tr><td colspan="8" class="mf-empty">AMC-level detail is not loaded yet. Try again in a moment.</td></tr>';
      status.textContent = 'Loading AMC-level holdings detail...';
      window.NSEMF.loadAmcHoldings().then(function () { if (mfModalSymbol === sym) renderMfModal(); }).catch(function () {
        if (mfModalSymbol !== sym) return;
        body.innerHTML = '<tr><td colspan="8" class="mf-empty">Could not load AMC-level detail (mf_amc_holdings.json).</td></tr>';
        status.textContent = 'AMC detail unavailable.';
      });
      return;
    }

    const filter = ($("mfModalFilter") && $("mfModalFilter").value) || 'all';
    const q = (($("mfModalSearch") && $("mfModalSearch").value) || '').trim().toLowerCase();
    const sortMode = ($("mfModalSort") && $("mfModalSort").value) || 'm1desc';
    let list = all.filter(function (r) { return amcRowMatches(r, filter); });
    if (q) list = list.filter(function (r) { return (r.amc || '').toLowerCase().indexOf(q) !== -1; });
    list = sortAmcRows(list, sortMode);

    const holdingCount = all.filter(function (r) { return r.m1 > 0; }).length;
    status.textContent = list.length + ' AMC(s) shown of ' + all.length + ' holding this stock (' + holdingCount + ' currently holding).';

    if (!list.length) {
      body.innerHTML = '<tr><td colspan="8" class="mf-empty">No AMCs match this filter.</td></tr>';
      return;
    }
    body.innerHTML = list.map(function (r) {
      const tag = r.m3 === 0 && r.m1 > 0 ? '<span class="mf-tag new">New</span>'
        : (r.m3 > 0 && r.m1 === 0 ? '<span class="mf-tag exit">Exit</span>' : '');
      return '<tr>' +
        '<td class="mf-amc">' + r.amc + ' ' + tag + '</td>' +
        '<td class="num">' + r.schemes + '</td>' +
        '<td class="num">' + fmtQty(r.m3) + '</td>' +
        '<td class="num">' + fmtQty(r.m2) + '</td>' +
        '<td class="num strong">' + fmtQty(r.m1) + '</td>' +
        '<td class="num ' + pctTone(r.d1) + '">' + fmtPct(r.d1) + '</td>' +
        '<td class="num ' + pctTone(r.d3) + '">' + fmtPct(r.d3) + '</td>' +
        '<td class="num ' + pctTone(r.delta3m) + '">' + fmtDelta(r.delta3m) + '</td>' +
      '</tr>';
    }).join('');
  }

  function openMfModal(symbol) {
    const modal = $("mfModal");
    if (!modal) return;
    mfModalSymbol = symbol;
    $("mfDialogTitle").textContent = 'MF holdings by AMC - ' + symbol;
    const search = $("mfModalSearch"); if (search) search.value = '';
    const filter = $("mfModalFilter"); if (filter) filter.value = 'all';
    const sort = $("mfModalSort"); if (sort) sort.value = 'm1desc';
    renderMfModal();
    if (typeof modal.showModal === 'function') { if (!modal.open) modal.showModal(); }
    else { modal.setAttribute('open', ''); }
  }

  function initMfModal() {
    const modal = $("mfModal");
    if (!modal) return;
    const closeBtn = $("closeMfModal");
    if (closeBtn) closeBtn.addEventListener('click', function () { modal.close(); });
    modal.addEventListener('click', function (e) {
      if (e.target !== modal) return;
      const r = modal.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) modal.close();
    });
    ['mfModalFilter','mfModalSort'].forEach(function (id) { const el = $(id); if (el) el.addEventListener('change', renderMfModal); });
    const search = $("mfModalSearch");
    if (search) search.addEventListener('input', renderMfModal);

    // Event delegation on scan table body for MF signal click
    if (tbody) {
      tbody.addEventListener('click', function (e) {
        const btn = e.target.closest('.mf-signal-btn');
        if (!btn) return;
        e.preventDefault();
        e.stopPropagation();
        const sym = btn.getAttribute('data-mf-symbol');
        if (sym) openMfModal(sym);
      });
      tbody.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const btn = e.target.closest('.mf-signal-btn');
        if (!btn) return;
        e.preventDefault();
        e.stopPropagation();
        const sym = btn.getAttribute('data-mf-symbol');
        if (sym) openMfModal(sym);
      });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
