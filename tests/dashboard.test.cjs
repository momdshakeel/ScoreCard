const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function setup() {
  const elements = new Map(), storage = new Map(), events = new Map();
  class Element {
    constructor() {
      this.value = ''; this.checked = false; this.dataset = {}; this.handlers = {};
      this.classList = { toggle() {}, contains() { return false; } };
    }
    addEventListener(type, fn) { (this.handlers[type] ||= []).push(fn); }
    fire(type, extra = {}) { for (const fn of this.handlers[type] || []) fn({target:this, ...extra}); }
    setAttribute() {}
    querySelectorAll() { return []; }
    append() {}
    replaceChildren() {}
    focus() {}
    closest() { return null; }
  }
  const get = id => {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id);
  };
  const document = {
    documentElement:{dataset:{}}, body:new Element(), getElementById:get,
    createElement:() => new Element(), createTextNode:t => t,
    querySelector:s => s === '.tab-nav' ? new Element() : new Element(),
    querySelectorAll:() => [],
    addEventListener:(type,fn) => events.set(type,fn),
    dispatchEvent:e => { if (events.has(e.type)) events.get(e.type)(e); }
  };
  const localStorage = {
    getItem:k => storage.get(k) ?? null,
    setItem:(k,v) => storage.set(k,v)
  };
  const window = {addEventListener() {}, ScorecardApp:{checklistData:[]}};
  const context = {document,window,localStorage, Event:class {constructor(type){this.type=type;}}, console};
  vm.runInNewContext(fs.readFileSync('dashboard.js','utf8'), context);
  return {get, storage, document, api:window.ScanDashboard};
}

test('filters combine score-independent criteria and watchlist', () => {
  const {get,api} = setup();
  const stock = {symbol:'TCS',baseStatus:'Breakout',deliveryPct:72,ttCount:8};
  get('baseFilter').value = 'Breakout';
  get('deliveryFilter').value = '70';
  get('trendFilter').value = '8';
  get('watchOnly').checked = true;
  assert.equal(api.matches(stock), false);
  api.toggleWatch('TCS');
  assert.equal(api.matches(stock), true);
  assert.equal(api.matches({...stock,deliveryPct:null}), false);
  get('deliveryFilter').value = 'missing';
  assert.equal(api.matches({...stock,deliveryPct:null}), true);
});

test('theme, watchlist and preset preferences persist', () => {
  const {get,storage,document,api} = setup();
  get('themeToggle').fire('click');
  assert.equal(document.documentElement.dataset.theme, 'dark');
  api.toggleWatch('TCS');
  assert.deepEqual(JSON.parse(storage.get('nse_watchlist_v1')), ['TCS']);
  get('baseFilter').value = 'Base';
  get('scanThreshold').value = '85';
  get('presetName').value = 'My filter';
  get('savePreset').fire('click');
  const preset = JSON.parse(storage.get('nse_filter_presets_v1'))['My filter'];
  assert.equal(preset.baseFilter, 'Base');
  assert.equal(preset.scanThreshold, '85');
});

test('pattern filters handle confirmed, ready and older saved scans', () => {
  const {get,api} = setup();
  const stock = {symbol:'TCS', patterns:{
    volume:{status:'Strong Breakout'}, vcp:{ready:true,score:100}
  }};
  get('volumeFilter').value = 'confirmed';
  get('vcpFilter').value = 'ready';
  assert.equal(api.matches(stock), true);
  assert.equal(api.matches({symbol:'TCS'}), false);
  get('volumeFilter').value = '';
  get('vcpFilter').value = '70';
  assert.equal(api.matches({...stock,patterns:{vcp:{score:65}}}), false);
});
