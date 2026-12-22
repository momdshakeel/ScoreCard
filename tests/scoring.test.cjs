const test = require('node:test');
const assert = require('node:assert/strict');
const {scoreSetup, relativeStrength, weights} = require('../scoring.js');
const day = 86400000;
function series(rate) {
  return Array.from({length:300}, (_,i) => ({t:1700000000000+i*day,c:100*(1+rate)**i}));
}
const base = {ttDetails:{c1:true,c2:true,c3:true,c4:true,c5:true,c6:true,c7:true},
  institutional:{liquidity:{avgTurnover20:8e7}}};
const patterns = {vcp:{available:true,ready:true,score:100,contractions:[{},{}],pivot:100},
  volume:{available:true,status:'Strong Breakout',score:100,pivot:100}};

test('relative strength aligns dates and requires current benchmark history', () => {
  const stock = series(0.001), benchmark = series(0.0001);
  assert.ok(relativeStrength(stock,benchmark) > 0);
  assert.equal(relativeStrength(stock,benchmark.slice(0,-1)), null);
  assert.equal(relativeStrength(stock.slice(0,100),benchmark), null);
  assert.equal(relativeStrength(stock,stock), 0);
});

test('strong setup needs confirmation and all gates', () => {
  const rows = series(0.001), benchmark = series(-0.001);
  const analysis = {metrics:{price:102,atrMultiple:2}};
  const result = scoreSetup(rows,analysis,base,patterns,benchmark);
  assert.equal(Object.values(weights).reduce((a,b) => a+b,0),100);
  assert.equal(result.status,'Strong setup');
  assert.ok(result.score >= 80 && result.score <= 100);
  assert.ok(result.gates.every(g => g.pass === true));
  assert.equal(scoreSetup(rows,{metrics:{price:112,atrMultiple:2}},base,patterns,benchmark).status,'Filtered out');
  assert.equal(scoreSetup(rows,analysis,base,{...patterns,volume:{...patterns.volume,status:'Failed Breakout'}},benchmark).status,'Filtered out');
});

test('missing data cannot produce a strong setup', () => {
  const result = scoreSetup(series(0.001),{metrics:{price:102,atrMultiple:2}},base,patterns,null);
  assert.equal(result.status,'Incomplete data');
  assert.equal(result.components.find(c => c.key === 'relative').value,null);
  assert.equal(result.gates.find(g => g.label === 'Positive relative strength').pass,null);
});
