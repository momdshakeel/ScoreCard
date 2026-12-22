const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {istDate, parseNseDate, csvRows, parseMto, parseBulk, latestDelivery, update} = require('../update-delivery.cjs');
const mto = 'Security Wise Delivery Position - Compulsory Rolling Settlement\n' +
  '10,MTO,21122026,123,456\nTrade Date <21-DEC-2026>,Settlement Type <N>\n' +
  'Record Type,Sr No,Name of Security,Quantity Traded,Deliverable Quantity,%\n' +
  Array.from({length:110}, (_,i) => '20,' + (i+1) + ',TEST' + i + ',EQ,100,60,60.00').join('\n');
const bulk = 'Date,Symbol,Security Name,Client Name,Buy/Sell,Quantity Traded,Trade Price / Wght. Avg. Price,Remarks\n' +
  '21-DEC-2026,TEST1,"A, B","Client ""A""",BUY,100,12.5,-\n' +
  '21-DEC-2026,TEST1,A,B,SELL,200,13,-\n';
const fetchFixture = async url => {
  if (url.includes('bulk.csv')) return bulk;
  if (url.includes('21122026')) return mto;
  throw Object.assign(new Error('Not found'), {status:404});
};

test('NSE dates and quoted CSV parse correctly', () => {
  assert.equal(istDate(new Date('2026-12-21T20:00:00Z')), '2026-12-22');
  assert.equal(parseNseDate('31-FEB-2026'), null);
  assert.deepEqual(csvRows('"A, B","C ""D"""\r\n'), [['A, B','C "D"']]);
  assert.equal(parseMto(mto,'2026-12-21').delivery.TEST1.pct, 60);
  assert.throws(() => parseMto(mto,'2026-12-22'), /date mismatch/);
  const b = parseBulk(bulk,'2026-12-22');
  assert.equal(b.bulkTradeDate,'2026-12-21');
  assert.equal(b.bulk.TEST1.side,'SELL');
});

test('finds the latest published report and writes atomically without regression', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'nse-test-'));
  const file = path.join(dir,'delivery_bulk.json');
  try {
    assert.equal((await latestDelivery('2026-12-22',fetchFixture)).tradeDate,'2026-12-21');
    const first = await update({today:'2026-12-22',fetchText:fetchFixture,file});
    assert.equal(first.changed,true);
    const second = await update({today:'2026-12-22',fetchText:fetchFixture,file});
    assert.equal(second.changed,false);
    const before = await fs.readFile(file,'utf8');
    await assert.rejects(update({today:'2026-12-22',file,
      fetchText:async () => { throw Object.assign(new Error('Forbidden'),{status:403}); }}));
    assert.equal(await fs.readFile(file,'utf8'),before);
  } finally {
    await fs.unlink(file).catch(() => {});
    await fs.rmdir(dir);
  }
});

test('bulk failure preserves prior tape and marks it unavailable', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'nse-test-'));
  const file = path.join(dir,'delivery_bulk.json');
  try {
    await fs.writeFile(file, JSON.stringify({tradeDate:'2026-12-21',bulk:{TEST1:{date:'2026-12-21',side:'BUY',qty:1}}}));
    const result = await update({today:'2026-12-22',file,fetchText:async url => {
      if (url.includes('bulk.csv')) throw new Error('Unavailable');
      return fetchFixture(url);
    }});
    const data = JSON.parse(await fs.readFile(file,'utf8'));
    assert.equal(result.bulkAvailable,false);
    assert.equal(data.bulk.TEST1.side,'BUY');
  } finally {
    await fs.unlink(file).catch(() => {});
    await fs.rmdir(dir);
  }
});
