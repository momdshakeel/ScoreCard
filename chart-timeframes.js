(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ChartTimeframes = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  function key(timestamp, timeframe) {
    const d = new Date(timestamp);
    if (timeframe === 'M') return d.getUTCFullYear() + '-' + d.getUTCMonth();
    const day = Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate());
    return day - ((d.getUTCDay()+6)%7) * 86400000;
  }
  // Bars are ordered by session. Each aggregate is timestamped at its last
  // available session, including the current incomplete week or month.
  function aggregate(daily, timeframe = 'D') {
    if (!['D','W','M'].includes(timeframe)) throw new Error('Invalid timeframe');
    const rows = [], endIndices = [], indexToBar = [];
    let previousKey;
    daily.forEach((r,i) => {
      const k = timeframe === 'D' ? i : key(r.t,timeframe);
      if (k !== previousKey) {
        rows.push({t:r.t,o:r.o,h:r.h,l:r.l,c:r.c,v:r.v || 0});
        endIndices.push(i);
        previousKey = k;
      } else {
        const bar = rows.at(-1);
        bar.t = r.t; bar.h = Math.max(bar.h,r.h); bar.l = Math.min(bar.l,r.l);
        bar.c = r.c; bar.v += r.v || 0;
        endIndices[endIndices.length-1] = i;
      }
      indexToBar.push(rows.length-1);
    });
    return {rows,endIndices,indexToBar};
  }
  return {aggregate};
});
