(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports
    ? require('./chart-timeframes.js') : root.ChartTimeframes);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MSSwing = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (timeframes) {
  'use strict';

  // Settings mirrored from the saved "MS Swing — Swing Trading Indicator by
  // Market Strength" TradingView chart (protected script; recreated from its
  // readable inputs and plotted structure, no alert conditions).
  const DEFAULTS = {
    maLen: 30, maType: 'SMA', slopeLookback: 4, flatBand: 0.75,
    minBaseWeeks: 6, confirmWeeks: 2, stage3Closes: 4, stageBoxLookback: 13,
    breakoutVolMult: 2, volAvgLen: 10,
    baseMinWeeks: 5, baseMaxDepth: 35, pivotStrength: 3,
    basesOnlyInStage12: true, nearPivotPct: 5, buyZonePct: 5,
    rsCompare: 'Nifty 500', rsMaLen: 52, rsLineLen: 250,
    rsNewHighLookback: 52, volumeAvgLen: 50, udRatioLen: 50
  };

  const STAGE_COLORS = { 1: '#90ee90', 2: '#3fb68b', 3: '#ffc400', 4: '#e8664a' };
  const STAGE_BG = {
    1: 'rgba(144,238,144,0.08)', 2: 'rgba(63,182,139,0.11)',
    3: 'rgba(255,196,0,0.10)', 4: 'rgba(232,102,74,0.11)'
  };
  const STAGE_NAMES = {
    1: 'Stage 1 · Basing', 2: 'Stage 2 · Advancing',
    3: 'Stage 3 · Topping', 4: 'Stage 4 · Declining'
  };
  const VOL_COLORS = { hve: '#FFC400', hvy: '#9C6BFF', hvq: '#2EC4F1', up: '#3FB68B', down: '#E8664A', avg: '#B0B6C3' };

  function movingAverage(arr, len, type) {
    const out = new Array(arr ? arr.length : 0).fill(null);
    if (!arr || len < 1) return out;
    if (type === 'EMA') {
      const k = 2 / (len + 1);
      let prev = null;
      for (let i = 0; i < arr.length; i++) {
        const v = arr[i];
        if (v == null || !isFinite(v)) continue;
        prev = prev == null ? v : v * k + prev * (1 - k);
        if (i >= len - 1) out[i] = prev;
      }
      return out;
    }
    if (type === 'WMA') {
      let denom = len * (len + 1) / 2;
      for (let i = len - 1; i < arr.length; i++) {
        let sum = 0;
        for (let j = 0; j < len; j++) {
          const v = arr[i - j];
          if (v != null && isFinite(v)) sum += v * (len - j);
        }
        out[i] = sum / denom;
      }
      return out;
    }
    let sum = 0;
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i];
      if (v == null || !isFinite(v)) continue;
      sum += v;
      if (i >= len) {
        const old = arr[i - len];
        if (old != null && isFinite(old)) sum -= old;
      }
      if (i >= len - 1) out[i] = sum / len;
    }
    return out;
  }

  function dayKey(t) {
    const d = new Date(t);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  }

  function alignBenchmark(daily, bench) {
    const out = new Array(daily ? daily.length : 0).fill(null);
    if (!daily || !bench || !bench.length) return out;
    const map = new Map();
    for (const r of bench) {
      if (r && isFinite(r.c)) map.set(dayKey(r.t), r.c);
    }
    let last = null;
    for (let i = 0; i < daily.length; i++) {
      const v = map.get(dayKey(daily[i].t));
      if (v != null) last = v;
      // Carry the last known index close forward when the benchmark feed lags by a few sessions.
      if (last != null) out[i] = last;
    }
    return out;
  }

  function computeStages(weekly, ma, slope, o) {
    const n = weekly.length;
    const stage = new Array(n).fill(1);
    let cur = 1, aboveStreak = 0, belowStreak = 0, stageStart = 0;
    for (let i = 0; i < n; i++) {
      const c = weekly[i].c, m = ma[i], sl = slope[i];
      if (m == null || sl == null) { stage[i] = cur; continue; }
      if (c > m) { aboveStreak++; belowStreak = 0; }
      else if (c < m) { belowStreak++; aboveStreak = 0; }
      else { aboveStreak = 0; belowStreak = 0; }
      const rising = sl > o.flatBand, falling = sl < -o.flatBand;
      const weeksInStage = i - stageStart;
      if (cur === 2) {
        if (falling || belowStreak >= o.stage3Closes) { cur = 3; stageStart = i; }
      } else if (cur === 4) {
        if (rising || aboveStreak >= o.stage3Closes) { cur = 1; stageStart = i; }
      } else if (cur === 3) {
        if (falling && belowStreak >= o.confirmWeeks) { cur = 4; stageStart = i; }
        else if (rising && aboveStreak >= o.confirmWeeks && weeksInStage >= o.minBaseWeeks) { cur = 2; stageStart = i; }
      } else {
        if (rising && aboveStreak >= o.confirmWeeks && weeksInStage >= o.minBaseWeeks) { cur = 2; stageStart = i; }
        else if (falling && belowStreak >= o.confirmWeeks) { cur = 4; stageStart = i; }
      }
      stage[i] = cur;
    }
    return stage;
  }

  function computeBases(weekly, stage, o) {
    const n = weekly.length, bases = [];
    for (let i = o.pivotStrength; i < n; i++) {
      if (o.basesOnlyInStage12 && stage[i] !== 1 && stage[i] !== 2) continue;
      const w = weekly[i];
      let isPivot = true;
      for (let k = 1; k <= o.pivotStrength; k++) {
        if (i - k < 0 || i + k >= n) { isPivot = false; break; }
        if (weekly[i - k].h >= w.h || weekly[i + k].h >= w.h) { isPivot = false; break; }
      }
      if (!isPivot) continue;
      const pivot = w.h, buyPt = pivot * (1 + o.buyZonePct / 100);
      let low = w.l, breakout = -1;
      for (let j = i + 1; j < n; j++) {
        low = Math.min(low, weekly[j].l);
        if ((pivot - low) / pivot * 100 > o.baseMaxDepth) break;
        const aStart = Math.max(0, j - o.volAvgLen);
        let vs = 0;
        for (let k = aStart; k < j; k++) vs += weekly[k].v || 0;
        const avgV = vs / Math.max(1, j - aStart);
        if (weekly[j].c > buyPt && (weekly[j].v || 0) >= o.breakoutVolMult * avgV) {
          breakout = j;
          break;
        }
      }
      if (breakout >= 0 && breakout - i >= o.baseMinWeeks) {
        bases.push({
          start: i, pivotIdx: i, breakoutIdx: breakout,
          pivot, buyPt, low, weeks: breakout - i,
          nearPivot: pivot * (1 - o.nearPivotPct / 100)
        });
        i = breakout;
      }
    }
    return bases;
  }

  function computeRS(daily, benchCloses, o) {
    if (!daily || !benchCloses) return null;
    const ratio = new Array(daily.length).fill(null);
    for (let i = 0; i < daily.length; i++) {
      const b = benchCloses[i], c = daily[i].c;
      if (b != null && c > 0) ratio[i] = c / b;
    }
    const maLen = Math.max(20, Math.round(o.rsMaLen * 5));
    const rsMa = movingAverage(ratio, maLen, 'SMA');
    const rs = new Array(daily.length).fill(null);
    for (let i = 0; i < daily.length; i++) {
      if (ratio[i] != null && rsMa[i] != null && rsMa[i] > 0)
        rs[i] = 100 + (ratio[i] / rsMa[i] - 1) * 100;
    }
    const lb = Math.max(20, Math.round(o.rsNewHighLookback * 5));
    const newHigh = new Array(daily.length).fill(false);
    const leadPrice = new Array(daily.length).fill(false);
    for (let i = 0; i < daily.length; i++) {
      if (rs[i] == null) continue;
      let maxRs = -Infinity, maxPx = -Infinity;
      for (let j = Math.max(0, i - lb + 1); j <= i; j++) {
        if (rs[j] != null && rs[j] > maxRs) maxRs = rs[j];
        if (daily[j].c > maxPx) maxPx = daily[j].c;
      }
      if (rs[i] >= maxRs - 1e-9) {
        newHigh[i] = true;
        if (daily[i].c < maxPx - 1e-9) leadPrice[i] = true;
      }
    }
    return { ratio, rsMa, rs, newHigh, leadPrice, maLen, lookback: lb };
  }

  function analyze(daily, benchDaily, options) {
    if (!Array.isArray(daily) || !timeframes || daily.length < 30) return null;
    const o = Object.assign({}, DEFAULTS, options || {});
    const weekly = timeframes.aggregate(daily, 'W').rows;
    if (weekly.length < o.maLen + o.slopeLookback) return null;
    const wCloses = weekly.map(r => r.c);
    const ma = movingAverage(wCloses, o.maLen, o.maType);
    const slope = new Array(weekly.length).fill(null);
    for (let i = o.slopeLookback; i < weekly.length; i++) {
      if (ma[i] != null && ma[i - o.slopeLookback] > 0)
        slope[i] = (ma[i] - ma[i - o.slopeLookback]) / ma[i - o.slopeLookback] * 100;
    }
    const stage = computeStages(weekly, ma, slope, o);
    const bases = computeBases(weekly, stage, o);
    const benchCloses = Array.isArray(benchDaily)
      ? alignBenchmark(daily, benchDaily)
      : (Array.isArray(options && options.benchCloses) ? options.benchCloses : null);
    const rs = computeRS(daily, benchCloses, o);
    return { options: o, weekly, ma, slope, stage, bases, rs };
  }

  return { DEFAULTS, STAGE_COLORS, STAGE_BG, STAGE_NAMES, VOL_COLORS,
    analyze, movingAverage, alignBenchmark, dayKey };
});
