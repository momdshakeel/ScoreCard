const test = require('node:test');
const assert = require('node:assert/strict');
const mf = require('../mf.js');
const snapshot = require('../mf_holdings.json');
const fs = require('node:fs');
const vm = require('node:vm');

test('scoring signals require recent data and sufficient coverage', () => {
  const signal = {score:70, participatingSchemes:3, participatingAmcs:2};
  const data = {asOf:'2026-11', stocks:{ABC:{accumulation:signal}}};
  const now = new Date('2026-12-15T00:00:00Z');
  assert.deepEqual(mf.scoringSignal(data, 'ABC', now), signal);
  assert.equal(mf.scoringSignal({...data,asOf:'2026-08'}, 'ABC', now), null);
  assert.equal(mf.scoringSignal({...data,asOf:'2027-01'}, 'ABC', now), null);
  assert.equal(mf.scoringSignal(data, 'OTHER', now), null);
  assert.equal(mf.scoringSignal({...data,stocks:{ABC:{accumulation:{...signal,participatingAmcs:1}}}}, 'ABC', now), null);
});

test('published snapshot has coverage and finite quantities', () => {
  assert.ok(mf.validate(snapshot));
  assert.equal(snapshot.schemesCompared + (snapshot.pendingSchemes || []).length, snapshot.schemesExpected);
  assert.equal(snapshot.schemeIds.length, snapshot.schemesCompared);
  assert.ok(Object.keys(snapshot.stocks).length > 0);
  for (const row of Object.values(snapshot.stocks)) {
    assert.ok(Number.isFinite(row.delta3m));
    assert.ok(row.change3mPct === null || Number.isFinite(row.change3mPct));
  }
});

test('labels distinguish new positions, zero and unavailable', () => {
  assert.equal(mf.label(null), '—');
  assert.equal(mf.label({baseline3mQty: 0, currentQty: 10}), 'New');
  assert.equal(mf.label({baseline3mQty: 10, currentQty: 10, change3mPct: 0}), '0.0%');
  assert.equal(mf.label({baseline3mQty: 10, currentQty: 12, change3mPct: 20}), '+20.0%');
  assert.equal(mf.validate({version: 1, stocks: {}}), false);
});

test('filters distinguish increases, decreases, new and missing holdings', () => {
  const added = {baseline3mQty: 0, currentQty: 10, delta3m: 10};
  const sold = {baseline3mQty: 10, currentQty: 0, delta3m: -10};
  assert.equal(mf.matchesRow(added, 'up'), true);
  assert.equal(mf.matchesRow(added, 'new'), true);
  assert.equal(mf.matchesRow(sold, 'down'), true);
  assert.equal(mf.matchesRow(sold, 'new'), false);
  assert.equal(mf.matchesRow(null, 'up'), false);
  assert.equal(mf.matchesRow(null, ''), true);
});

test('signal display handles limited and scored snapshots', () => {
  assert.equal(mf.signalLabel(null), 'Limited');
  assert.equal(mf.signalLabel({accumulation:{score:80}}), '80/100');
  assert.equal(mf.matchesSignal('MISSING', 'limited'), true);
  assert.equal(mf.matchesSignal('MISSING', 'broad'), false);
});

test('versioned snapshot matches the published snapshot and includes signals', () => {
  const versioned = require('../mf_holdings_v2.json');
  assert.deepEqual(versioned, snapshot);
  assert.ok(mf.validate(versioned));
  assert.equal(mf.validate({...versioned, signalVersion:undefined}), false);
  assert.ok(Object.values(versioned.stocks).some(row => Number.isFinite(row.accumulation?.score)));
});

test('browser loads the versioned data and exposes signals after loading', async () => {
  let ready, requested;
  const status = {};
  const done = new Promise(resolve => { ready = resolve; });
  const window = {};
  const document = {getElementById:() => status, dispatchEvent:ready};
  const fetch = async (url, options) => {
    requested = [url, options.cache];
    return {ok:true, json:async () => snapshot};
  };
  vm.runInNewContext(fs.readFileSync('mf.js','utf8'), {window, document, fetch, Event:class {}});
  await done;
  assert.deepEqual(requested, ['mf_holdings_v2.json', 'no-cache']);
  assert.ok(window.NSEMF.get('ABB').accumulation);
  assert.match(status.textContent, /stocks scored/);
});
