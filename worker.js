// Parse the tables used by Screener's company pages. No arbitrary URL is accepted.
function textContent(html) {
  return String(html).replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)))
    .replace(/\s+/g, ' ').trim();
}
function section(html, id, tag) {
  const match = html.match(new RegExp('<' + tag + '\\b[^>]*\\bid=["\']' + id + '["\'][^>]*>([\\s\\S]*?)<\\/' + tag + '>', 'i'));
  return match ? match[1] : '';
}
function tableRows(html) {
  const rows = [];
  for (const row of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...row[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)].map(c => textContent(c[1]));
    if (cells.length) rows.push(cells);
  }
  return rows;
}
function numeric(value) {
  const s = String(value ?? '').replace(/,/g, '').trim();
  if (!/^[-+]?\d+(?:\.\d+)?\s*%?$/.test(s)) return null;
  return Number.parseFloat(s);
}
export function parseScreener(html, symbol, statementType) {
  const firstTable = s => (s.match(/<table\b[^>]*>[\s\S]*?<\/table>/i) || [''])[0];
  const q = tableRows(firstTable(section(html, 'quarters', 'section')));
  const a = tableRows(firstTable(section(html, 'profit-loss', 'section')));
  const find = (rows, re) => rows.find(r => re.test(r[0].replace(/\s*\+\s*$/, '').trim())) || [];
  const sales = find(q, /^(sales|revenue)$/i), eps = find(q, /^eps(?:\s+in\s+rs\.?)?$/i);
  const annualEps = find(a, /^eps(?:\s+in\s+rs\.?)?$/i);
  const months = {jan:'01',feb:'02',mar:'03',apr:'04',may:'05',jun:'06',jul:'07',aug:'08',sep:'09',oct:'10',nov:'11',dec:'12'};
  const quarterly = (q[0] || []).slice(1).map((label, i) => {
    const m = label.match(/^([a-z]{3})\s*[' -]?\s*(\d{4}|\d{2})$/i);
    if (!m || !months[m[1].toLowerCase()]) return null;
    const year = m[2].length === 2 ? '20' + m[2] : m[2];
    return {period:year + '-' + months[m[1].toLowerCase()], eps:numeric(eps[i+1]), sales:numeric(sales[i+1])};
  }).filter(Boolean).sort((x,y) => y.period.localeCompare(x.period)).slice(0,9);
  const annual = (a[0] || []).slice(1).map((label,i) => {
    const m = label.match(/(?:^|\s)(20\d{2})(?:$|\s)/);
    return m ? {year:Number(m[1]), eps:numeric(annualEps[i+1])} : null;
  }).filter(Boolean).sort((x,y) => y.year-x.year).slice(0,8);
  const top = section(html, 'top-ratios', 'ul');
  const ratios = {pe:null, roe:null};
  for (const li of top.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)) {
    const name = (li[1].match(/<span\b[^>]*class=["']name["'][^>]*>([\s\S]*?)<\/span>/i) || [,''])[1];
    const num = (li[1].match(/<span\b[^>]*class=["']number["'][^>]*>([\s\S]*?)<\/span>/i) || [,''])[1];
    if (/^stock p\/e$/i.test(textContent(name))) ratios.pe = numeric(textContent(num));
    if (/^roe$/i.test(textContent(name))) ratios.roe = numeric(textContent(num));
  }
  const growth = {};
  const titles = {'Compounded Sales Growth':'sales','Compounded Profit Growth':'profit','Stock Price CAGR':'price','Return on Equity':'roe'};
  const keys = {'10 Years':'10Y','5 Years':'5Y','3 Years':'3Y','1 Year':'1Y','TTM':'TTM','Last Year':'LastYear'};
  for (const table of html.matchAll(/<table\b[^>]*>[\s\S]*?<\/table>/gi)) {
    const rows = tableRows(table[0]), group = titles[rows[0]?.[0]];
    if (!group) continue;
    growth[group] = {};
    for (const [label,value] of rows.slice(1)) {
      const key = keys[label?.replace(/:$/, '')];
      if (key) growth[group][key] = numeric(value);
    }
  }
  const company = textContent((html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i) || [,''])[1]);
  return {symbol, company, statementType, asOf:new Date().toISOString().slice(0,10), quarterly, annual, ratios, growth};
}
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers:{'Content-Type':'application/json','Access-Control-Allow-Origin':'*','Cache-Control':'no-store'}
});
const indexHosts = ['https://www.niftyindices.com','https://niftyindices.com'];
async function requestIndex(host, startDate, endDate) {
  const name = 'NIFTY TOTAL MARKET';
  const res = await fetch(host + '/BackPage/getHistoricaldatatabletoString', {
    method:'POST', signal:AbortSignal.timeout(7000),
    headers:{'Content-Type':'application/json; charset=UTF-8',
      'Accept':'application/json, text/javascript, */*; q=0.01',
      'Origin':host, 'Referer':host + '/reports/historical-data',
      'X-Requested-With':'XMLHttpRequest',
      'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122.0.0.0 Safari/537.36'},
    body:JSON.stringify({cinfo:JSON.stringify({name,indexName:name,startDate,endDate})})
  });
  const contentType = res.headers.get('content-type') || '';
  const meta = {host, status:res.status, redirected:res.redirected,
    finalPath:res.url ? new URL(res.url).origin + new URL(res.url).pathname : null, contentType};
  if (!res.ok) return {meta, data:[]};
  const body = await res.text();
  try {
    const payload = JSON.parse(body);
    const data = Array.isArray(payload) ? payload :
      typeof payload.d === 'string' ? JSON.parse(payload.d) : payload.d;
    return {meta, data:Array.isArray(data) ? data : []};
  } catch {
    const title = (body.match(/<title[^>]*>([^<]{0,120})<\/title>/i) || [,''])[1].trim();
    return {meta:{...meta, title, outcome:'unexpected response'}, data:[]};
  }
}
// Report only response metadata, never upstream HTML or credentials.
async function debugTotalMarket() {
  const end = new Date(Date.now() + 19800000);
  const start = new Date(end.getTime() - 30*86400000);
  const format = d => String(d.getUTCDate()).padStart(2,'0') + '-' +
    ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getUTCMonth()] + '-' + d.getUTCFullYear();
  const results = await Promise.all(indexHosts.map(async host => {
    try {
      const {meta,data} = await requestIndex(host,format(start),format(end));
      return {...meta, rows:data.length, fields:data[0] ? Object.keys(data[0]) : []};
    } catch (e) { return {host, error:e.name || 'Error'}; }
  }));
  return json({build:'RS-DIAG-3', results});
}
// Fixed upstream and index name keep this endpoint from becoming a general proxy.
async function fetchTotalMarket() {
  const end = new Date(Date.now() + 19800000);
  end.setUTCHours(0,0,0,0);
  const format = d => String(d.getUTCDate()).padStart(2,'0') + '-' +
    ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getUTCMonth()] + '-' + d.getUTCFullYear();
  try {
    const batches = await Promise.all(Array.from({length:5}, async (_,i) => {
      const to = new Date(end.getTime() - i*365*86400000);
      const from = new Date(to.getTime() - 364*86400000);
      for (const host of indexHosts) {
        try {
          const {data} = await requestIndex(host,format(from),format(to));
          if (data.length) return data;
        } catch {}
      }
      throw new Error('Index history unavailable');
    }));
    const days = new Map();
    for (const row of batches.flat()) {
      const name = row.indexName || row.INDEX_NAME;
      if (name && String(name).toUpperCase() !== 'NIFTY TOTAL MARKET') continue;
      const t = Date.parse(String(row.HistoricalDate || '') + ' UTC');
      const c = Number(String(row.CLOSE ?? '').replace(/,/g,''));
      if (Number.isFinite(t) && c > 0) days.set(t,{t,c});
    }
    const rows = [...days.values()].sort((a,b) => a.t-b.t);
    if (rows.length < 253) throw new Error('Insufficient index history');
    return json({index:'Nifty Total Market', rows});
  } catch {
    return json({error:'Nifty Total Market history unavailable from Nifty Indices'},502);
  }
}
async function fetchFundamentals(symbol) {
  if (!/^[A-Z0-9][A-Z0-9&.-]{0,19}$/.test(symbol) || symbol.includes('..'))
    return json({error:'Invalid NSE symbol'},400);
  const attempts = [];
  for (const [suffix, type] of [['consolidated/','Consolidated'],['','Standalone']]) {
    const target = 'https://www.screener.in/company/' + encodeURIComponent(symbol) + '/' + suffix;
    try {
      const response = await fetch(target, {redirect:'manual', signal:AbortSignal.timeout(10000),
        headers:{'User-Agent':'Mozilla/5.0','Accept':'text/html'}});
      if (!response.ok) {
        attempts.push({statement:type, status:response.status});
        continue;
      }
      const data = parseScreener(await response.text(), symbol, type);
      if (data.quarterly.some(q => q.eps !== null || q.sales !== null) ||
          data.annual.some(a => a.eps !== null) || data.ratios.pe !== null || data.ratios.roe !== null)
        return json(data);
      attempts.push({statement:type, reason:'No recognized financial tables'});
    } catch (error) {
      attempts.push({statement:type, reason:error?.name === 'TimeoutError' ? 'Timeout' : 'Fetch or parsing failed'});
    }
  }
  return json({error:'Screener data unavailable for this symbol', attempts},502);
}
export default {
  async fetch(request) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, OPTIONS',
          'Access-Control-Allow-Headers': '*',
          'Access-Control-Max-Age': '86400',
        },
      });
    }

    if (request.method !== 'GET') return json({error:'Method not allowed'},405);
    if (url.searchParams.get('rsDebug') === '1') return debugTotalMarket();
    if (url.searchParams.get('rsBenchmark') === '1') return fetchTotalMarket();
    if (url.searchParams.has('fundamentals')) {
      return fetchFundamentals((url.searchParams.get('fundamentals') || '').trim().toUpperCase());
    }
    if (url.searchParams.get('health') === '1') {
      return new Response(JSON.stringify({
        ok: true,
        message: 'Yahoo proxy is running',
        time: new Date().toISOString(),
      }), {
        headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
      });
    }

    const target = url.searchParams.get('url');
    if (!target) {
      return new Response(JSON.stringify({ error: 'missing ?url=<encoded yahoo url>' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
      });
    }

    // Allow both chart and search endpoints on query1/query2
    if (!/^https:\/\/query[12]\.finance\.yahoo\.com\/(v8\/finance\/chart|v1\/finance\/search)/.test(target)) {
      return new Response(JSON.stringify({ error: 'only Yahoo Finance chart/search URLs allowed' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
      });
    }

    try {
      const upstream = await fetch(target, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
            '(KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
          'Accept': 'application/json,text/plain,*/*',
        },
        cf: { cacheTtl: 300, cacheEverything: true },
      });
      const body = await upstream.text();
      return new Response(body, {
        status: upstream.status,
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'public, max-age=300',
        },
      });
    } catch (e) {
      return new Response(JSON.stringify({ error: e.message }), {
        status: 502,
        headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
      });
    }
  },
};
