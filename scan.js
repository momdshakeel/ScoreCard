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
      const signalCell = signal ? `<span class="pattern-cell" title="${signal.status} · ${signal.participatingSchemes} schemes · ${signal.participatingAmcs} AMCs · ${signal.flaggedSchemes} large jumps excluded"><b>${window.NSEMF.signalLabel(mf)}</b><small class="pattern-tag ${signalTone === 'good' ? 'pass' : signalTone === 'bad' ? 'fail' : 'na'}">${signal.status}</small></span>` : '—';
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
        <td>${patternCell(r.patterns?.volume, 'volume')}</td>
        <td>${patternCell(r.patterns?.vcp, 'vcp')}</td>
        <td>${delCell}</td>
        <td>${mfCell}</td>
        <td>${signalCell}</td>
        <td>${bulkCell}</td>
        <td>${r.instPass != null ? r.instPass : "—"}/${r.instAvailable != null ? r.instAvailable : 5}</td>
      </tr>`;
    }).join("") || `<tr><td colspan="18" style="text-align:center;padding:18px;">No stocks match the current filters.</td></tr>`;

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
      tr.addEventListener("click", () => {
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
    const rows = [["Symbol","Price","Basic %","Weighted %","Final %","Setup score","Setup rating","Trend Template","RS Rating","RS weighted return %","Weinstein stage","Stage phase","Stage confidence","Stage volume confirmed","Base","Volume BO score","Volume BO status","RVOL","VCP score","VCP status","VCP pivot","VCP contractions %","Delivery %","MF 1M %","MF 3M %","MF 3M quantity change","MF signal score","MF signal status","Bulk Deal","Institutional"]];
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
        r.stage ? String(r.stage.volumeConfirmed) : "", r.baseStatus,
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

    updateSortIndicators();
    loadSaved();
    renderTable();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
