// Fetch the latest published NSE delivery report and daily bulk-deal tape.
// Node.js 22+, no third-party dependencies.
const fs = require('node:fs/promises');
const path = require('node:path');
const MTO = 'https://nsearchives.nseindia.com/archives/equities/mto/MTO_';
const BULK = 'https://archives.nseindia.com/content/equities/bulk.csv';
const MONTHS = ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
const DAY = 86400000;

function istDate(now = new Date()) {
  return new Date(now.getTime() + 330 * 60000).toISOString().slice(0,10);
}
function parseNseDate(s) {
  const m = /^(\d{2})-([A-Z]{3})-(\d{4})$/i.exec(String(s).trim());
  if (!m) return null;
  const month = MONTHS.indexOf(m[2].toUpperCase()) + 1;
  const iso = m[3] + '-' + String(month).padStart(2,'0') + '-' + m[1];
  if (!month || !Number.isFinite(Date.parse(iso + 'T00:00:00Z'))) return null;
  return new Date(iso + 'T00:00:00Z').toISOString().slice(0,10) === iso ? iso : null;
}
function dateStamp(iso) {
  const [y,m,d] = iso.split('-'); return d + m + y;
}
function ageDays(iso, today) {
  return (Date.parse(today + 'T00:00:00Z') - Date.parse(iso + 'T00:00:00Z')) / DAY;
}
// CSV reader handles quoted commas, escaped quotes and embedded line breaks.
function csvRows(text) {
  const rows = []; let row = [], field = '', quoted = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i=0;i<text.length;i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i+1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && !field) quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i+1] === '\n') i++;
      row.push(field); if (row.some(v => v.trim())) rows.push(row);
      row = []; field = '';
    } else field += c;
  }
  if (quoted) throw new Error('Unclosed CSV quote');
  row.push(field); if (row.some(v => v.trim())) rows.push(row);
  return rows;
}
function parseMto(text, expectedDate) {
  const rows = csvRows(text);
  if (!rows[0]?.[0]?.includes('Security Wise Delivery Position')) throw new Error('Not an MTO report');
  const date = parseNseDate(/Trade Date <([^>]+)>/i.exec(rows[2]?.join(',') || '')?.[1]);
  if (!date || date !== expectedDate || rows[1]?.[2]?.trim() !== dateStamp(date))
    throw new Error('MTO trade date mismatch');
  const delivery = {};
  for (const row of rows.slice(4)) {
    if (row[0]?.trim() !== '20' || row[3]?.trim() !== 'EQ') continue;
    const symbol = row[2]?.trim().toUpperCase();
    const qty = Number(row[5]), pct = Number(row[6]);
    if (!/^[A-Z0-9&.-]+$/.test(symbol || '') || !row[5]?.trim() ||
        !row[6]?.trim() || !Number.isFinite(qty) || qty < 0 ||
        !Number.isFinite(pct) || pct < 0 || pct > 100) continue;
    delivery[symbol] = {pct, qty};
  }
  if (!Object.keys(delivery).length) throw new Error('No EQ delivery rows');
  return {tradeDate:date, delivery};
}
function parseBulk(text, today) {
  const rows = csvRows(text), header = (rows.shift() || []).map(s => s.trim().toLowerCase());
  const index = name => header.indexOf(name);
  const di=index('date'), si=index('symbol'), side=index('buy/sell'),
    qi=index('quantity traded'), pi=header.findIndex(x => x.includes('avg. price')),
    ci=index('client name');
  if ([di,si,side,qi].some(i => i < 0)) throw new Error('Unexpected bulk CSV header');
  const records = rows.map(r => ({date:parseNseDate(r[di]), symbol:r[si]?.trim().toUpperCase(),
    side:r[side]?.trim().toUpperCase(), qty:Number(r[qi]),
    price:pi >= 0 && r[pi]?.trim() ? Number(r[pi]) : null, client:ci >= 0 ? r[ci]?.trim() : ''}))
    .filter(r => r.date && ageDays(r.date,today) >= 0 && ageDays(r.date,today) <= 7 &&
      /^[A-Z0-9&.-]+$/.test(r.symbol || '') && ['BUY','SELL'].includes(r.side) && Number.isFinite(r.qty) && r.qty > 0);
  if (!records.length) throw new Error('Bulk CSV has no recent valid records');
  const bulkTradeDate = records.reduce((d,r) => r.date > d ? r.date : d, '');
  const bulk = {};
  for (const r of records.filter(r => r.date === bulkTradeDate)) {
    if (!bulk[r.symbol] || r.qty > bulk[r.symbol].qty) {
      const {symbol, ...deal} = r;
      if (!Number.isFinite(deal.price)) deal.price = null;
      bulk[symbol] = deal;
    }
  }
  return {bulkTradeDate, bulk};
}
async function getText(url) {
  for (let attempt=0;attempt<2;attempt++) {
    const res = await fetch(url, {signal:AbortSignal.timeout(15000),
      headers:{'User-Agent':'Mozilla/5.0 NSE-Delivery-Updater/1.0', Accept:'text/csv,text/plain,*/*'}});
    if ((res.status === 429 || res.status >= 500) && attempt === 0) {
      await new Promise(r => setTimeout(r, 2000)); continue;
    }
    if (!res.ok) { const e = new Error('HTTP ' + res.status); e.status = res.status; throw e; }
    return await res.text();
  }
}
async function latestDelivery(today, fetchText = getText) {
  let lastError;
  for (let offset=0;offset<14;offset++) {
    const date = new Date(Date.parse(today + 'T00:00:00Z') - offset*DAY).toISOString().slice(0,10);
    try {
      const report = parseMto(await fetchText(MTO + dateStamp(date) + '.DAT'), date);
      if (Object.keys(report.delivery).length < 100) throw new Error('Suspiciously small MTO report');
      return report;
    } catch (e) {
      lastError = e;
      // Missing archive days may return 404 or an HTML error page.
      // Stop on access denial or network failure instead of bypassing controls.
      if (e.status === 403 || e.status === 429 || e.name === 'TypeError' || e.name === 'TimeoutError') throw e;
    }
  }
  throw new Error('No valid delivery report in 14 days: ' + (lastError?.message || 'unknown error'));
}
async function update({today = istDate(), fetchText = getText, file = path.join(__dirname,'delivery_bulk.json'), dryRun = false} = {}) {
  let old = {};
  try { old = JSON.parse(await fs.readFile(file,'utf8')); } catch (e) {
    if (e.code !== 'ENOENT') throw new Error('Cannot read existing JSON: ' + e.message);
  }
  const report = await latestDelivery(today, fetchText);
  if (ageDays(report.tradeDate, today) > 7)
    throw new Error('Latest delivery report is over 7 calendar days old; preserving existing file');
  if (old.tradeDate && old.tradeDate > report.tradeDate)
    throw new Error('Refusing to replace newer delivery data with an older report');
  let bulk = old.bulk || {}, bulkTradeDate = old.bulkTradeDate ||
    Object.values(bulk).map(r => r.date).filter(Boolean).sort().at(-1) || null;
  let bulkAvailable = false, warning = null;
  try {
    const incoming = parseBulk(await fetchText(BULK), today);
    if (bulkTradeDate && incoming.bulkTradeDate < bulkTradeDate)
      throw new Error('Bulk tape older than saved data');
    ({bulk, bulkTradeDate} = incoming); bulkAvailable = true;
  } catch (e) { warning = 'Bulk data unavailable: ' + e.message; }
  const data = {...report, deliveryAvailable:true, bulkAvailable, bulkTradeDate, bulk,
    sources:{delivery:'NSE MTO archive', bulk:BULK}};
  const previous = {...old}; delete previous.generatedAt;
  const changed = JSON.stringify(previous) !== JSON.stringify(data);
  if (changed && !dryRun) {
    const tmp = file + '.tmp-' + process.pid;
    try {
      await fs.writeFile(tmp, JSON.stringify({generatedAt:new Date().toISOString(), ...data}) + '\n', 'utf8');
      await fs.rename(tmp, file);
    } finally { await fs.rm(tmp, {force:true}); }
  }
  return {tradeDate:report.tradeDate, symbols:Object.keys(report.delivery).length,
    bulkTradeDate, bulkAvailable, changed, warning, dryRun};
}
module.exports = {istDate, parseNseDate, csvRows, parseMto, parseBulk, latestDelivery, update};
if (require.main === module) {
  update({dryRun:process.argv.includes('--dry-run')}).then(result => {
    console.log(JSON.stringify(result,null,2));
    if (result.warning) console.warn(result.warning);
  }).catch(e => { console.error('Delivery update failed:',e.message); process.exitCode = 1; });
}
