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
    tt:       r => (r.ttCount != null ? r.ttCount : -1),
    base:     r => (BASE_RANK[r.baseStatus] || 0),
    delivery: r => (r.deliveryPct != null ? r.deliveryPct : -1),
    bulk:     r => (r.bulkRecent ? 100 : 0),
    inst:     r => (r.instPass != null ? r.instPass : -1),
    rs:       r => (r.rsRating != null ? r.rsRating : -1)
  };

  let symbols = [];
  let results = [];
  let scanning = false;
  let stopRequested = false;

  let sortCol = "final";
  let sortDir = "desc";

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

  // RS score: weighted 12-month price momentum (40% 3M, 20% each 6M/9M/12M)
  function computeStockRS(rows) {
    if (!rows || rows.length < 253) return null;
    const i = rows.length - 1;
    const c = rows[i].c, c3 = rows[i - 63].c, c6 = rows[i - 126].c,
          c9 = rows[i - 189].c, c12 = rows[i - 252].c;
    if (!c || !c3 || !c6 || !c9 || !c12) return null;
    return 100 * (0.4 * (c / c3 - 1) + 0.2 * (c / c6 - 1) + 0.2 * (c / c9 - 1) + 0.2 * (c / c12 - 1));
  }

  // Rank scanned stocks by RS score -> RS Rating 1..99 (percentile)
  function assignRsRatings() {
    results.forEach(r => { r.rsRating = null; });
    const val = r => (r.rsScore != null && isFinite(r.rsScore)) ? r.rsScore : r.rsDiff;
    const valid = results.filter(r => !r.error && val(r) != null && isFinite(val(r)));
    if (!valid.length) return;
    valid.sort((a, b) => val(b) - val(a));
    if (valid.length === 1) { valid[0].rsRating = 50; return; }
    valid.forEach((r, i) => {
      r.rsRating = Math.round(1 + (i / (valid.length - 1)) * 98);
    });
  }

  function setProgress(done, total, text) {
    const pct = total ? Math.round((done / total) * 100) : 0;
    const fill = $("scanProgressFill");
    if (fill) fill.style.width = pct + "%";
    const st = $("scanStatus");
    if (st) st.textContent = text || "";
  }

  function updateSortIndicators() {
    document.querySelectorAll('#scanTable thead th[data-sort]').forEach(th => {
      const col = th.dataset.sort;
      const arrow = th.querySelector('.sort-arrow');
      th.classList.toggle('sort-active', col === sortCol);
      if (arrow) arrow.textContent = (col === sortCol) ? (sortDir === 'asc' ? '▲' : '▼') : '↕';
    });
  }

  function renderTable() {
    if (!tbody) return;
    const th = parseFloat($("scanThreshold").value);
    const min = isNaN(th) ? 0 : th;
    const keyFn = SORT_KEYS[sortCol] || SORT_KEYS.final;

    const list = results
      .filter(r => !r.error && r.finalScore >= min)
      .sort((a, b) => {
        const ka = keyFn(a), kb = keyFn(b);
        if (typeof ka === 'string' || typeof kb === 'string') {
          const sa = String(ka || '').toUpperCase();
          const sb = String(kb || '').toUpperCase();
          return sortDir === 'asc' ? sa.localeCompare(sb) : sb.localeCompare(sa);
        }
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
      return `<tr data-sym="${r.symbol}">
        <td class="sym">${r.symbol}</td>
        <td>₹${r.price != null ? r.price.toFixed(2) : "—"}</td>
        <td>${r.basicPercent}%</td>
        <td>${r.weighted}%</td>
        <td><span class="badge ${cls}">${r.finalScore}%</span></td>
        <td>${r.ttCount}/8</td>
        <td>${r.baseStatus}</td>
        <td>${delCell}</td>
        <td>${bulkCell}</td>
        <td>${r.instPass != null ? r.instPass : "—"}/${r.instAvailable != null ? r.instAvailable : 5}</td>
        <td>${r.rsRating != null ? r.rsRating : "—"}</td>
      </tr>`;
    }).join("") || `<tr><td colspan="11" style="text-align:center;color:#8a5b00;padding:18px;">No stocks match the current threshold (or scan hasn't started).</td></tr>`;

    tbody.querySelectorAll("tr[data-sym]").forEach(tr => {
      tr.addEventListener("click", () => {
        const sym = tr.dataset.sym;
        const basicBtn = document.querySelector('.tab-btn[data-tab="basic"]');
        if (basicBtn) basicBtn.click();
        const input = $("symbolInput");
        if (input) input.value = sym;
        app.searchStock(sym);
      });
    });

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
        results = obj.results;
        assignRsRatings();
        renderTable();
        const st = $("scanStatus");
        if (st) st.textContent = "Loaded saved scan from " + new Date(obj.ts).toLocaleString();
      }
    } catch (e) { /* ignore */ }
  }

  function exportCSV() {
    const keyFn = SORT_KEYS[sortCol] || SORT_KEYS.final;
    const rows = [["Symbol","Price","Basic %","Weighted %","Final %","Trend Template","Base","Delivery %","Bulk Deal","Institutional","RS Rating"]];
    results
      .filter(r => !r.error)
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
        r.ttCount + "/8", r.baseStatus,
        r.deliveryPct != null ? r.deliveryPct.toFixed(1) : "",
        r.bulkRecent ? (r.bulkSide || "YES") : "",
        (r.instPass != null ? r.instPass : "") + "/" + (r.instAvailable != null ? r.instAvailable : 5),
        r.rsRating != null ? r.rsRating : ""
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
      if (loaded.warning) {
        console.warn("nse_total.json / nse500.json not found — using fallback list of " + symbols.length);
      }
    }

    const total = symbols.length;
    setProgress(0, total, `Scanning ${total} symbols...`);

    const benchRows = await app.getBenchmarkRows();
    const bench = benchRows ? benchRows.map(r => r.c) : null;

    let done = 0, ok = 0, fail = 0, index = 0;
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
          const delInfo = (baseInfo.institutional && baseInfo.institutional.delivery)
            ? baseInfo.institutional.delivery
            : (typeof app.getDeliveryInfo === 'function' ? app.getDeliveryInfo(sym) : null);
          results.push({
            symbol: sym,
            price: analysis.metrics.price,
            ...sc,
            ttCount: baseInfo.ttDetails ? baseInfo.ttDetails.count : 0,
            baseStatus: baseInfo.active ? "Base" : (baseInfo.lastBreakout ? (baseInfo.lastBreakout.vol ? "Breakout" : "Weak BO") : "—"),
            deliveryPct: delInfo && delInfo.deliveryPct != null ? delInfo.deliveryPct : null,
            bulkRecent: !!(delInfo && delInfo.bulkRecent),
            bulkSide: (delInfo && delInfo.bulk && delInfo.bulk.side) ? delInfo.bulk.side : null,
            instPass: baseInfo.instPass != null ? baseInfo.instPass : 0,
            instAvailable: baseInfo.instAvailable != null ? baseInfo.instAvailable : 5,
            rsDiff: baseInfo.rsDiff != null ? baseInfo.rsDiff : null,
            rsAvailable: baseInfo.rsAvailable,
            rsScore: computeStockRS(data.rows),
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

    scanning = false;
    startBtn.disabled = false;
    stopBtn.disabled = true;

    assignRsRatings();

    setProgress(done, total, stopRequested ? `Stopped at ${done}/${total}` : `Scan complete: ${ok} loaded, ${fail} failed`);
    renderTable();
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

    document.querySelectorAll('#scanTable thead th[data-sort]').forEach(th => {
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
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();