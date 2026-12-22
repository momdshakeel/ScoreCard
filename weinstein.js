(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports
    ? require('./chart-timeframes.js') : root.ChartTimeframes);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Weinstein = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (timeframes) {
  'use strict';
  const names = {1:'Basing',2:'Advancing',3:'Topping',4:'Declining'};
  const unavailable = () => ({stage:null,label:'Unclassified',phase:null,weeks:null,
    confidence:null,slopePct:null,distancePct:null,volumeConfirmed:false,rvol:null,provisional:false});
  function classify(daily, now = Date.now()) {
    if (!Array.isArray(daily) || !timeframes) return unavailable();
    const valid = daily.filter(r => Number.isFinite(r.t) && Number.isFinite(r.c) && r.c > 0 &&
      Number.isFinite(r.h) && Number.isFinite(r.l));
    const weeks = timeframes.aggregate(valid,'W').rows;
    if (weeks.length < 34) return unavailable();
    const ma = new Array(weeks.length).fill(null);
    let sum = 0;
    for (let i=0;i<weeks.length;i++) {
      sum += weeks[i].c;
      if (i >= 30) sum -= weeks[i-30].c;
      if (i >= 29) ma[i] = sum/30;
    }
    let stage = null, start = null, lastTrend = null, trendIndex = null, slopePct = null, distancePct = null;
    for (let i=33;i<weeks.length;i++) {
      slopePct = 100*(ma[i]/ma[i-4]-1);
      distancePct = 100*(weeks[i].c/ma[i]-1);
      const recent = weeks.slice(Math.max(0,i-11),i+1);
      const rangePct = 100*(Math.max(...recent.map(r => r.h))/Math.min(...recent.map(r => r.l))-1);
      let next = null;
      if (slopePct > 1 && distancePct > 2) next = 2;
      else if (slopePct < -1 && distancePct < -2) next = 4;
      else if (Math.abs(slopePct) <= 1 && Math.abs(distancePct) <= 8 && rangePct <= 25) {
        if (stage === 1 || stage === 3) next = stage;
        else if (trendIndex != null && i-trendIndex <= 26) next = lastTrend === 4 ? 1 : 3;
      }
      if (next === 2 || next === 4) { lastTrend = next; trendIndex = i; }
      if (next !== stage) { stage = next; start = next == null ? null : i; }
    }
    if (stage == null) return {...unavailable(),slopePct,distancePct};
    const last = weeks.length-1;
    const monday = t => {
      const d = new Date(t);
      return Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate()) - ((d.getUTCDay()+6)%7)*86400000;
    };
    const provisional = monday(weeks[last].t) === monday(now);
    let volumeConfirmed = false, rvol = null;
    if (stage === 2 || stage === 4) {
      for (let i=last-(provisional ? 1 : 0);i>=Math.max(10,last-3);i--) {
        const prior = weeks.slice(i-10,i);
        const avg = prior.reduce((s,r) => s+r.v,0)/10;
        if (!avg) continue;
        const ratio = weeks[i].v/avg;
        const crossed = stage === 2 ? weeks[i].c > Math.max(...prior.map(r => r.h))
          : weeks[i].c < Math.min(...prior.map(r => r.l));
        if (crossed && (rvol == null || ratio > rvol)) rvol = ratio;
        if (crossed && ratio >= 1.5) volumeConfirmed = true;
      }
    }
    const age = last-start+1;
    const phase = age >= 26 ? 'Late' : start === 33 ? 'Age unknown' : age <= 8 ? 'Early' : 'Established';
    // Evidence score, not a probability. A current partial week reduces confidence.
    const strength = stage === 2 || stage === 4 ? Math.min(30,Math.abs(slopePct)*8)
      : Math.max(0,25-Math.abs(slopePct)*10);
    const confidence = Math.round(Math.max(0,Math.min(100,45+strength+(volumeConfirmed ? 15 : 0)-(provisional ? 5 : 0))));
    return {stage,label:'Stage '+stage+' · '+names[stage],phase,weeks:age,confidence,
      slopePct,distancePct,volumeConfirmed,rvol,provisional};
  }
  return {classify,names};
});
