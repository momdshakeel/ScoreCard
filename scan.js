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
    inst:     r => (r.instPass != null ? r.instPass : -1)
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
      return `<tr data-sym="${r.symbol}">
        <td class="sym">${r.symbol}</td>
        <td>₹${r.price != null ? r.price.toFixed(2) : "—"}</td>
        <td>${r.basicPercent}%</td>
        <td>${r.weighted}%</td>
        <td><span class="badge ${cls}">${r.finalScore}%</span></td>
        <td>${r.ttCount}/8</td>
        <td>${r.baseStatus}</td>
        <td>${r.instPass != null ? r.instPass : "—"}/5</td>
      </tr>`;
    }).join("") || `<tr><td colspan="8" style="text-align:center;color:#8a5b00;padding:18px;">No stocks match the current threshold (or scan hasn't started).</td></tr>`;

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
        renderTable();
        const st = $("scanStatus");
        if (st) st.textContent = "Loaded saved scan from " + new Date(obj.ts).toLocaleString();
      }
    } catch (e) { /* ignore */ }
  }

  function exportCSV() {
    const keyFn = SORT_KEYS[sortCol] || SORT_KEYS.final;
    const rows = [["Symbol","Price","Basic %","Weighted %","Final %","Trend Template","Base","Institutional"]];
    results
      .filter(r => !r.error