const test = require('node:test');
const assert = require('node:assert/strict');
const {relativeVolume, detectVCP, detectVolumeBreakout, analyzePatterns} = require('../patterns.js');

const bar = (c, v = 100) => ({o:c, h:c+0.2, l:c-0.2, c, v});
function contracting() {
  const anchors = [[0,75],[45,100],[55,80],[65,99],[74,90],[82,98],[89,94.5],[99,97.5]];
  const rows = [];
  for (let s=0;s<anchors.length-1;s++) {
    const [a,lo] = anchors[s], [b,hi] = anchors[s+1];
    for (let i=a;i<b;i++) rows.push(bar(lo + (hi-lo)*(i-a)/(b-a), i >= 95 ? 50 : 100));
  }
  rows.push(bar(97.5,50));
  return rows;
}

test('RVOL excludes the signal bar and handles missing volume baseline', () => {
  const rows = Array.from({length:51}, () => bar(100));
  rows[50].v = 200;
  assert.equal(relativeVolume(rows,50), 2);
  assert.equal(relativeVolume(rows,49), null);
  rows.slice(0,50).forEach(r => r.v = 0);
  assert.equal(relativeVolume(rows,50), null);
});

test('confirmed and failed breakout use pivot, volume and close strength', () => {
  const rows = Array.from({length:60}, () => bar(99.9));
  rows.push({o:100,h:101,l:99,c:100.5,v:200});
  const base = {lastBreakout:{pivot:100,bar:60}};
  const result = detectVolumeBreakout(rows,base,null);
  assert.equal(result.status, 'Strong Breakout');
  assert.equal(result.rvol, 2);
  assert.equal(result.score, 100);
  rows.push(bar(99.5));
  assert.equal(detectVolumeBreakout(rows,base,null).status, 'Failed Breakout');
  rows[60].v = 110;
  rows.pop();
  assert.equal(detectVolumeBreakout(rows,base,null).status, 'Weak Breakout');
});

test('VCP requires tightening, dry volume, proximity and trend', () => {
  const rows = contracting();
  const vcp = detectVCP(rows,true);
  assert.equal(vcp.ready,true);
  assert.equal(vcp.score,100);
  assert.equal(vcp.contractions.length,3);
  assert.ok(vcp.contractions[0].depth > vcp.contractions[1].depth);
  assert.ok(vcp.contractions[1].depth > vcp.contractions[2].depth);
  assert.equal(detectVCP(rows,false).ready,false);
  rows.slice(-5).forEach(r => r.v = 120);
  assert.equal(detectVCP(rows,true).ready,false);
});

test('VCP breakout preserves pre-breakout setup and handles short history', () => {
  const rows = contracting();
  const pivot = detectVCP(rows,true).pivot;
  rows.push({o:pivot,h:pivot+1,l:pivot-1,c:pivot+0.7,v:250});
  const result = analyzePatterns(rows,{ttDetails:{count:8}});
  assert.equal(result.volume.source,'VCP');
  assert.equal(result.volume.status,'Strong Breakout');
  assert.equal(result.vcp.ready,true);
  assert.equal(detectVCP(rows.slice(0,20),true).available,false);
  assert.equal(detectVolumeBreakout(rows.slice(0,20),null,null).score,null);
});
