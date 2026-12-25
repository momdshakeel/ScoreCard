// Phase-1 chart drawing layer for Lightweight Charts v4.
// Drawings are stored in chart coordinates (time + price) so they stay anchored
// while scrolling, zooming or resizing. No external dependencies.
(function () {
  'use strict';

  const STORE_KEY = 'nse_chart_drawings_v1';
  const MAX_ITEMS = 200;
  const MAX_CONTEXTS = 100;
  const MAX_HISTORY = 60;
  const COLORS = ['#26a69a', '#ef5350', '#ffb300', '#2962ff'];
  const TOOLS = ['select', 'trend', 'horizontal', 'pctMove', 'dateRange', 'arrow', 'text', 'priceLabel'];

  function loadStore() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      const obj = raw ? JSON.parse(raw) : null;
      return obj && typeof obj === 'object' ? obj : {};
    } catch (e) { return {}; }
  }
  function saveStore(store) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch (e) { /* quota exceeded */ }
  }
  function normTime(t) {
    if (typeof t === 'number' && Number.isFinite(t)) return t;
    if (t && typeof t.year === 'number') return Math.floor(Date.UTC(t.year, t.month - 1, t.day) / 1000);
    return null;
  }
  function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  function distToSegment(p, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y;
    if (!dx && !dy) return dist(p, a);
    const u = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
    return dist(p, { x: a.x + u * dx, y: a.y + u * dy });
  }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function clonePoints(pts) { return (pts || []).map(p => ({ t: p.t, p: p.p })); }

  function create(opts) {
    const { chart, container, canvas, toolbar, getBarAtTime } = opts;
    if (!chart || !container || !canvas || !toolbar) return null;
    const ctx = canvas.getContext('2d');
    const store = loadStore();

    const state = {
      chart, series: opts.series || null, container, canvas, ctx, toolbar, getBarAtTime,
      key: '', items: [], visible: true, color: COLORS[0], width: 2,
      tool: null, selectedId: null, interaction: null, undoStack: [], redoStack: [],
      priceLines: new Map(), resizeObs: null, destroyed: false
    };

    function curEntry() {
      if (!store[state.key]) store[state.key] = { items: [], visible: true, color: state.color, width: state.width };
      return store[state.key];
    }
    function persist() {
      const e = curEntry();
      e.items = state.items.slice(0, MAX_ITEMS);
      e.visible = state.visible;
      e.color = state.color;
      e.width = state.width;
      const keys = Object.keys(store);
      if (keys.length > MAX_CONTEXTS) {
        keys.sort((a, b) => (store[b].ts || 0) - (store[a].ts || 0));
        keys.slice(MAX_CONTEXTS).forEach(k => { delete store[k]; });
      }
      e.ts = Date.now();
      saveStore(store);
    }
    function pushHistory(before) {
      state.undoStack.push(before);
      if (state.undoStack.length > MAX_HISTORY) state.undoStack.shift();
      state.redoStack = [];
      updateControls();
    }
    function beforeChange() { return JSON.stringify(state.items); }
    function setItems(next, recordHistory) {
      if (recordHistory) pushHistory(beforeChange());
      state.items = next;
      persist();
      syncPriceLines();
      redraw();
      updateControls();
    }

    function toX(t) {
      const x = state.chart.timeScale().timeToCoordinate(t);
      return typeof x === 'number' ? x : null;
    }
    function toY(p) {
      const y = state.series ? state.series.priceToCoordinate(p) : null;
      return typeof y === 'number' ? y : null;
    }
    function fromX(x) { return normTime(state.chart.timeScale().coordinateToTime(x)); }
    function fromY(y) { return state.series ? state.series.coordinateToPrice(y) : null; }
    function plotBounds() {
      const w = state.container.clientWidth || 800, h = state.container.clientHeight || 480;
      let axisW = 66, axisH = 26;
      try { axisW = state.chart.priceScale('right').width() || axisW; } catch (e) {}
      try { axisH = state.chart.timeScale().height() || axisH; } catch (e) {}
      return { w, h, clipW: Math.max(40, w - axisW), clipH: Math.max(40, h - axisH) };
    }
    function snapPoint(t, p, x, y) {
      const bar = typeof state.getBarAtTime === 'function' ? state.getBarAtTime(t) : null;
      if (bar) {
        let best = null, bestd = 9;
        for (const lv of [bar.h, bar.l, bar.c]) {
          if (!Number.isFinite(lv)) continue;
          const yy = toY(lv);
          if (yy == null) continue;
          const d = Math.abs(yy - y);
          if (d < bestd) { bestd = d; best = lv; }
        }
        if (best != null) p = best;
      }
      return { t, p };
    }
    function coordsOf(it) {
      return (it.points || []).map((pt, i) => {
        const x = toX(pt.t), y = toY(pt.p);
        return { t: pt.t, p: pt.p, x: typeof x === 'number' ? x : null, y: typeof y === 'number' ? y : null, i };
      });
    }

    function syncPriceLines() {
      if (!state.series || !state.chart) return;
      for (const line of state.priceLines.values()) {
        try { state.series.removePriceLine(line); } catch (e) {}
      }
      state.priceLines.clear();
      if (!state.visible) return;
      for (const it of state.items) {
        if (it.type !== 'priceLabel' || !it.points?.[0]) continue;
        const p = it.points[0].p;
        if (!Number.isFinite(p)) continue;
        try {
          const line = state.series.createPriceLine({
            price: p, color: it.color || state.color, lineWidth: it.width || state.width,
            lineStyle: 2 /* LineStyle.Dashed */, axisLabelVisible: true,
            title: it.text || 'Label'
          });
          state.priceLines.set(it.id, line);
        } catch (e) { /* series not ready */ }
      }
    }

    function drawArrowHead(a, b, color, width) {
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const len = clamp(9 + width * 2, 10, 16);
      state.ctx.beginPath();
      state.ctx.moveTo(b.x, b.y);
      state.ctx.lineTo(b.x - len * Math.cos(ang - 0.42), b.y - len * Math.sin(ang - 0.42));
      state.ctx.lineTo(b.x - len * Math.cos(ang + 0.42), b.y - len * Math.sin(ang + 0.42));
      state.ctx.closePath();
      state.ctx.fillStyle = color;
      state.ctx.fill();
    }
    function handleAt(x, y) {
      state.ctx.beginPath();
      state.ctx.arc(x, y, 4, 0, Math.PI * 2);
      state.ctx.fillStyle = '#ffffff';
      state.ctx.fill();
      state.ctx.lineWidth = 1.5;
      state.ctx.strokeStyle = '#1a6ed8';
      state.ctx.stroke();
    }

    function pctInfo(it) {
      const a = it.points?.[0], b = it.points?.[1];
      if (!a || !b || !Number.isFinite(a.p) || !Number.isFinite(b.p) || a.p <= 0) return null;
      const pct = (b.p / a.p - 1) * 100;
      const delta = b.p - a.p;
      const days = Math.round(Math.abs((b.t - a.t) / 86400));
      return {
        pct,
        head: (pct >= 0 ? '+' : '−') + Math.abs(pct).toFixed(1) + '%',
        sub: a.p.toFixed(2) + ' → ' + b.p.toFixed(2) + ' (' + (delta >= 0 ? '+' : '−') + Math.abs(delta).toFixed(2) + ')' + (days ? ' · ' + days + 'd' : '')
      };
    }
    function pctBadgeRect(a, b, info) {
      const c = state.ctx, { clipW, clipH } = plotBounds();
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      c.save();
      c.font = '700 13px Inter, system-ui, sans-serif';
      const w1 = c.measureText(info.head).width;
      c.font = '500 10px Inter, system-ui, sans-serif';
      const w2 = c.measureText(info.sub).width;
      c.restore();
      const w = Math.min(270, Math.ceil(Math.max(w1, w2)) + 16), h = 34;
      return {
        x: clamp(mx - w / 2, 4, Math.max(4, clipW - w - 4)),
        y: clamp(my - h - 10, 4, Math.max(4, clipH - h - 4)),
        w, h
      };
    }
    function drawPctBadge(r, info, color) {
      const c = state.ctx, dark = document.documentElement.dataset.theme === 'dark';
      c.save();
      c.globalAlpha = 0.96;
      c.fillStyle = dark ? '#1d2c40' : '#ffffff';
      c.fillRect(r.x, r.y, r.w, r.h);
      c.globalAlpha = 1;
      c.strokeStyle = color; c.lineWidth = 1.5;
      c.strokeRect(r.x, r.y, r.w, r.h);
      c.fillStyle = color;
      c.font = '700 13px Inter, system-ui, sans-serif';
      c.fillText(info.head, r.x + 7, r.y + 14);
      c.fillStyle = dark ? '#c5d3e6' : '#4a5f7a';
      c.font = '500 10px Inter, system-ui, sans-serif';
      c.fillText(info.sub, r.x + 7, r.y + 27);
      c.restore();
    }

    function drawItem(it, isSelected) {
      const c = state.ctx, pts = coordsOf(it);
      const color = it.color || state.color, width = it.width || state.width;
      const { clipW, clipH } = plotBounds();
      c.save();
      c.strokeStyle = color;
      c.fillStyle = color;
      c.lineWidth = width;
      c.lineCap = 'round';
      c.lineJoin = 'round';
      if (it.type === 'horizontal') {
        const y = pts[0]?.y;
        if (y != null) { c.beginPath(); c.moveTo(0, y); c.lineTo(clipW, y); c.stroke(); }
      } else if (it.type === 'pctMove') {
        const a = pts[0], b = pts[1], info = pctInfo(it);
        if (a && b && a.x != null && a.y != null && b.x != null && b.y != null && info) {
          const top = Math.min(a.y, b.y), h = Math.abs(b.y - a.y);
          const left = Math.min(a.x, b.x), w = Math.max(90, Math.abs(b.x - a.x));
          const bx = clamp(left + w / 2 - 45, 0, Math.max(0, clipW - 90));
          c.globalAlpha = 0.14;
          c.fillRect(bx, top, Math.min(w, clipW - bx), Math.max(2, h));
          c.globalAlpha = 1;
          c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
          for (const p of [a, b]) {
            c.beginPath(); c.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
            c.fillStyle = color; c.fill();
          }
          drawPctBadge(pctBadgeRect(a, b, info), info, color);
        }
      } else if (it.type === 'dateRange') {
        const x0 = pts[0]?.x, x1 = pts[1]?.x;
        if (x0 != null && x1 != null) {
          const left = Math.min(x0, x1), w = Math.abs(x1 - x0);
          c.globalAlpha = 0.16; c.fillRect(left, 0, w, clipH); c.globalAlpha = 1;
          c.beginPath();
          c.moveTo(left, 0); c.lineTo(left, clipH);
          c.moveTo(left + w, 0); c.lineTo(left + w, clipH);
          c.stroke();
        }
      } else if (it.type === 'trend' || it.type === 'arrow') {
        const a = pts[0], b = pts[1];
        if (a && b && a.x != null && a.y != null && b.x != null && b.y != null) {
          c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
          if (it.type === 'arrow') drawArrowHead(a, b, color, width);
        }
      } else if (it.type === 'text') {
        const a = pts[0];
        if (a && a.x != null && a.y != null) {
          c.font = '600 12px Inter, system-ui, sans-serif';
          const text = it.text || '';
          const tw = c.measureText(text).width;
          c.globalAlpha = 0.92;
          c.fillStyle = document.documentElement.dataset.theme === 'dark' ? '#1d2c40' : '#ffffff';
          c.fillRect(a.x - 4, a.y - 16, tw + 12, 22);
          c.globalAlpha = 1;
          c.strokeStyle = color; c.lineWidth = 1;
          c.strokeRect(a.x - 4, a.y - 16, tw + 12, 22);
          c.fillStyle = color;
          c.fillText(text, a.x + 2, a.y);
        }
      }
      // priceLabel is drawn natively by Lightweight Charts on the right price axis.
      if (isSelected && it.type !== 'priceLabel') {
        if (it.type === 'horizontal' && pts[0]?.y != null) handleAt(60, pts[0].y);
        else if (it.type === 'dateRange' && pts[0]?.x != null && pts[1]?.x != null) {
          handleAt(pts[0].x, 60); handleAt(pts[1].x, 60);
        } else {
          for (const p of pts) if (p.x != null && p.y != null) handleAt(p.x, p.y);
        }
      }
      c.restore();
    }

    function redraw() {
      if (state.destroyed || !state.chart) return;
      const { w, h, clipW, clipH } = plotBounds();
      if (w < 10 || h < 10) return;
      const dpr = window.devicePixelRatio || 1;
      const bw = Math.round(w * dpr), bh = Math.round(h * dpr);
      if (state.canvas.width !== bw || state.canvas.height !== bh) {
        state.canvas.width = bw; state.canvas.height = bh;
      }
      state.canvas.style.width = w + 'px';
      state.canvas.style.height = h + 'px';
      state.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      state.ctx.clearRect(0, 0, w, h);
      const capturing = state.tool !== null;
      state.canvas.style.display = capturing ? 'block' : 'none';
      state.canvas.style.pointerEvents = capturing ? 'auto' : 'none';
      if (!state.visible || !capturing) return;

      state.ctx.save();
      state.ctx.beginPath();
      state.ctx.rect(0, 0, clipW, clipH);
      state.ctx.clip();
      for (const it of state.items) drawItem(it, it.id === state.selectedId);
      if (state.interaction?.mode === 'draw') {
        const { type, start, current } = state.interaction;
        const end = current || start;
        drawItem({
          type, color: state.color, width: state.width, text: '',
          points: type === 'horizontal' ? [{ t: start.t, p: end.p }]
            : [{ t: start.t, p: start.p }, { t: end.t, p: end.p }]
        }, false);
      }
      state.ctx.restore();
    }

    function hitTest(x, y) {
      const { clipW, clipH } = plotBounds();
      for (let i = state.items.length - 1; i >= 0; i--) {
        const it = state.items[i], pts = coordsOf(it);
        if (it.type === 'horizontal') {
          if (pts[0]?.y != null && Math.abs(y - pts[0].y) <= 8) {
            return { id: it.id, handle: Math.abs(x - 60) < 14 ? 'p0' : 'body', item: it };
          }
        } else if (it.type === 'pctMove') {
          const a = pts[0], b = pts[1], info = pctInfo(it);
          if (!a || !b || a.x == null || a.y == null || b.x == null || b.y == null || !info) continue;
          if (dist({ x, y }, a) <= 10) return { id: it.id, handle: 'p0', item: it };
          if (dist({ x, y }, b) <= 10) return { id: it.id, handle: 'p1', item: it };
          const r = pctBadgeRect(a, b, info);
          if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
            return { id: it.id, handle: 'body', item: it };
          }
          if (distToSegment({ x, y }, a, b) <= 9) return { id: it.id, handle: 'body', item: it };
        } else if (it.type === 'dateRange') {
          const x0 = pts[0]?.x, x1 = pts[1]?.x;
          if (x0 == null || x1 == null) continue;
          const left = Math.min(x0, x1), right = Math.max(x0, x1);
          if (x >= left - 8 && x <= right + 8 && y <= clipH) {
            let handle = 'body';
            if (Math.abs(x - left) <= 8) handle = 'p0';
            else if (Math.abs(x - right) <= 8) handle = 'p1';
            return { id: it.id, handle, item: it };
          }
        } else if (it.type === 'trend' || it.type === 'arrow') {
          const a = pts[0], b = pts[1];
          if (!a || !b || a.x == null || a.y == null || b.x == null || b.y == null) continue;
          if (dist({ x, y }, a) <= 9) return { id: it.id, handle: 'p0', item: it };
          if (dist({ x, y }, b) <= 9) return { id: it.id, handle: 'p1', item: it };
          if (distToSegment({ x, y }, a, b) <= 8) return { id: it.id, handle: 'body', item: it };
        } else if (it.type === 'text') {
          const a = pts[0];
          if (!a || a.x == null || a.y == null) continue;
          state.ctx.save();
          state.ctx.font = '600 12px Inter, system-ui, sans-serif';
          const tw = state.ctx.measureText(it.text || '').width;
          state.ctx.restore();
          if (x >= a.x - 6 && x <= a.x + tw + 10 && y >= a.y - 18 && y <= a.y + 8) {
            return { id: it.id, handle: 'body', item: it };
          }
        } else if (it.type === 'priceLabel') {
          const y0 = pts[0]?.y;
          if (y0 != null && x >= clipW - 110 && Math.abs(y - y0) <= 12) {
            return { id: it.id, handle: 'body', item: it };
          }
        }
      }
      return null;
    }

    function promptLabel(x, y, type, startT, startP) {
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'draw-input';
      input.maxLength = 40;
      input.placeholder = type === 'priceLabel' ? 'Label e.g. BUY' : 'Text…';
      input.style.left = clamp(x, 6, (state.container.clientWidth || 800) - 180) + 'px';
      input.style.top = clamp(y - 14, 6, (state.container.clientHeight || 480) - 34) + 'px';
      state.container.appendChild(input);
      input.focus();
      let done = false;
      function finish(ok) {
        if (done) return;
        done = true;
        const text = input.value.trim();
        input.remove();
        if (!ok || !text) return;
        addItem({
          id: 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
          type, text, color: state.color, width: state.width,
          points: [{ t: startT, p: startP }]
        });
      }
      input.addEventListener('keydown', e => {
        e.stopPropagation();
        if (e.key === 'Enter') finish(true);
        else if (e.key === 'Escape') finish(false);
      });
      input.addEventListener('blur', () => finish(true));
    }

    function addItem(item) {
      setItems(state.items.concat(item), true);
      state.selectedId = null;
      redraw();
    }
    function deleteSelected() {
      if (!state.selectedId) return;
      setItems(state.items.filter(it => it.id !== state.selectedId), true);
      state.selectedId = null;
      redraw();
    }
    function undo() {
      if (!state.undoStack.length) return;
      state.redoStack.push(JSON.stringify(state.items));
      state.items = JSON.parse(state.undoStack.pop());
      state.selectedId = null;
      persist(); syncPriceLines(); redraw(); updateControls();
    }
    function redo() {
      if (!state.redoStack.length) return;
      state.undoStack.push(JSON.stringify(state.items));
      state.items = JSON.parse(state.redoStack.pop());
      state.selectedId = null;
      persist(); syncPriceLines(); redraw(); updateControls();
    }
    function clearAll() {
      if (!state.items.length) return;
      if (!window.confirm('Clear all drawings for this symbol, interval and chart type?')) return;
      setItems([], true);
      state.selectedId = null;
      redraw();
    }

    function localPoint(e) {
      const r = state.canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    }
    function pointerData(e) {
      const { x, y } = localPoint(e);
      return { x, y, t: fromX(x), p: fromY(y) };
    }

    function onPointerDown(e) {
      if (!state.tool || e.button !== 0) return;
      e.preventDefault();
      const pt = pointerData(e);
      if (pt.t == null || pt.p == null) return;
      state.canvas.setPointerCapture(e.pointerId);
      if (state.tool === 'select') {
        const hit = hitTest(pt.x, pt.y);
        state.selectedId = hit ? hit.id : null;
        if (hit) {
          state.interaction = {
            mode: 'edit', id: hit.id, handle: hit.handle, start: pt,
            orig: clonePoints(hit.item.points),
            origPx: hit.item.points.map(p => ({ x: toX(p.t), y: toY(p.p) })),
            before: beforeChange()
          };
        }
        redraw();
        updateControls();
        return;
      }
      if (state.tool === 'text' || state.tool === 'priceLabel') {
        const snapped = snapPoint(pt.t, pt.p, pt.x, pt.y);
        try { state.canvas.releasePointerCapture(e.pointerId); } catch (err) {}
        promptLabel(pt.x, pt.y, state.tool, snapped.t, snapped.p);
        return;
      }
      const snapped = snapPoint(pt.t, pt.p, pt.x, pt.y);
      state.interaction = { mode: 'draw', type: state.tool, start: { ...snapped }, current: { ...snapped } };
      redraw();
    }

    function onPointerMove(e) {
      const act = state.interaction;
      if (!act) return;
      const pt = pointerData(e);
      if (pt.t == null || pt.p == null) return;
      if (act.mode === 'draw') {
        act.current = snapPoint(pt.t, pt.p, pt.x, pt.y);
      } else if (act.mode === 'edit') {
        const item = state.items.find(it => it.id === act.id);
        if (!item) return;
        const dx = pt.x - act.start.x, dy = pt.y - act.start.y;
        const yUses = ['horizontal', 'pctMove', 'trend', 'arrow', 'text', 'priceLabel'].includes(item.type);
        const xUses = ['dateRange', 'pctMove', 'trend', 'arrow', 'text'].includes(item.type);
        item.points = act.orig.map((o, i) => {
          const px = act.origPx[i] || {};
          const movedT = xUses && typeof px.x === 'number' ? (fromX(px.x + dx) ?? o.t) : o.t;
          const movedP = yUses && typeof px.y === 'number' ? (fromY(px.y + dy) ?? o.p) : o.p;
          if (act.handle === 'body' || act.handle === 'p' + i) {
            return { t: xUses ? movedT : o.t, p: yUses ? movedP : o.p };
          }
          return { t: o.t, p: o.p };
        });
      }
      redraw();
    }

    function onPointerUp(e) {
      const act = state.interaction;
      if (!act) return;
      state.interaction = null;
      try { state.canvas.releasePointerCapture(e.pointerId); } catch (err) {}
      if (act.mode === 'draw') {
        const a = act.start, b = act.current || act.start;
        const ax = toX(a.t), ay = toY(a.p), bx = toX(b.t), by = toY(b.p);
        let valid = true, points;
        if (act.type === 'horizontal') {
          points = [{ t: a.t, p: b.p }];
        } else if (act.type === 'pctMove') {
          if (ax == null || ay == null || bx == null || by == null || dist({ x: ax, y: ay }, { x: bx, y: by }) < 5) valid = false;
          if (a.p <= 0 || b.p <= 0) valid = false;
          points = [{ t: a.t, p: a.p }, { t: b.t, p: b.p }];
        } else if (act.type === 'dateRange') {
          if (ax == null || bx == null || Math.abs(ax - bx) < 4) valid = false;
          points = [{ t: Math.min(a.t, b.t), p: a.p }, { t: Math.max(a.t, b.t), p: a.p }];
        } else {
          if (ax == null || ay == null || bx == null || by == null || dist({ x: ax, y: ay }, { x: bx, y: by }) < 5) valid = false;
          points = [{ t: a.t, p: a.p }, { t: b.t, p: b.p }];
        }
        if (valid) {
          addItem({
            id: 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
            type: act.type, color: state.color, width: state.width, text: '', points
          });
        } else redraw();
      } else if (act.mode === 'edit') {
        pushHistory(act.before);
        persist();
        syncPriceLines();
        redraw();
      }
    }

    function onKeyDown(e) {
      const tab = document.getElementById('tab-chart');
      if (!tab || !tab.classList.contains('active')) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo(); else undo();
      } else if ((e.ctrlKey || e.metaKey) && k === 'y') {
        e.preventDefault(); redo();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (state.selectedId) { e.preventDefault(); deleteSelected(); }
      } else if (e.key === 'Escape') {
        state.interaction = null; state.selectedId = null;
        state.tool = null;
        redraw(); updateControls();
      }
    }

    function setTool(tool) {
      state.tool = (tool === state.tool) ? null : tool;
      if (state.tool) state.visible = true;
      if (state.tool !== 'select') state.selectedId = null;
      state.interaction = null;
      persist(); redraw(); updateControls();
    }
    function setColor(color) {
      const sel = state.items.find(it => it.id === state.selectedId);
      state.color = color;
      if (sel) { const before = beforeChange(); sel.color = color; pushHistory(before); }
      persist(); syncPriceLines(); redraw(); updateControls();
    }
    function setWidth(width) {
      const sel = state.items.find(it => it.id === state.selectedId);
      state.width = Number(width) || 2;
      if (sel) { const before = beforeChange(); sel.width = state.width; pushHistory(before); }
      persist(); syncPriceLines(); redraw(); updateControls();
    }
    function toggleVisible() {
      state.visible = !state.visible;
      persist(); syncPriceLines(); redraw(); updateControls();
    }

    function updateControls() {
      const sel = state.items.find(it => it.id === state.selectedId);
      const lock = toolbar.querySelector('#drawLock');
      if (lock) {
        const locked = state.tool === null;
        lock.classList.toggle('active', locked);
        lock.setAttribute('aria-pressed', String(locked));
        lock.textContent = locked ? '🔒 Lock' : '🔓 Unlock';
      }
      toolbar.querySelectorAll('[data-tool]').forEach(btn => {
        const active = btn.dataset.tool === state.tool;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', String(active));
      });
      const activeColor = sel ? sel.color : state.color;
      toolbar.querySelectorAll('[data-color]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.color === activeColor);
      });
      const wSel = toolbar.querySelector('#drawWidth');
      if (wSel) wSel.value = String(sel ? sel.width : state.width);
      const undo = toolbar.querySelector('#drawUndo'), redo = toolbar.querySelector('#drawRedo');
      const del = toolbar.querySelector('#drawDelete');
      if (undo) undo.disabled = !state.undoStack.length;
      if (redo) redo.disabled = !state.redoStack.length;
      if (del) del.disabled = !state.selectedId;
      const tog = toolbar.querySelector('#drawToggle');
      if (tog) {
        tog.setAttribute('aria-pressed', String(state.visible));
        tog.textContent = state.visible ? '👁 Show' : '🙈 Hide';
      }
      const clr = toolbar.querySelector('#drawClear');
      if (clr) clr.disabled = !state.items.length;
    }

    function bindToolbar() {
      toolbar.querySelector('#drawLock')?.addEventListener('click', () => {
        state.tool = null; state.selectedId = null; state.interaction = null;
        persist(); redraw(); updateControls();
      });
      toolbar.querySelectorAll('[data-tool]').forEach(btn => {
        btn.addEventListener('click', () => setTool(btn.dataset.tool));
      });
      toolbar.querySelectorAll('[data-color]').forEach(btn => {
        btn.addEventListener('click', () => setColor(btn.dataset.color));
      });
      toolbar.querySelector('#drawWidth')?.addEventListener('change', e => setWidth(e.target.value));
      toolbar.querySelector('#drawUndo')?.addEventListener('click', undo);
      toolbar.querySelector('#drawRedo')?.addEventListener('click', redo);
      toolbar.querySelector('#drawDelete')?.addEventListener('click', deleteSelected);
      toolbar.querySelector('#drawToggle')?.addEventListener('click', toggleVisible);
      toolbar.querySelector('#drawClear')?.addEventListener('click', clearAll);
    }

    function setContext(key) {
      state.key = key || '';
      const saved = store[state.key] || {};
      state.items = Array.isArray(saved.items) ? saved.items : [];
      state.visible = saved.visible !== false;
      state.color = COLORS.includes(saved.color) ? saved.color : COLORS[0];
      state.width = [1, 2, 3].includes(saved.width) ? saved.width : 2;
      state.selectedId = null;
      state.interaction = null;
      state.undoStack = [];
      state.redoStack = [];
      syncPriceLines();
      redraw();
      updateControls();
    }

    function attachSeries(series) {
      state.series = series;
      syncPriceLines();
      redraw();
    }

    function destroy() {
      state.destroyed = true;
      try { state.chart.timeScale().unsubscribeVisibleLogicalRangeChange(redraw); } catch (e) {}
      if (state.resizeObs) { try { state.resizeObs.disconnect(); } catch (e) {} }
      window.removeEventListener('resize', redraw);
      document.removeEventListener('keydown', onKeyDown);
      state.canvas.removeEventListener('pointerdown', onPointerDown);
      state.canvas.removeEventListener('pointermove', onPointerMove);
      state.canvas.removeEventListener('pointerup', onPointerUp);
      state.canvas.removeEventListener('pointercancel', onPointerUp);
      for (const line of state.priceLines.values()) {
        try { state.series?.removePriceLine(line); } catch (e) {}
      }
      state.priceLines.clear();
    }

    bindToolbar();
    state.chart.timeScale().subscribeVisibleLogicalRangeChange(redraw);
    state.canvas.addEventListener('pointerdown', onPointerDown);
    state.canvas.addEventListener('pointermove', onPointerMove);
    state.canvas.addEventListener('pointerup', onPointerUp);
    state.canvas.addEventListener('pointercancel', onPointerUp);
    window.addEventListener('resize', redraw);
    document.addEventListener('keydown', onKeyDown);
    if (typeof ResizeObserver !== 'undefined') {
      state.resizeObs = new ResizeObserver(redraw);
      state.resizeObs.observe(state.container);
    }
    setContext(opts.contextKey || '');

    return {
      setContext, attachSeries, redraw, destroy,
      isCapturing: () => state.tool !== null,
      toolCount: TOOLS.length
    };
  }

  window.ChartDrawings = { create };
})();
