const test = require('node:test');
const assert = require('node:assert/strict');
const mf = require('../mf.js');
const snapshot = require('../mf_holdings.json');

test('published snapshot has coverage and finite quantities', () => {
  assert.ok(mf.validate(snapshot));
  assert.equal(snapshot.schemesCompared, snapshot.schemesExpected);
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
