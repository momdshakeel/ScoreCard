/* Deterministic daily-bar pattern heuristics. All volume baselines exclude the signal bar. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.NSEPatterns = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const mean = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : null;
  const valid = r => r && [r.h,r.l,r.c,r.v].every(Number.isFinite) &&
    r.l > 0 && r.h >= r.l && r.c >= r.l && r.c <= r.h && r.v >= 0;

  function relativeVolume(rows, i) {
    if (i < 50 || !valid(rows[i])) return null;
    const prior = rows.slice(i - 50, i);
    if (!prior.every(valid)) return null;
    const avg = mean(prior.map(r => r.v));
    return avg > 0 ? rows[i].v / avg : null;
  }

  // Three bars on each side confirm a swing. Consecutive swings of the same
  // type retain the more extreme price. The latest unconfirmed bars are ignored.
  function swings(rows, start, end) {
    const points = [], k = 3;
    function add(type, i, price) {
      const prev = points[points.length - 1];
      if (prev && prev.type === type) {
        if (type === 'H' ? price > prev.price : price < prev.price)
          points[points.length - 1] = {type, i, price};
      } else points.push({type, i, price});
    }
    for (let i = start + k; i < end - k; i++) {
      let high = true, low = true;
      for (let j = i - k; j <= i + k; j++) {
        if (j === i) continue;
        if (rows[j].h >= rows[i].h) high = false;
        if (rows[j].l <= rows[i].l) low = false;
      }
      // An outside bar has ambiguous swing order.
      if (high && !low) add('H', i, rows[i].h);
      else if (low && !high) add('L', i, rows[i].l);
    }
    return points;
  }

  function detectVCP(rows, trendOK = false) {
    const empty = {available:false, score:null, ready:false, status:'Insufficient data',
      contractions:[], pivot:null, dryRatio:null, nearPivot:false};
    const n = rows.length;
    if (n < 60) return empty;
    const start = Math.max(0, n - 100);
    if (!rows.slice(start).every(valid)) return empty;
    const points = swings(rows, start, n);
    const pairs = [];
    for (let i = 0; i < points.length - 1; i++) {
      const h = points[i], l = points[i+1];
      if (h.type === 'H' && l.type === 'L' && h.price > l.price) {
        pairs.push({high:h.price, low:l.price, highIndex:h.i, lowIndex:l.i,
          depth:100 * (h.price - l.price) / h.price});
      }
    }
    // Walk backward from the latest pullback, stopping at a failure to tighten.
    const contractions = [];
    for (let i = pairs.length - 1; i >= 0 && contractions.length < 4; i--) {
      const p = pairs[i], next = contractions[0];
      if (p.depth > 35 || (next && (next.depth > p.depth * 0.85 ||
          next.high <= p.low || next.highIndex <= p.lowIndex))) break;
      contractions.unshift(p);
    }
    const last = contractions[contractions.length - 1];
    const pivot = last ? last.high : null;
    const recent = !!last && n - 1 - last.lowIndex <= 15;
    const duration = contractions.length ? n - contractions[0].highIndex : 0;
    const baseline = mean(rows.slice(n - 55, n - 5).map(r => r.v));
    const dryRatio = baseline > 0 ? mean(rows.slice(-5).map(r => r.v)) / baseline : null;
    const nearPivot = pivot != null && rows[n-1].c <= pivot * 1.001 &&
      rows[n-1].c >= pivot * 0.95 && recent;
    const tight = !!last && last.depth <= 8;
    const tightening = contractions.length >= 2 && duration >= 15;
    const dry = dryRatio != null && dryRatio <= 0.7;
    const checks = {trend:!!trendOK, tightening, tight, dry, nearPivot};
    const score = (trendOK ? 20 : 0) + (tightening ? 25 : 0) +
      (tight ? 20 : 0) + (dry ? 20 : 0) + (nearPivot ? 15 : 0);
    const ready = !!trendOK && tightening && tight && dry && nearPivot;
    return {available:true, score, ready, status:ready ? 'VCP Ready' : tightening ? 'Contracting' : 'No VCP',
      contractions, pivot, dryRatio, nearPivot, duration, checks};
  }

  function detectVolumeBreakout(rows, baseInfo, vcp) {
    const n = rows.length;
    const empty = {available:false, score:null, status:'Insufficient data', rvol:null,
      pivot:null, bar:null, closeStrength:null, extension:null};
    if (n < 51 || !valid(rows[n-1]) || relativeVolume(rows, n-1) == null) return empty;
    const candidates = [];
    if (baseInfo && baseInfo.lastBreakout && n - 1 - baseInfo.lastBreakout.bar < 5)
      candidates.push({pivot:baseInfo.lastBreakout.pivot, bar:baseInfo.lastBreakout.bar, source:'Base'});
    if (baseInfo && baseInfo.current) candidates.push({pivot:baseInfo.current.pivot, source:'Base'});
    if (vcp && vcp.ready && vcp.pivot)
      candidates.push({pivot:vcp.pivot, source:'VCP'});
    let event = null;
    for (const candidate of candidates) {
      const p = candidate.pivot;
      if (!Number.isFinite(p) || p <= 0) continue;
      for (let i = n - 1; i >= Math.max(50, n - 5); i--) {
        if (candidate.bar != null && i !== candidate.bar) continue;
        const r = rows[i], prev = rows[i-1];
        if (!valid(r) || !valid(prev) || prev.c > p * 1.001 || r.c <= p * 1.001) continue;
        const rvol = relativeVolume(rows, i);
        if (rvol == null) continue;
        const strength = r.h > r.l ? (r.c - r.l) / (r.h - r.l) : 0;
        const extension = 100 * (r.c / p - 1);
        const failed = rows.slice(i+1).some(b => b.c < p);
        const score = 30 + (rvol >= 2 ? 35 : rvol >= 1.5 ? 28 : rvol >= 1 ? 12 : 0)
          + (strength >= 0.75 ? 20 : strength >= 0.5 ? 10 : 0)
          + (extension <= 5 ? 15 : 0);
        const confirmed = rvol >= 1.5 && strength >= 0.75 && extension <= 5;
        const status = failed ? 'Failed Breakout' : confirmed ? (rvol >= 2 ? 'Strong Breakout' : 'Confirmed Breakout') : 'Weak Breakout';
        const item = {available:true, score, status, rvol, pivot:p, bar:i, closeStrength:strength,
          extension, source:candidate.source};
        if (!event || i > event.bar || (i === event.bar && score > event.score)) event = item;
        break;
      }
    }
    return event || {...empty, available:true, score:0, status:'No Breakout',
      rvol:relativeVolume(rows, n-1), pivot:vcp && vcp.pivot || (baseInfo && baseInfo.current && baseInfo.current.pivot) || null};
  }

  function analyzePatterns(rows, baseInfo) {
    const trendOK = !!(baseInfo && baseInfo.ttDetails && baseInfo.ttDetails.count >= 7);
    let vcp = detectVCP(rows, trendOK);
    let volume = detectVolumeBreakout(rows, baseInfo, null);
    // Check the setup immediately before each of the last five sessions.
    // This preserves the pre-breakout contraction measurements.
    for (let bar = rows.length - 1; bar >= Math.max(55, rows.length - 5); bar--) {
      const setup = detectVCP(rows.slice(0, bar), trendOK);
      if (!setup.ready) continue;
      const event = detectVolumeBreakout(rows, null, setup);
      if (event.bar !== bar) continue;
      if (volume.bar == null || event.bar > volume.bar ||
          (event.bar === volume.bar && event.score > volume.score)) {
        volume = event; vcp = setup;
      }
      break;
    }
    return {vcp, volume};
  }
  return {relativeVolume, detectVCP, detectVolumeBreakout, analyzePatterns};
});
