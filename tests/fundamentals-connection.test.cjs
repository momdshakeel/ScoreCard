const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('chart selection loads fundamentals from the configured Worker', async () => {
  const html = fs.readFileSync('index.html','utf8');
  const config = html.match(/const CUSTOM_PROXY = '([^']+)';\s*window\.NSE_WORKER_URL = CUSTOM_PROXY;/);
  assert.ok(config, 'dashboard must expose the Worker URL');
  const elements = new Map();
  function element() {
    return {value:'', textContent:'', children:[], handlers:{}, open:false,
      addEventListener(type,fn) { this.handlers[type] = fn; },
      append(...nodes) { this.children.push(...nodes); },
      replaceChildren(...nodes) { this.children = nodes; },
      showModal() { this.open = true; },
      close() { this.open = false; this.handlers.close?.(); },
      click() { return this.handlers.click?.({target:this}); }};
  }
  const doc = {
    handlers:{},
    getElementById(id) { if (!elements.has(id)) elements.set(id,element()); return elements.get(id); },
    querySelector(s) { return this.getElementById(s); },
    createElement() { return element(); },
    addEventListener(type,fn) { this.handlers[type] = fn; }
  };
  let requested;
  const context = vm.createContext({document:doc, NSE_WORKER_URL:config[1], URL, AbortController,
    setTimeout, clearTimeout, localStorage:{getItem(){return null;}},
    fetch:async url => {
      requested = String(url);
      return {ok:true,json:async () => ({symbol:'SAILIFE',company:'Sai Life',
        quarterly:[{period:'2026-09',eps:4.63,sales:659},{period:'2025-09',eps:5,sales:700}],
        annual:[],ratios:{pe:118,roe:15.4},growth:{sales:{'5Y':-12}}})};
    }});
  vm.runInContext(fs.readFileSync('fundamentals.js','utf8'),context);
  doc.handlers['stock-analyzed']({detail:{symbol:'SAILIFE'}});
  doc.getElementById('openFundamentals').click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requested,config[1] + '/?fundamentals=SAILIFE');
  assert.equal(doc.getElementById('fundSnapshot').hidden,false,doc.getElementById('fundStatus').textContent);
  assert.match(doc.getElementById('fundCompany').textContent,/Sai Life/);
  const cells = doc.getElementById('fundQuarterly').children[0].children;
  assert.equal(cells[1].className,'fund-positive');
  assert.equal(cells[2].className,'fund-negative');
  assert.equal(doc.getElementById('fundQuarterly').children[1].children[2].className,'fund-neutral');
  assert.equal(doc.getElementById('fundDialog').open,true);
  doc.getElementById('closeFundamentals').click();
  assert.equal(doc.getElementById('fundDialog').open,false);
});
