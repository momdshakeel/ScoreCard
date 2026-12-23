/* Transparent setup ranking. Scores are heuristics, not return probabilities. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.NSEScoring = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const clamp = n => Math.max(0, Math.min(100, n));
  const finite = n => typeof n === 'number' && Number.isFinite(n);
  const weights = {trend:14.25, stage:9.5, relative:23.75, setup:19, volume:14.25, risk:14.25, mf:5};
  const labels = {trend:'Trend structure', stage:'Weinstein stage', relative:'Relative strength', setup:'Base / VCP',
    volume:'Breakout volume', risk:'Risk & liquidity', mf:'MF accumulation'};

  function mfValue(signal) {
    return signal && finite(signal.score) && signal.score >= 0 && signal.score <= 100 &&
      signal.participatingSchemes >= 3 && signal.participatingAmcs >= 2 ? signal.score : null;
  }

  function relativeStrength(rows, benchmark) {
    if (!Array.isArray(benchmark)) return null;
    const day = t => Math.floor(t / 86400000);
    const bench = new Map(benchmark.filter(r => finite(r.t) && r.c > 0).map(r => [day(r.t), r.c]));
    const aligned = rows.filter(r => finite(r.t) && r.c > 0 && bench.has(day(r.t)))
      .map(r => [r.c, bench.get(day(r.t))]);
    if (aligned.length < 253 || !rows.length || !finite(rows.at(-1).t)) return null;
    // Do not score against a stale benchmark.
    if (!bench.has(day(rows.at(-1).t))) return null;
    const last = aligned.at(-1);
    const excess = [63,126,252].map(n => {
      const old = aligned[aligned.length - 1 - n];
      return 100 * ((last[0]/old[0] - 1) - (last[1]/old[1] - 1));
    });
    return 0.5*excess[0] + 0.3*excess[1] + 0.2*excess[2];
  }

  function scoreSetup(rows, analysis, base, patterns, benchmark, stage = analysis?.stage, rating = undefined) {
    const tt = base && base.ttDetails;
    const trend = tt && rows.length >= 253
      ? ['c1','c2','c3','c4','c5','c6','c7'].filter(k => tt[k]).length : null;
    const rs = relativeStrength(rows, benchmark);
    const v = patterns && patterns.volume, p = patterns && patterns.vcp;
    const confirmed = !!v && ['Strong Breakout','Confirmed Breakout'].includes(v.status);
    const failed = !!v && v.status === 'Failed Breakout';
    const atr = analysis?.metrics?.atrMultiple;
    const turnover = base?.institutional?.liquidity?.avgTurnover20;
    const pivot = (v?.bar != null ? v.pivot : null) || base?.current?.pivot ||
      (p?.contractions?.length >= 2 ? p.pivot : null);
    const price = analysis?.metrics?.price;
    const distance = pivot > 0 && finite(price) ? 100 * (price / pivot - 1) : null;
    let setup = null;
    if (p && p.available) {
      setup = p.ready ? 100 : p.contractions.length >= 2 ? Math.min(p.score || 0, 75)
        : base?.active ? 55 : confirmed ? 65 : 0;
    }
    const volume = v && v.available ? confirmed ? v.score
      : v.status === 'Weak Breakout' ? Math.min(v.score || 0, 45) : 0 : null;
    const risk = finite(atr) && finite(turnover) && distance != null
      ? (turnover >= 5e7 ? 100 : turnover >= 1e7 ? 50 : 0) / 3
        + (atr <= 3 ? 100 : atr <= 5 ? 75 : atr <= 7 ? 40 : 0) / 3
        + (distance >= -5 && distance <= 5 ? 100 : distance >= -10 && distance <= 10 ? 50 : 0) / 3
      : null;
    const values = {
      trend:trend == null ? null : 100*trend/7,
      stage:stage?.stage == null ? null : stage.stage === 2
        ? (stage.phase === 'Late' ? 65 : stage.volumeConfirmed ? 100 : 85)
        : ({1:35,3:20,4:0}[stage.stage] ?? null),
      relative:rating === undefined ? (rs == null ? null : clamp(50 + rs * (50/15))) : rating,
      setup, volume, risk, mf:null
    };
    const components = Object.entries(weights).map(([key, weight]) => ({
      key, label:labels[key], weight, value:values[key] == null ? null : Math.round(values[key]),
      optional:key === 'mf', points:values[key] == null ? (key === 'mf' ? weight/2 : 0) : weight * clamp(values[key])/100
    }));
    const score = Math.round(components.reduce((s,c) => s+c.points,0));
    const gates = [
      {label:'Weinstein Stage 2', pass:stage?.stage == null ? null : stage.stage === 2},
      {label:'Trend ≥ 5/7', pass:trend == null ? null : trend >= 5},
      rating === undefined ? {label:'Positive relative strength', pass:rs == null ? null : rs > 0}
        : {label:'RS Rating above 50', pass:rating == null ? null : rating > 50},
      {label:'20-day turnover ≥ ₹5 crore', pass:finite(turnover) ? turnover >= 5e7 : null},
      {label:'Distance from EMA50 ≤ 7 ATR', pass:finite(atr) ? atr <= 7 : null},
      {label:'No failed breakout', pass:v && v.available ? !failed : null},
      {label:'Valid pivot within −10% to +5%', pass:distance == null
        ? (p?.available && base?.ttDetails && finite(price) ? false : null)
        : distance >= -10 && distance <= 5}
    ];
    return finish(components, gates, {trend, rs, rsRating:rating ?? null, atr:finite(atr) ? atr : null,
      turnover:finite(turnover) ? turnover : null, distance, confirmed, stage:stage?.stage ?? null});
  }
  function finish(components, gates, metrics) {
    const incomplete = gates.some(g => g.pass == null) || components.some(c => !c.optional && c.value == null);
    const blocked = gates.some(g => g.pass === false);
    const score = Math.round(components.reduce((s,c) => s+c.points,0));
    const technical = components.filter(c => c.key !== 'mf');
    const technicalScore = 100 * technical.reduce((s,c) => s+c.points,0) / technical.reduce((s,c) => s+c.weight,0);
    const status = blocked ? 'Filtered out' : incomplete ? 'Incomplete data'
      : score >= 80 && technicalScore >= 80 && metrics.confirmed ? 'Strong setup'
      : score >= 70 ? 'Watch' : score >= 55 ? 'Developing' : 'Low score';
    return {score, status, components, gates, metrics:{...metrics, technicalScore:Math.round(technicalScore)}};
  }
  function withRating(setup, rating) {
    if (!setup) return setup;
    const components = setup.components.map(c => c.key !== 'relative' ? c :
      {...c, value:rating, points:rating == null ? 0 : c.weight*rating/100});
    const gates = setup.gates.map(g => ['Positive relative strength','RS Rating above 50'].includes(g.label)
      ? {label:'RS Rating above 50',pass:rating == null ? null : rating > 50} : g);
    return finish(components,gates,{...setup.metrics,rsRating:rating});
  }
  function withMF(setup, signal) {
    if (!setup || !setup.components.some(c => c.key === 'mf')) return setup;
    const value = mfValue(signal);
    const components = setup.components.map(c => c.key !== 'mf' ? c :
      {...c, value, points:c.weight * (value ?? 50)/100});
    return finish(components, setup.gates, {...setup.metrics, mfScore:value});
  }
  return {weights, relativeStrength, scoreSetup, withRating, withMF};
});
