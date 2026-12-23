const test = require('node:test');
const assert = require('node:assert/strict');
const {scoreSetup, relativeStrength, weights, withMF, withRating} = require('../scoring.js');
const day = 86400000;
function series(rate) {
  return Array.from({length:300}, (_,i) => ({t:1700000000000+i*day,c:100*(1+rate)**i}));
}
const base = {ttDetails:{c1:true,c2:true,c3:true,c4:true,c5:true,c6:true,c7:true},
  institutional:{liquidity:{avgTurnover20:8e7}}};
const patterns = {vcp:{available:true,ready:true,score:100,contractions:[{},{}],pivot:100},
  volume:{available:true,status:'Strong Breakout',score:100,pivot:100}};
const stage = {stage:2,phase:'Early',volumeConfirmed:true};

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
  const result = scoreSetup(rows,analysis,base,patterns,benchmark,stage);
  assert.equal(Object.values(weights).reduce((a,b) => a+b,0),100);
  assert.equal(result.status,'Strong setup');
  assert.ok(result.score >= 80 && result.score <= 100);
  assert.ok(result.gates.every(g => g.pass === true));
  assert.equal(scoreSetup(rows,{metrics:{price:112,atrMultiple:2}},base,patterns,benchmark,stage).status,'Filtered out');
  assert.equal(scoreSetup(rows,analysis,base,{...patterns,volume:{...patterns.volume,status:'Failed Breakout'}},benchmark,stage).status,'Filtered out');
});

test('missing data cannot produce a strong setup', () => {
  const result = scoreSetup(series(0.001),{metrics:{price:102,atrMultiple:2}},base,patterns,null,stage);
  assert.equal(result.status,'Incomplete data');
  assert.equal(result.components.find(c => c.key === 'relative').value,null);
  assert.equal(result.gates.find(g => g.label === 'Positive relative strength').pass,null);
});
test('non-advancing and unknown stages cannot be strong setups', () => {
  const rows = series(0.001), bench = series(-0.001), analysis = {metrics:{price:102,atrMultiple:2}};
  for (const n of [1,3,4]) {
    const result = scoreSetup(rows,analysis,base,patterns,bench,{stage:n});
    assert.equal(result.status,'Filtered out');
    assert.equal(result.gates.find(g => g.label === 'Weinstein Stage 2').pass,false);
  }
  assert.equal(scoreSetup(rows,analysis,base,patterns,bench).status,'Incomplete data');
});

test('MF contributes up to five points and limited data is neutral', () => {
  const setup = scoreSetup(series(.001), {metrics:{price:102,atrMultiple:2}}, base, patterns, series(-.001), stage, 100);
  const signal = {score:100, participatingSchemes:4, participatingAmcs:2};
  const high = withMF(setup, signal), low = withMF(setup, {...signal,score:0});
  assert.equal(high.components.find(c => c.key === 'mf').points, 5);
  assert.equal(low.components.find(c => c.key === 'mf').points, 0);
  assert.equal(high.score - low.score, 5);
  assert.equal(withMF(setup, {...signal,participatingAmcs:1}).components.find(c => c.key === 'mf').points, 2.5);
  assert.equal(withMF(high, null).metrics.mfScore, null);
  assert.equal(withRating(high, 80).metrics.mfScore, 100);
  assert.equal(withMF(high, signal).score, high.score);
});

test('MF cannot promote a technically sub-80 setup to strong', () => {
  const setup = scoreSetup(series(.001), {metrics:{price:102,atrMultiple:2}}, base, patterns, series(-.001), stage, 100);
  const weakened = {...setup, components:setup.components.map(c => c.key === 'relative'
    ? {...c, points:0, value:0} : c)};
  const result = withMF(weakened, {score:100,participatingSchemes:3,participatingAmcs:2});
  assert.notEqual(result.status, 'Strong setup');
});
