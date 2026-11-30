/* PlumePilot 2-D map — a small canvas renderer that reproduces HydroSpectre's MapLibre style
 * (apps/web/src/map/style.ts + MapView.tsx) without a tile server: Web-Mercator, bundled Natural Earth
 * vectors, the bundled NASA Blue Marble crop, the solver field on HydroSpectre's fixed inferno log scale,
 * flow particles and HTML markers. */
(function () {
  'use strict';
  const D = window.HS_DATA, S = window.HSolver;
  const R = 6378137, PI = Math.PI;
  const MX = lon => R * lon * PI / 180, MY = lat => R * Math.log(Math.tan(PI / 4 + lat * PI / 360));
  const LON = x => x / R * 180 / PI, LAT = y => (2 * Math.atan(Math.exp(y / R)) - PI / 2) * 180 / PI;

  /* ---------- colour scales (apps/web/src/lib/colormap.ts) ---------- */
  const INFERNO = [[0, [0, 0, 4]], [.13, [31, 12, 72]], [.25, [85, 15, 109]], [.38, [136, 34, 106]], [.5, [186, 54, 85]], [.63, [227, 89, 51]], [.75, [249, 140, 10]], [.88, [249, 201, 50]], [1, [252, 255, 164]]];
  const DIVERGING = [[0, [33, 102, 172]], [.25, [103, 169, 207]], [.5, [235, 235, 235]], [.75, [239, 138, 98]], [1, [178, 24, 43]]];
  function buildLut(st) { const l = new Uint8ClampedArray(768); for (let i = 0; i < 256; i++) { const t = i / 255; let k = 0; while (k < st.length - 2 && t > st[k + 1][0]) k++; const [t0, c0] = st[k], [t1, c1] = st[k + 1], f = (t - t0) / (t1 - t0 || 1); for (let c = 0; c < 3; c++) l[i * 3 + c] = c0[c] + (c1[c] - c0[c]) * f; } return l; }
  const LUT_INF = buildLut(INFERNO), LUT_DIV = buildLut(DIVERGING);
  const CMIN = 0.05, CMAX = 100;
  const concToT = v => v <= CMIN ? 0 : Math.min(1, Math.log10(v / CMIN) / Math.log10(CMAX / CMIN));
  const lutCss = (lut, t) => { const i = Math.max(0, Math.min(255, Math.round(t * 255))) * 3; return `rgb(${lut[i]},${lut[i + 1]},${lut[i + 2]})`; };
  const gradientCss = (lut, n = 12) => `linear-gradient(90deg,${Array.from({ length: n + 1 }, (_, s) => `${lutCss(lut, s / n)} ${s / n * 100}%`).join(',')})`;
  window.HSColor = { LUT_INF, LUT_DIV, concToT, lutCss, gradientCss, CMIN, CMAX };

  /* ---------- geometry ---------- */
  const G = D.grid, B = G.bounds, nx = G.nx, ny = G.ny;
  function rings(geom) { // → array of rings in mercator [x,y]
    const out = [], c = geom.c;
    const ring = r => out.push(r.map(p => [MX(p[0]), MY(p[1])]));
    if (geom.t === 'Polygon') c.forEach(ring); else if (geom.t === 'MultiPolygon') c.forEach(p => p.forEach(ring));
    else if (geom.t === 'LineString') ring(c); else if (geom.t === 'MultiLineString') c.forEach(ring);
    return out;
  }
  const toPath = (rs, close) => { const p = new Path2D(); rs.forEach(r => { r.forEach(([x, y], k) => k ? p.lineTo(x, y) : p.moveTo(x, y)); if (close) p.closePath(); }); return p; };
  const lakeRings = (function () { const c = D.geo.lake; const depth = Array.isArray(c[0][0][0]) ? 4 : 3; return rings({ t: depth === 4 ? 'MultiPolygon' : 'Polygon', c }); })();
  const PATHS = {
    land: toPath(D.geo.land.flatMap(rings), true), lakes: toPath(D.geo.lakes.flatMap(rings), true),
    rivers: toPath(D.geo.rivers.flatMap(rings), false), states: toPath(D.geo.states.flatMap(rings), false),
    countries: toPath(D.geo.countries.flatMap(rings), false), erie: toPath(lakeRings, true)
  };
  const GRID_M = { x0: MX(B.lon_min), x1: MX(B.lon_max), y0: MY(B.lat_min), y1: MY(B.lat_max) };
  const PLACES = [['Toledo', -83.555, 41.664], ['Detroit', -83.046, 42.331], ['Windsor', -83.0, 42.29], ['Sandusky', -82.708, 41.449], ['Cleveland', -81.694, 41.499], ['Erie, PA', -80.085, 42.129], ['Buffalo', -78.878, 42.886], ['Leamington', -82.6, 42.053], ['Port Stanley', -81.213, 42.665]];
  const WATER_LABELS = [['Western Basin', -82.95, 41.83], ['Central Basin', -81.35, 41.95], ['Eastern Basin', -79.75, 42.5]];

  /* Blue Marble: one dim + one full copy, prepared once */
  const bmImg = new Image(); let bmDim = null, bmReady = false; const bmWaiters = [];
  bmImg.onload = () => {
    const c = document.createElement('canvas'); c.width = bmImg.width; c.height = bmImg.height; const x = c.getContext('2d');
    x.drawImage(bmImg, 0, 0); const id = x.getImageData(0, 0, c.width, c.height), d = id.data;
    for (let q = 0; q < d.length; q += 4) { const l = .3 * d[q] + .59 * d[q + 1] + .11 * d[q + 2]; d[q] = (l * .6 + d[q] * .4) * .55; d[q + 1] = (l * .6 + d[q + 1] * .4) * .55; d[q + 2] = (l * .6 + d[q + 2] * .4) * .55; }
    x.putImageData(id, 0, 0); bmDim = c; bmReady = true; bmWaiters.forEach(f => f());
  };
  bmImg.src = 'assets/img/erie_bm.webp';

  /* field clip mask at a given raster size (buildClip of the original) */
  const clipCache = {};
  function clipFor(W, H) {
    const key = W + 'x' + H; if (clipCache[key]) return clipCache[key];
    const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
    const tx = lon => (lon - B.lon_min) / (B.lon_max - B.lon_min) * W, ty = lat => (B.lat_max - lat) / (B.lat_max - B.lat_min) * H;
    x.fillStyle = '#fff'; x.beginPath();
    lakeRings.forEach(r => { r.forEach(([mx, my], k) => { const X = tx(LON(mx)), Y = ty(LAT(my)); k ? x.lineTo(X, Y) : x.moveTo(X, Y); }); x.closePath(); });
    x.fill('evenodd'); return (clipCache[key] = c);
  }
  /* paintField() of the original: bilinear upsample, inferno + alpha ramp, or diverging */
  function paintField(ctx, field, scale, mode, img) {
    const W = nx * scale, H = ny * scale; if (!img || img.width !== W) img = ctx.createImageData(W, H);
    const d = img.data, lut = mode === 'conc' ? LUT_INF : LUT_DIV, diffRange = 5;
    for (let py = 0; py < H; py++) {
      const gy = ny - 1 - ((py + .5) / scale - .5), j0 = Math.max(0, Math.min(ny - 1, Math.floor(gy))), j1 = Math.min(ny - 1, j0 + 1), fy = Math.max(0, Math.min(1, gy - j0));
      for (let px = 0; px < W; px++) {
        const gx = (px + .5) / scale - .5, i0 = Math.max(0, Math.min(nx - 1, Math.floor(gx))), i1 = Math.min(nx - 1, i0 + 1), fx = Math.max(0, Math.min(1, gx - i0));
        const v = (field[j0 * nx + i0] * (1 - fx) + field[j0 * nx + i1] * fx) * (1 - fy) + (field[j1 * nx + i0] * (1 - fx) + field[j1 * nx + i1] * fx) * fy;
        const o = (py * W + px) * 4;
        if (mode === 'conc') {
          const t = concToT(v); if (t <= 0) { d[o + 3] = 0; continue; }
          const li = Math.round(.18 * 255 + t * .82 * 255) * 3; d[o] = lut[li]; d[o + 1] = lut[li + 1]; d[o + 2] = lut[li + 2]; d[o + 3] = Math.round(255 * Math.min(.92, .25 + t * .9));
        } else {
          if (Math.abs(v) < .01) { d[o + 3] = 0; continue; }
          const s = Math.sign(v) * Math.min(1, Math.log10(1 + Math.abs(v)) / Math.log10(1 + diffRange)), li = Math.round((.5 + .5 * s) * 255) * 3;
          d[o] = lut[li]; d[o + 1] = lut[li + 1]; d[o + 2] = lut[li + 2]; d[o + 3] = Math.round(255 * Math.min(.9, .3 + Math.abs(s) * .7));
        }
      }
    }
    ctx.putImageData(img, 0, 0); return img;
  }

  const WATER_IDX = []; for (let k = 0; k < nx * ny; k++) if (S.MASK[k]) WATER_IDX.push(k);

  class HSMap {
    constructor(el, o) {
      this.el = el; this.o = Object.assign({ interactive: true, particles: 1400, scale: 3, places: true, water: true, stations: true, sources: true, pad: { l: 20, r: 20, t: 20, b: 20 }, fit: [-83.65, 41.3, -80.6, 42.4] }, o);
      this.c = document.createElement('canvas'); this.c.className = 'map'; el.appendChild(this.c); this.x = this.c.getContext('2d');
      this.marks = document.createElement('div'); this.marks.className = 'marks'; el.appendChild(this.marks);
      this.fc = document.createElement('canvas'); this.fx = this.fc.getContext('2d'); this.fc.width = nx * this.o.scale; this.fc.height = ny * this.o.scale;
      this.sat = false; this.mode = 'inspect'; this.field = null; this.fieldKey = null; this.diff = false; this.visible = true; this.dirty = true; this.reveal = 1;
      this.u = 0; this.v = 0; this.hover = null; this.wind = null; this.brush = null;
      const n = this.o.particles; this.p = { i: new Float32Array(n), j: new Float32Array(n), pi: new Float32Array(n), pj: new Float32Array(n), a: new Float32Array(n), life: new Float32Array(n) };
      for (let q = 0; q < n; q++) this.respawn(q, true);
      this.buildMarkers(); this.resize(); this.fitBounds(this.o.fit);
      new ResizeObserver(() => this.resize()).observe(el);
      new IntersectionObserver(es => { this.visible = es[0].isIntersecting; }, { threshold: 0 }).observe(el);
      if (!bmReady) bmWaiters.push(() => { this.dirty = true; });
      if (this.o.interactive) this.bind();
    }
    /* ---- view ---- */
    resize() {
      const w = this.el.clientWidth, h = this.el.clientHeight; if (!w || !h) return; this.dpr = Math.min(devicePixelRatio || 1, 2);
      this.W = w; this.H = h; this.c.width = Math.round(w * this.dpr); this.c.height = Math.round(h * this.dpr);
      if (!this.view) return; if (this.atHome && this.lastFit) { this.fitBounds(this.lastFit); return; } this.dirty = true; this.placeMarkers();
    }
    fitBounds(b, pad) {
      pad = pad || (this.W < 760 ? { l: 12, r: 12, t: 12, b: 12 } : this.o.pad); this.lastFit = b; const w = Math.max(50, this.W - pad.l - pad.r), h = Math.max(50, this.H - pad.t - pad.b);
      const x0 = MX(b[0]), x1 = MX(b[2]), y0 = MY(b[1]), y1 = MY(b[3]), s = Math.min(w / (x1 - x0), h / (y1 - y0));
      this.view = { cx: (x0 + x1) / 2 - (pad.l - pad.r) / 2 / s, cy: (y0 + y1) / 2 + (pad.t - pad.b) / 2 / s, s };
      this.home = Object.assign({}, this.view); this.atHome = true; this.dirty = true; this.placeMarkers();
    }
    setView(v) { this.view = Object.assign({}, v); this.dirty = true; this.placeMarkers(); }
    toScreen(lon, lat) { const v = this.view; return [(MX(lon) - v.cx) * v.s + this.W / 2, (v.cy - MY(lat)) * v.s + this.H / 2]; }
    toLL(px, py) { const v = this.view; return { lon: LON((px - this.W / 2) / v.s + v.cx), lat: LAT(v.cy - (py - this.H / 2) / v.s) }; }
    zoomAt(f, px, py) {
      const v = this.view, ns = Math.max(this.home.s * .6, Math.min(this.home.s * 12, v.s * f)), mx = (px - this.W / 2) / v.s + v.cx, my = v.cy - (py - this.H / 2) / v.s;
      this.atHome = false; v.s = ns; v.cx = mx - (px - this.W / 2) / ns; v.cy = my + (py - this.H / 2) / ns; this.dirty = true; this.placeMarkers(); this.onView && this.onView(this.view);
    }
    /* ---- markers (HTML, like MapLibre markers in the original) ---- */
    buildMarkers() {
      const m = this.marks, mk = (cls, html, lon, lat, inter) => { const e = document.createElement(inter ? 'button' : 'div'); e.className = 'mk ' + cls + (inter ? ' i' : ''); e.innerHTML = html; e._ll = [lon, lat]; m.appendChild(e); return e; };
      this.mk = [];
      if (this.o.places) PLACES.forEach(([n, lon, lat]) => this.mk.push(mk('hs-place', n, lon, lat)));
      if (this.o.water) WATER_LABELS.forEach(([n, lon, lat]) => this.mk.push(mk('hs-water', n, lon, lat)));
      this.srcEls = [];
      if (this.o.sources) S.PRESETS.forEach((s, n) => { const e = mk('hs-source', '<span class="ring"></span><span class="core"></span>', s.lon, s.lat, true); e.title = s.name + ' — source'; e.setAttribute('aria-label', s.name); e.onclick = ev => { ev.stopPropagation(); this.onSource && this.onSource(n); }; this.srcEls.push(e); this.mk.push(e); });
      this.paintEls = [];
      this.stEls = [];
      if (this.o.stations) D.stations.forEach((s, n) => {
        const e = mk('hs-station' + (s.kind === 'buoy' ? ' buoy' : ''), `<span class="dot"></span><span class="lbl">${s.id}</span>`, s.lon, s.lat, true);
        e.title = `${s.name} — measured observations (${s.source.publisher.split('(')[0].trim()})`; e.setAttribute('aria-label', 'Monitoring station ' + s.name);
        e.onclick = ev => { ev.stopPropagation(); this.onStation && this.onStation(n); }; this.stEls.push(e); this.mk.push(e);
      });
    }
    setPaint(list) {
      this.paintEls.forEach(e => e.remove()); this.paintEls = [];
      (list || []).forEach(p => { const e = document.createElement('div'); e.className = 'mk hs-source paint'; e.innerHTML = '<span class="ring"></span><span class="core"></span>'; e._ll = [p.lon, p.lat]; this.marks.appendChild(e); this.paintEls.push(e); });
      this.placeMarkers();
    }
    setSourceState(intensity) { this.srcEls.forEach((e, n) => e.classList.toggle('off', !(intensity[S.PRESETS[n].id] > 0))); }
    setStationState(hits, sel) { this.stEls.forEach((e, n) => { e.classList.toggle('hit', !!hits[n]); e.classList.toggle('sel', n === sel); }); }
    placeMarkers() {
      if (!this.view || !this.mk) return;
      [...this.mk, ...this.paintEls].forEach(e => { const [x, y] = this.toScreen(e._ll[0], e._ll[1]); const off = x < -60 || y < -30 || x > this.W + 60 || y > this.H + 30; e.style.display = off ? 'none' : ''; e.style.transform = `translate(${x}px,${y}px)` + (e.classList.contains('hs-water') ? ' translate(-50%,-50%)' : e.classList.contains('hs-source') ? ' translate(-50%,-50%)' : e.classList.contains('hs-station') ? ' translate(-6px,-50%)' : ' translateY(-50%)'); });
    }
    /* ---- data ---- */
    setSatellite(on) { this.sat = on; this.dirty = true; }
    setFlow(u, v) { this.u = u; this.v = v; }
    setField(field, key, diffBase) {
      // diffBase given → paint (field − diffBase) on the diverging scale; negative (blue) = cleaner than baseline
      if (key === this.fieldKey) return; this.fieldKey = key; this.field = field; this.diff = !!diffBase;
      if (!field) return;
      let f = field; if (diffBase) { f = new Float32Array(field.length); for (let k = 0; k < f.length; k++) f[k] = field[k] - diffBase[k]; this.diffField = f; }
      this.img = paintField(this.fx, f, this.o.scale, diffBase ? 'diff' : 'conc', this.img);
      this.fx.globalCompositeOperation = 'destination-in'; this.fx.drawImage(clipFor(this.fc.width, this.fc.height), 0, 0); this.fx.globalCompositeOperation = 'source-over';
    }
    respawn(q, init) { const k = WATER_IDX[(Math.random() * WATER_IDX.length) | 0], P = this.p; P.i[q] = P.pi[q] = k % nx + Math.random() - .5; P.j[q] = P.pj[q] = ((k / nx) | 0) + Math.random() - .5; P.life[q] = 2 + Math.random() * 3; P.a[q] = init ? Math.random() * P.life[q] : 0; }
    /* ---- frame ---- */
    drawBase() {
      const W = this.c.width, H = this.c.height, dpr = this.dpr, v = this.view;
      if (!this.base || this.base.width !== W || this.base.height !== H) { this.base = document.createElement('canvas'); this.base.width = W; this.base.height = H; }
      const x = this.base.getContext('2d'); x.setTransform(1, 0, 0, 1, 0, 0); x.fillStyle = '#030711'; x.fillRect(0, 0, W, H);
      if (bmReady) {
        const bm = D.bm, p0 = [(bm.x0 - v.cx) * v.s + this.W / 2, (v.cy - bm.y1) * v.s + this.H / 2], p1 = [(bm.x1 - v.cx) * v.s + this.W / 2, (v.cy - bm.y0) * v.s + this.H / 2];
        x.globalAlpha = this.sat ? .92 : .5; x.drawImage(this.sat ? bmImg : bmDim, p0[0] * dpr, p0[1] * dpr, (p1[0] - p0[0]) * dpr, (p1[1] - p0[1]) * dpr); x.globalAlpha = 1;
      }
      const k = v.s * dpr; x.setTransform(k, 0, 0, -k, (-v.cx * v.s + this.W / 2) * dpr, (v.cy * v.s + this.H / 2) * dpr);
      const px = n => n / k * dpr;
      if (!this.sat) { x.fillStyle = 'rgba(10,20,36,.72)'; x.fill(PATHS.land, 'evenodd'); x.fillStyle = 'rgba(7,27,51,.95)'; x.fill(PATHS.lakes, 'evenodd'); }
      x.lineJoin = 'round'; x.lineCap = 'round';
      x.strokeStyle = 'rgba(29,79,122,.55)'; x.lineWidth = px(.8); x.stroke(PATHS.rivers);
      x.setLineDash([px(3), px(3)]); x.strokeStyle = 'rgba(42,61,92,.6)'; x.lineWidth = px(.7); x.stroke(PATHS.states); x.setLineDash([]);
      x.strokeStyle = 'rgba(74,95,128,.7)'; x.lineWidth = px(1.1); x.stroke(PATHS.countries);
      x.fillStyle = this.sat ? 'rgba(10,42,74,.35)' : 'rgba(10,42,74,.9)'; x.fill(PATHS.erie, 'evenodd');
      this.coastT = [k, (-v.cx * v.s + this.W / 2) * dpr, (v.cy * v.s + this.H / 2) * dpr];
      this.dirty = false;
    }
    draw(dt) {
      if (!this.visible || !this.W || !this.view) return;
      if (this.dirty) this.drawBase();
      const x = this.x, dpr = this.dpr, v = this.view; x.setTransform(1, 0, 0, 1, 0, 0); x.drawImage(this.base, 0, 0);
      // field raster over the grid's lon/lat box
      if (this.field) {
        const a = [(GRID_M.x0 - v.cx) * v.s + this.W / 2, (v.cy - GRID_M.y1) * v.s + this.H / 2], b = [(GRID_M.x1 - v.cx) * v.s + this.W / 2, (v.cy - GRID_M.y0) * v.s + this.H / 2];
        x.save(); if (this.reveal < 1) { x.beginPath(); x.rect(0, 0, this.c.width * this.reveal, this.c.height); x.clip(); }
        x.globalAlpha = .95; x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
        x.drawImage(this.fc, a[0] * dpr, a[1] * dpr, (b[0] - a[0]) * dpr, (b[1] - a[1]) * dpr); x.restore(); x.globalAlpha = 1;
        if (this.reveal < 1) { const sx = this.c.width * this.reveal, g = x.createLinearGradient(sx - 50 * dpr, 0, sx, 0); g.addColorStop(0, 'rgba(34,211,238,0)'); g.addColorStop(1, 'rgba(34,211,238,.5)'); x.fillStyle = g; x.fillRect(sx - 50 * dpr, 0, 50 * dpr, this.c.height); x.fillStyle = '#e0fbff'; x.fillRect(sx - dpr, 0, 2 * dpr, this.c.height); }
      }
      // erie glow + coast
      const [k, tx, ty] = this.coastT; x.setTransform(k, 0, 0, -k, tx, ty); const px = n => n / k * dpr;
      x.lineJoin = 'round'; x.strokeStyle = 'rgba(34,211,238,.10)'; x.lineWidth = px(9); x.stroke(PATHS.erie); x.strokeStyle = 'rgba(34,211,238,.16)'; x.lineWidth = px(5); x.stroke(PATHS.erie);
      x.strokeStyle = 'rgba(94,234,212,.85)'; x.lineWidth = px(1.2); x.stroke(PATHS.erie);
      x.setTransform(1, 0, 0, 1, 0, 0);
      if (this.o.particles && !this.diff) this.particles(dt);
      this.overlays();
    }
    particles(dt) {
      const P = this.p, n = this.o.particles, x = this.x, dpr = this.dpr, v = this.view, f = this.field;
      const frozen = document.body.classList.contains('rm');
      const di = frozen ? 0 : this.u * 86400 / G.dx * dt, dj = frozen ? 0 : this.v * 86400 / G.dy * dt; // 1 s ≈ 24 h of drift
      const sx = i => (GRID_M.x0 + (i + .5) / nx * (GRID_M.x1 - GRID_M.x0) - v.cx) * v.s * dpr + this.W / 2 * dpr;
      const sy = j => (v.cy - (GRID_M.y0 + (j + .5) / ny * (GRID_M.y1 - GRID_M.y0))) * v.s * dpr + this.H / 2 * dpr;
      const buckets = [[], [], [], []];
      for (let q = 0; q < n; q++) {
        P.pi[q] = P.i[q]; P.pj[q] = P.j[q];
        if (!frozen) { P.i[q] += di; P.j[q] += dj; P.a[q] += dt; }
        const ii = Math.round(P.i[q]), jj = Math.round(P.j[q]);
        if (ii < 0 || jj < 0 || ii >= nx || jj >= ny || !S.MASK[jj * nx + ii] || P.a[q] > P.life[q]) { this.respawn(q); continue; }
        const c = f ? f[jj * nx + ii] : 0, t = concToT(c);
        buckets[t <= 0 ? 0 : t < .35 ? 1 : t < .6 ? 2 : 3].push(q);
      }
      x.lineCap = 'round';
      const style = ['rgba(186,230,253,.22)', 'rgba(196,120,255,.45)', 'rgba(249,140,60,.6)', 'rgba(252,240,170,.75)'];
      buckets.forEach((arr, b) => {
        x.beginPath();
        for (const q of arr) { const L = Math.min(1, P.a[q] * 3, (P.life[q] - P.a[q]) * 3); if (L <= 0) continue; const x1 = sx(P.i[q]), y1 = sy(P.j[q]); const ex = (P.i[q] - P.pi[q]) * 5, ey = (P.j[q] - P.pj[q]) * 5; x.moveTo(sx(P.i[q] - ex) , sy(P.j[q] - ey)); x.lineTo(x1, y1); }
        x.strokeStyle = style[b]; x.lineWidth = (b ? 1.4 : 1) * dpr; x.stroke();
      });
    }
    overlays() {
      const x = this.x, dpr = this.dpr;
      if (this.wind) { const w = this.wind; x.strokeStyle = '#22d3ee'; x.fillStyle = '#22d3ee'; x.lineWidth = 3 * dpr; x.shadowColor = '#22d3ee'; x.shadowBlur = 14 * dpr; x.beginPath(); x.moveTo(w.x0 * dpr, w.y0 * dpr); x.lineTo(w.x1 * dpr, w.y1 * dpr); x.stroke(); const a = Math.atan2(w.y1 - w.y0, w.x1 - w.x0), L = 14 * dpr; x.beginPath(); x.moveTo(w.x1 * dpr, w.y1 * dpr); x.lineTo(w.x1 * dpr - L * Math.cos(a - .45), w.y1 * dpr - L * Math.sin(a - .45)); x.lineTo(w.x1 * dpr - L * Math.cos(a + .45), w.y1 * dpr - L * Math.sin(a + .45)); x.fill(); x.shadowBlur = 0; }
      if (this.brush) { const g = x.createRadialGradient(this.brush[0] * dpr, this.brush[1] * dpr, 0, this.brush[0] * dpr, this.brush[1] * dpr, 30 * dpr); g.addColorStop(0, 'rgba(251,113,133,.5)'); g.addColorStop(1, 'rgba(251,113,133,0)'); x.fillStyle = g; x.beginPath(); x.arc(this.brush[0] * dpr, this.brush[1] * dpr, 30 * dpr, 0, 7); x.fill(); }
      if (this.hover) {
        const h = this.hover, v = this.view, x0 = (GRID_M.x0 + h.i / nx * (GRID_M.x1 - GRID_M.x0) - v.cx) * v.s + this.W / 2, x1 = (GRID_M.x0 + (h.i + 1) / nx * (GRID_M.x1 - GRID_M.x0) - v.cx) * v.s + this.W / 2;
        const y1 = (v.cy - (GRID_M.y0 + h.j / ny * (GRID_M.y1 - GRID_M.y0))) * v.s + this.H / 2, y0 = (v.cy - (GRID_M.y0 + (h.j + 1) / ny * (GRID_M.y1 - GRID_M.y0))) * v.s + this.H / 2;
        x.strokeStyle = 'rgba(255,255,255,.18)'; x.lineWidth = dpr; x.beginPath(); x.moveTo(0, (y0 + y1) / 2 * dpr); x.lineTo(this.c.width, (y0 + y1) / 2 * dpr); x.moveTo((x0 + x1) / 2 * dpr, 0); x.lineTo((x0 + x1) / 2 * dpr, this.c.height); x.stroke();
        x.strokeStyle = '#e0fbff'; x.strokeRect(x0 * dpr, y0 * dpr, (x1 - x0) * dpr, (y1 - y0) * dpr);
      }
    }
    /* ---- interaction ---- */
    local(e) { const r = this.c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
    bind() {
      const c = this.c; let drag = null;
      c.addEventListener('pointerdown', e => {
        const [px, py] = this.local(e); c.setPointerCapture(e.pointerId); this.focused = true;
        if (this.mode === 'paint') { drag = { kind: 'paint' }; this.brush = [px, py]; this.onPaint && this.onPaint(this.toLL(px, py), false); }
        else if (this.mode === 'wind') { drag = { kind: 'wind' }; this.wind = { x0: px, y0: py, x1: px, y1: py }; }
        else drag = { kind: 'pan', x: px, y: py, v: Object.assign({}, this.view) };
      });
      c.addEventListener('pointermove', e => {
        const [px, py] = this.local(e);
        if (drag && drag.kind === 'pan') { this.atHome = false; this.view.cx = drag.v.cx - (px - drag.x) / this.view.s; this.view.cy = drag.v.cy + (py - drag.y) / this.view.s; this.dirty = true; this.placeMarkers(); this.onView && this.onView(this.view); }
        if (drag && drag.kind === 'paint') { this.brush = [px, py]; this.onPaint && this.onPaint(this.toLL(px, py), false); }
        if (drag && drag.kind === 'wind') {
          this.wind.x1 = px; this.wind.y1 = py; const dx = px - this.wind.x0, dy = py - this.wind.y0, L = Math.hypot(dx, dy);
          if (L > 6) { let to = Math.atan2(dx, -dy) * 180 / PI; if (to < 0) to += 360; this.onWind && this.onWind(Math.round((to + 180) % 360), Math.round(Math.min(20, L / (Math.min(this.W, this.H) * .4) * 20) * 2) / 2, false); }
        }
        const ll = this.toLL(px, py), cell = S.lonlatToCell(ll.lon, ll.lat);
        if (cell && S.MASK[cell.j * nx + cell.i]) { this.hover = cell; this.onHover && this.onHover({ cell, ll, px, py }); } else { this.hover = null; this.onHover && this.onHover(null); }
      });
      const end = () => { if (!drag) return; const k = drag.kind; drag = null; if (k === 'paint') { this.brush = null; this.onPaint && this.onPaint(null, true); } if (k === 'wind') { this.wind = null; this.onWind && this.onWind(null, null, true); } };
      c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
      c.addEventListener('pointerleave', () => { this.hover = null; this.onHover && this.onHover(null); });
      c.addEventListener('wheel', e => {
        if (!(e.ctrlKey || e.metaKey || this.focused)) { this.onWheelHint && this.onWheelHint(); return; }
        e.preventDefault(); const [px, py] = this.local(e); this.zoomAt(Math.exp(-e.deltaY * .0018), px, py);
      }, { passive: false });
      document.addEventListener('pointerdown', e => { if (!this.el.contains(e.target)) this.focused = false; });
    }
  }
  window.HSMap = HSMap; window.HSGeo = { MX, MY, LON, LAT, lakeRings, PATHS, GRID_M, PLACES };
})();
