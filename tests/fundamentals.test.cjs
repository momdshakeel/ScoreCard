const test = require('node:test');
const assert = require('node:assert/strict');
const {symbolOf, validSymbol, normalize, yoy} = require('../fundamentals.js');

test('normalizes symbol, sorts periods and preserves missing values', () => {
  const data = normalize({symbol:'SAILIFE.NS', quarterly:[
    {period:'2025-09',eps:4,sales:530}, {period:'2026-09',eps:4.6,sales:650}
  ], annual:[{year:2025,eps:8},{year:2026,eps:16}], ratios:{pe:118,roe:15}},'SAILIFE');
  assert.equal(symbolOf(' tcs.ns '),'TCS');
  assert.equal(data.quarterly[0].period,'2026-09');
  assert.equal(data.annual[0].year,2026);
  assert.equal(data.growth.sales['10Y'],null);
  assert.equal(Math.round(yoy(4.6,4)),15);
  assert.equal(yoy(4,-1),null);
  assert.equal(yoy(4,0),null);
});
test('rejects mismatched symbols and empty snapshots', () => {
  assert.equal(validSymbol('../x'),false);
  assert.throws(() => normalize({symbol:'TCS',ratios:{pe:10}},'INFY'),/match/);
  assert.throws(() => normalize({symbol:'TCS'}),/no quarterly/);
});
