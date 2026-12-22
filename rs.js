/* Relative strength measures. All returns are price returns. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.NSERS = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const DAY = 86400000;
  const valid = r => r && Number.isFinite(r.t) && Number.isFinite(r.c) && r.c > 0;
  function ordered(rows) {
    const days = new Map();
    for (const r of Array.isArray(rows) ? rows : []) if (valid(r)) days.set(Math.floor(r.t / DAY), r);
    return [...days.entries()].sort((a,b) => a[0]-b[0]).map(([day,r]) => ({day,c:r.c}));
  }
  function rawScore(rows) {
    const s = ordered(rows);
    if (s.length < 253) return null;
    const last = s.at(-1);
    // Reject gaps large enough to make a trading-session lookback unreliable.
    const periods = [63,126,189,252];
    if (periods.some(n => last.day - s.at(-1-n).day > n * 1.65 + 7)) return null;
    const returns = periods.map(n => last.c / s.at(-1-n).c - 1);
    return {value:returns[0]*0.4 + (returns[1]+returns[2]+returns[3])*0.2, day:last.day};
  }
  // Midranks give equal scores to ties. A one-stock universe has no useful percentile.
  function ratings(entries) {
    const eligible = entries.filter(e => e && Number.isFinite(e.value) && Number.isFinite(e.day));
    if (eligible.length < 2) return new Map();
    const latest = Math.max(...eligible.map(e => e.day));
    const sorted = eligible.filter(e => e.day === latest).sort((a,b) => a.value-b.value);
    const out = new Map();
    if (sorted.length < 2) return out;
    for (let i=0; i<sorted.length;) {
      let j=i+1;
      while (j<sorted.length && sorted[j].value === sorted[i].value) j++;
      const rating = 1 + Math.round(98 * ((i+j-1)/2) / (sorted.length-1));
      for (let k=i;k<j;k++) out.set(sorted[k].symbol,rating);
      i=j;
    }
    return out;
  }
  function line(rows, benchmark) {
    const b = new Map(ordered(benchmark).map(r => [r.day,r.c]));
    const stock = ordered(rows), byDay = new Map();
    let initial = null;
    const ratios = [], max52 = [];
    for (let i=0;i<stock.length;i++) {
      const r=stock[i], v=b.has(r.day) ? r.c/b.get(r.day) : null;
      if (v != null && initial == null) initial=v;
      const ratio = v == null ? null : 100*v/initial;
      ratios.push(ratio);
      let max=null;
      if (ratio != null) {
        for (let j=Math.max(0,i-251);j<=i;j++) if (ratios[j] != null) max = max == null ? ratios[j] : Math.max(max,ratios[j]);
      }
      max52.push(max); byDay.set(r.day,{ratio,max});
    }
    return {ratios,max52,byDay};
  }
  // Preserve the original chart indices, including missing benchmark sessions.
  function chartLine(rows, benchmark) {
    const {byDay} = line(rows,benchmark);
    const points = rows.map(r => byDay.get(Math.floor(r.t/DAY)));
    return {ratios:points.map(p => p?.ratio ?? null), max52:points.map(p => p?.max ?? null)};
  }
  return {rawScore,ratings,chartLine};
});
