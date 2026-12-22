const test = require('node:test');
const assert = require('node:assert/strict');
const modulePromise = import('../worker.js');
const fixture = `<h1>Example Ltd</h1>
<ul id="top-ratios"><li><span class="name">Stock P/E</span><span class="value"><span class="number">118</span></span></li>
<li><span class="name">ROE</span><span class="number">15.4</span></li></ul>
<section id="quarters"><table>
<tr><th></th><th>Sep 2025</th><th>Sep 2026</th></tr>
<tr><td>Sales</td><td>537</td><td>659</td></tr>
<tr><td>EPS in Rs</td><td>4.00</td><td>4.63</td></tr></table></section>
<section id="profit-loss"><table><tr><th></th><th>Mar 2025</th><th>Mar 2026</th></tr>
<tr><td>EPS in Rs</td><td>8.16</td><td>16.48</td></tr></table></section>
<table><tr><th colspan="2">Compounded Sales Growth</th></tr>
<tr><td>5 Years:</td><td>24%</td></tr><tr><td>10 Years:</td><td>%</td></tr></table>`;

test('parses Screener tables, ratios and missing values', async () => {
  const {parseScreener} = await modulePromise;
  const d = parseScreener(fixture,'EXAMPLE','Consolidated');
  assert.deepEqual(d.quarterly[0],{period:'2026-09',eps:4.63,sales:659});
  assert.deepEqual(d.annual[0],{year:2026,eps:16.48});
  assert.deepEqual(d.ratios,{pe:118,roe:15.4});
  assert.equal(d.growth.sales['5Y'],24);
  assert.equal(d.growth.sales['10Y'],null);
});

test('rejects invalid symbols and falls back to standalone', async () => {
  const {default:worker} = await modulePromise;
  const invalid = await worker.fetch(new Request('https://worker.test/?fundamentals=..%2Fbad'));
  assert.equal(invalid.status,400);
  const original = global.fetch;
  const urls = [];
  try {
    global.fetch = async url => {
      urls.push(url);
      return url.endsWith('consolidated/') ? new Response('',{status:404}) : new Response(fixture);
    };
    const res = await worker.fetch(new Request('https://worker.test/?fundamentals=EXAMPLE'));
    assert.equal(res.status,200);
    assert.equal((await res.json()).statementType,'Standalone');
    assert.deepEqual(urls,['https://www.screener.in/company/EXAMPLE/consolidated/','https://www.screener.in/company/EXAMPLE/']);
  } finally { global.fetch = original; }
});
