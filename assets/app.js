/* PlumePilot — application layer. Numbers on screen come from HSolver (simulated / derived) or from
 * HS_DATA's cached NOAA snapshot (measured); every one is labelled. */
(function () {
  'use strict';
  const S = window.HSolver, D = window.HS_DATA, C = window.HSColor;
  const nx = S.nx, ny = S.ny, N = S.N, STN = D.stations, PRE = S.PRESETS;
  const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
  const fmt = (n, d = 0) => (+n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const QS = new URLSearchParams(location.search);
  const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const CARD = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  const cardinal = d => CARD[Math.round(((d % 360) + 360) % 360 / 22.5) % 16];
  const RIV = { maumee: 'Maumee', detroit: 'Detroit', sandusky: 'Sandusky' };
  const PROBES = STN.map((s, n) => s.water ? n : -1).filter(n => n >= 0);
  const GL = !QS.has('nogl') && !!window.THREE && (() => { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl') || c.getContext('experimental-webgl')); } catch (e) { return false; } })();

  /* ================= runs ================= */
  let runSeq = 0;
  function analyze(r, name) {
    const m = S.metrics(r);
    const probes = STN.map(s => s.water ? r.frames.map(f => f[s.j * nx + s.i]) : null);
    const first = probes.map(p => { if (!p) return null; const k = p.findIndex(v => v >= 1); return k < 0 ? null : k; });
    return { id: ++runSeq, P: S.clone(r.P), r, frames: r.frames, m, probes, first, name: name || 'Scenario', _hash: null, get hash() { return this._hash || (this._hash = S.framesHash(this.r)); } };
  }
  const hitsAt = (run, t) => STN.map((s, n) => !!run.probes[n] && run.probes[n][Math.round(t)] >= 1);
  const nFrames = () => st.run ? st.run.frames.length - 1 : 36;

  const st = { P: S.clone(S.DEFAULTS), run: null, base: null, defaultRun: null, t: 36, playing: false, speed: 1, view: 'conc', mode: 'inspect', sel: 1, ghost: false, diff3d: false, sat3d: false, busy: false, cmpDiff: false };

  /* ================= ui helpers ================= */
  let toastT; function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600); }
  function roll(el, to, d = 0, dur = 700) {
    if (!el) return; const from = +(el.dataset.v || 0); el.dataset.v = to;
    if (!window.gsap || REDUCED || from === to || document.body.classList.contains('rm')) { el.textContent = fmt(to, d); return; }
    const o = { v: from }; gsap.to(o, { v: to, duration: dur / 1000, ease: 'power3.out', overwrite: true, onUpdate: () => el.textContent = fmt(o.v, d) });
  }

  const setFill = el => el.style.setProperty('--fill', ((el.value - el.min) / (el.max - el.min) * 100) + '%');
  function fieldAt(frames, t) { if (!frames) return null; const a = clamp(Math.floor(t), 0, frames.length - 1), b = Math.min(frames.length - 1, a + 1), f = t - a; if (f <= 0 || a === b) return frames[a]; const o = new Float32Array(N), A = frames[a], B = frames[b]; for (let k = 0; k < N; k++) o[k] = A[k] + (B[k] - A[k]) * f; return o; }
  const hourOf = t => t * (st.run ? st.run.r.frameHours : 2);

  /* ================= maps & scenes ================= */
  $('#ramp').style.background = C.gradientCss(C.LUT_INF, 16);
  const mainMap = new HSMap($('#mainMap'), { particles: 1600, scale: 3, pad: { l: 380, r: 330, t: 70, b: 100 }, fit: [-83.65, 41.35, -81.0, 42.35] });
  const mapA = new HSMap($('#mapA'), { particles: 0, scale: 2, interactive: true, places: false, pad: { l: 10, r: 10, t: 46, b: 10 }, fit: [-83.6, 41.35, -82.0, 42.25] });
  const mapB = new HSMap($('#mapB'), { particles: 0, scale: 2, interactive: true, places: false, pad: { l: 10, r: 10, t: 46, b: 10 }, fit: [-83.6, 41.35, -82.0, 42.25] });
  mapA.onView = v => mapB.setView(v); mapB.onView = v => mapA.setView(v);
  const locMap = new HSMap($('#locMap'), { particles: 0, scale: 2, interactive: false, places: false, water: false, sources: false, pad: { l: 8, r: 8, t: 8, b: 8 }, fit: [-83.55, 41.6, -82.3, 42.0] });
  let heroScene = null, plumeScene = null, heroMap = null;
  if (GL) {
    try {
      if (!REDUCED) heroScene = new PlumeScene($('#heroGL'), { hero: true, particles: 4500 });
      plumeScene = new PlumeScene($('#plumeGL'), { particles: 3500, labels: true, onPick: onPick3D });
    } catch (e) { heroScene = plumeScene = null; }
    if (plumeScene && REDUCED) { // reduced motion: no GL until the visitor asks for it
      plumeScene.pause(true); const g = $('#noGL'); g.style.display = 'flex'; g.style.zIndex = 5; g.style.background = 'rgba(3,7,17,.92)';
      g.innerHTML = '<b style="color:var(--hs-text)">Reduced motion is on, so the 3D view is paused.</b><span>The 2D map in Mission Control shows the same frames.</span><button class="btn btn-primary" id="gl3dGo">Render the 3D view</button>';
      $('#gl3dGo').onclick = () => { g.style.display = 'none'; plumeScene.pause(false); };
    }
  }
  if (!heroScene) { heroMap = new HSMap($('#heroGL'), { particles: 2200, scale: 3, interactive: false, pad: { l: 520, r: 380, t: 80, b: 60 }, fit: [-83.6, 41.35, -81.4, 42.3] }); }
  if (!plumeScene) { $('#noGL').style.display = 'flex'; $$('#stage3d .hud').forEach(h => h.style.display = 'none'); }
  const allMaps = [mainMap, mapA, mapB, locMap].concat(heroMap ? [heroMap] : []);

  /* ================= applying runs ================= */
  function setRun(run, opts = {}) {
    const prev = st.run; st.run = run; if (!st.base) st.base = run;
    const fl = S.effectiveCurrent(run.P);
    allMaps.forEach(m => { m.setFlow(fl.u, fl.v); m.setPaint(run.P.extra); m.setSourceState(run.P.intensity); });
    if (plumeScene) { plumeScene.setFrames(run.frames); plumeScene.setFlow(fl.u, fl.v); plumeScene.setPaint(run.P.extra); plumeScene.setSources(run.P.intensity); sync3D(); }
    st.t = clamp(st.t, 0, run.frames.length - 1);
    updateKPIs(); drawScrub(); updateCompare(opts.repaint !== false); renderCards(); renderStation(false); narrate();
    $('#runName').textContent = run.name; $('#runBadge').textContent = run === st.defaultRun ? 'Baseline' : run === st.base ? 'Baseline snapshot' : 'Scenario';
    $('#runBadge').className = 'chip ' + (run === st.defaultRun || run === st.base ? 'b-sim' : 'b-live');
    $('#runMeta').textContent = `seed ${S.SEED} · ${S.MODEL_VERSION} · dt ${fmt(run.r.dt)} s × ${run.r.substeps}/frame · Courant ${run.r.courant.toFixed(3)}`;
    lastKey = '';
  }
  function quickRun(label) {
    const t0 = performance.now(); let r;
    try { r = S.simulate(st.P); } catch (e) { toast(e.message); return null; }
    const run = analyze(r, label === 'preview' ? 'Live preview · ' + scenarioName() : scenarioName()); const ms = performance.now() - t0;
    setRun(run); jobDone(`live preview · full 72 h run in ${ms.toFixed(0)} ms`); return run;
  }
  function scenarioName() { const c = changes(S.DEFAULTS, st.P); return c.length ? c.slice(0, 2).join(' · ') + (c.length > 2 ? ` +${c.length - 2}` : '') : 'Baseline · western basin spring load'; }
  let jobTok = 0;
  async function jobRun(label) {
    const my = ++jobTok; st.busy = true; $('#runBtn').disabled = true;
    const chips = $$('#jobChip .s'), set = k => { const i = chips.findIndex(c => c.dataset.s === k); chips.forEach((c, n) => c.className = 's' + (n < i ? ' done' : n === i ? ' on' : '')); };
    const pb = $('#jobPb'), msg = $('#jobMsg'), t0 = performance.now();
    set('queued'); pb.style.width = '0%'; msg.textContent = label || 'queued'; await sleep(150);
    set('seeding'); let r; try { r = S.createRun(st.P); } catch (e) { toast(e.message); st.busy = false; $('#runBtn').disabled = false; return null; }
    msg.textContent = `${S.WATER.toLocaleString()} water cells · ${PRE.filter(p => st.P.intensity[p.id] > 0).length + st.P.extra.length} sources · dt ${fmt(r.dt)} s`; await sleep(220);
    let flip = 0;
    while (!r.done) {
      if (my !== jobTok) return null;
      r.step(); if (!r.done) r.step();
      set(flip++ % 2 ? 'diffusing' : 'advecting'); pb.style.width = (r.frame / r.nFrames * 100) + '%'; msg.textContent = `T+${r.frame * r.frameHours}h · upwind flux → diffusion → decay`;
      mainMap.setField(r.frames[r.frame], 'job' + my + ':' + r.frame); if (plumeScene) { plumeScene.setFrames(r.frames); plumeScene.setTime(r.frame); } st.jobT = r.frame;
      await sleep(28);
    }
    set('scoring'); msg.textContent = 'scoring: area, mass, probes, SHA-256'; const run = analyze(r, scenarioName()); run.hash; await sleep(160);
    if (my !== jobTok) return null;
    chips.forEach(c => c.className = 's done'); msg.textContent = `done in ${((performance.now() - t0) / 1000).toFixed(1)} s · ${run.hash.slice(0, 12)}`; st.jobT = null;
    setRun(run); st.busy = false; $('#runBtn').disabled = false; return run;
  }
  function jobDone(text) { $$('#jobChip .s').forEach(c => c.className = 's done'); $('#jobPb').style.width = '100%'; $('#jobMsg').textContent = text; }

  /* ================= KPIs ================= */
  function updateKPIs() {
    const r = st.run, b = st.base; if (!r) return;
    roll($('#kArea'), r.m.peakArea, 0); roll($('#kMass'), r.m.finalMass, 0); roll($('#kPeak'), r.m.peakRu, 2);
    const same = !b || b === r;
    const dl = (el, a, z) => { if (same) { el.textContent = ''; return; } const p = (a - z) / z * 100; el.textContent = (p > 0 ? '+' : '') + p.toFixed(1) + '%'; el.className = 'd ' + (p < -.05 ? 'dn' : p > .05 ? 'up' : ''); };
    dl($('#dArea'), r.m.peakArea, b.m.peakArea); dl($('#dMass'), r.m.finalMass, b.m.finalMass);
    $('#drift').innerHTML = (() => { const e = S.effectiveCurrent(st.P); return `Effective drift (derived): u ${e.u.toFixed(3)}, v ${e.v.toFixed(3)} m/s<br><span class="faint">= current + 2% of wind (disclosed simplification)</span>`; })();
    lastHi = -1; hourKPIs();
  }
  let lastHi = -1;
  function hourKPIs() {
    const r = st.run; if (!r) return; const fi = Math.round(st.t); if (fi === lastHi) return; lastHi = fi;
    const h = fi * r.r.frameHours, hits = hitsAt(r, fi), n = hits.filter(Boolean).length;
    $('#kSt').textContent = n; $('#kStT').textContent = $('#sitT').textContent = 'T+' + h + 'h'; $('#sitF').textContent = `${fi}/${nFrames()} frames`;
    $('#h3T').textContent = h; $('#h3A').textContent = fmt(r.m.area[fi]); $('#locT').textContent = 'T+' + h + 'h';
    allMaps.forEach(m => m.setStationState(hits, st.sel));
    $$('.scard').forEach((c, k) => c.classList.toggle('hit', hits[k]));
    renderStation(false);
  }

  /* ================= narrator ================= */
  function changes(Pb, Ps) {
    const c = [];
    if (Pb.wind.direction_deg !== Ps.wind.direction_deg) c.push(`wind from ${Pb.wind.direction_deg}° → ${Ps.wind.direction_deg}° (${cardinal(Ps.wind.direction_deg)})`);
    if (Pb.wind.speed_mps !== Ps.wind.speed_mps) c.push(`wind ${Pb.wind.speed_mps} → ${Ps.wind.speed_mps} m/s`);
    PRE.forEach(p => { if (Pb.intensity[p.id] !== Ps.intensity[p.id]) c.push(`${RIV[p.id]} ${fmt(Pb.intensity[p.id], 1)} → ${fmt(Ps.intensity[p.id], 1)} RU·km²/h`); });
    if (Pb.current.u_mps !== Ps.current.u_mps || Pb.current.v_mps !== Ps.current.v_mps) c.push(`current (${Pb.current.u_mps}, ${Pb.current.v_mps}) → (${Ps.current.u_mps}, ${Ps.current.v_mps}) m/s`);
    if (Pb.diffusion_m2s !== Ps.diffusion_m2s) c.push(`diffusivity ${Pb.diffusion_m2s} → ${Ps.diffusion_m2s} m²/s`);
    if (Pb.decay_per_s !== Ps.decay_per_s) c.push(`decay ${(Pb.decay_per_s * 1e6).toFixed(1)} → ${(Ps.decay_per_s * 1e6).toFixed(1)} ×10⁻⁶/s`);
    if (JSON.stringify(Pb.extra) !== JSON.stringify(Ps.extra)) c.push(`painted sources ${Pb.extra.length} → ${Ps.extra.length}`);
    if (JSON.stringify(Pb.wetlands) !== JSON.stringify(Ps.wetlands)) c.push(`wetland buffers ${Ps.wetlands.map(w => w.zone_id.replace('_', ' ') + ' ' + Math.round(w.removal_fraction * 100) + '%').join(', ') || 'none'}`);
    return c;
  }
  function expectedRatio(Pb, Ps) {
    const same = Pb.wind.direction_deg === Ps.wind.direction_deg && Pb.wind.speed_mps === Ps.wind.speed_mps && Pb.current.u_mps === Ps.current.u_mps && Pb.current.v_mps === Ps.current.v_mps && Pb.diffusion_m2s === Ps.diffusion_m2s && Pb.decay_per_s === Ps.decay_per_s && JSON.stringify(Pb.wetlands) === JSON.stringify(Ps.wetlands);
    if (!same) return null; const loads = P => [...PRE.map(p => P.intensity[p.id]), ...P.extra.map(e => e.intensity)];
    const a = loads(Pb), b = loads(Ps); if (Pb.extra.length !== Ps.extra.length) return null;
    let r = null; for (let k = 0; k < a.length; k++) { if (a[k] === 0 && b[k] === 0) continue; if (a[k] === 0) return null; const q = b[k] / a[k]; if (r === null) r = q; else if (Math.abs(q - r) > 1e-9) return null; }
    return r;
  }
  function peakPlace(run) {
    const fr = run.frames[run.m.max.indexOf(run.m.peakRu)] || run.frames[run.frames.length - 1]; let best = 0, bk = 0; for (let k = 0; k < N; k++) if (fr[k] > best) { best = fr[k]; bk = k; }
    const i = bk % nx, j = (bk / nx) | 0, lon = S.B.lon_min + (i + .5) / nx * (S.B.lon_max - S.B.lon_min), lat = S.B.lat_min + (j + .5) / ny * (S.B.lat_max - S.B.lat_min);
    let nm = null, nd = 1e9; [...PRE.filter(p => run.P.intensity[p.id] > 0).map(p => [p.name.split(' (')[0], p.lon, p.lat]), ...run.P.extra.map(e => ['your painted source', e.lon, e.lat])].forEach(([n, lo, la]) => { const d = Math.hypot((lo - lon) * 74, (la - lat) * 111); if (d < nd) { nd = d; nm = n; } });
    return nd < 12 ? `next to the ${nm}` : `at ${lat.toFixed(2)}°N ${Math.abs(lon).toFixed(2)}°W`;
  }
  function narrative(run, base) {
    const ids = h => STN.filter((s, n) => h[n]).map(s => s.id), last = run.frames.length - 1, hR = hitsAt(run, last);
    if (!base || base === run) {
      return `Wind ${run.P.wind.speed_mps} m/s from ${run.P.wind.direction_deg}° (${cardinal(run.P.wind.direction_deg)}), drift u ${S.effectiveCurrent(run.P).u.toFixed(3)} / v ${S.effectiveCurrent(run.P).v.toFixed(3)} m/s. The affected area (≥ 1 RU) peaks at <b>${fmt(run.m.peakArea)} km²</b> at T+${run.m.peakAreaFrame * run.r.frameHours}h; the highest concentration, <b>${run.m.peakRu.toFixed(2)} RU</b>, sits ${peakPlace(run)}. At T+72h <b>${hR.filter(Boolean).length} of 8</b> probes are inside the plume (${ids(hR).join(', ') || 'none'}); total mass proxy ${fmt(run.m.finalMass)} RU·km². Snapshot it, change something, and the difference gets narrated here.`;
    }
    const ch = changes(base.P, run.P), hB = hitsAt(base, base.frames.length - 1), inn = STN.filter((s, n) => hR[n] && !hB[n]).map(s => s.id), out = STN.filter((s, n) => !hR[n] && hB[n]).map(s => s.id);
    const ratio = run.m.finalMass / base.m.finalMass, dA = (run.m.peakArea - base.m.peakArea) / base.m.peakArea * 100, exp = expectedRatio(base.P, run.P);
    return `${ch.length ? 'Against the baseline snapshot: ' + ch.join('; ') + '.' : 'Same inputs as the baseline.'} Peak affected area <b>${fmt(base.m.peakArea)} → ${fmt(run.m.peakArea)} km²</b> (${dA > 0 ? '+' : ''}${dA.toFixed(1)}%). Total mass at T+72h is <b>${ratio.toFixed(3)}×</b> the baseline` +
      (exp !== null ? `, every load was scaled by ${exp.toFixed(3)}, and because the model is linear in its sources the two match${Math.abs(exp - ratio) < 5e-4 ? ' exactly' : ''}.` : `, not a pure load change, so transport and removal also moved the total.`) +
      ` ${inn.length || out.length ? `Probes entering the plume: ${inn.join(', ') || 'none'}; leaving: ${out.join(', ') || 'none'}.` : `No probe changes plume status at T+72h (${hR.filter(Boolean).length} of 8 inside).`} Peak concentration ${base.m.peakRu.toFixed(2)} → ${run.m.peakRu.toFixed(2)} RU, ${peakPlace(run)}.`;
  }
  let typeTok = 0;
  function typeInto(el, html) {
    if (!el) return; const tok = ++typeTok; el.dataset.tok = tok;
    if (!window.gsap || REDUCED || document.body.classList.contains('rm')) { el.innerHTML = html; return; }
    const plain = html.replace(/<[^>]+>/g, ''), o = { n: 0 };
    gsap.to(o, { n: plain.length, duration: Math.min(2.4, plain.length / 420), ease: 'none', onUpdate: () => { if (el.dataset.tok != tok) return; el.innerHTML = plain.slice(0, o.n | 0).replace(/&/g, '&amp;').replace(/</g, '&lt;') + '<span class="caret"></span>'; }, onComplete: () => { if (el.dataset.tok == tok) el.innerHTML = html; } });
  }

  function narrate() { const h = narrative(st.run, st.base); typeInto($('#narr'), h); if ($('#cmdOut').style.display !== 'none') typeInto($('#cmdOut .txt'), h); }

  /* ================= timeline ================= */
  const scrub = $('#scrub'), scrubC = $('#scrubC');
  function drawScrub() {
    const r = st.run; if (!r) return; const w = scrub.clientWidth, h = scrub.clientHeight; if (!w) return; const dpr = Math.min(devicePixelRatio || 1, 2);
    scrubC.width = w * dpr; scrubC.height = h * dpr; const x = scrubC.getContext('2d'); x.scale(dpr, dpr);
    const F = nFrames(), X = f => f / F * w;
    x.fillStyle = 'rgba(255,255,255,.04)'; x.fillRect(0, h / 2 - 3, w, 6);
    const g = x.createLinearGradient(0, 0, w, 0); g.addColorStop(0, 'rgba(34,211,238,.25)'); g.addColorStop(1, 'rgba(34,211,238,.9)'); x.fillStyle = g; x.fillRect(0, h / 2 - 3, X(st.t), 6);
    x.fillStyle = '#5b6f8c'; x.font = '9.5px "JetBrains Mono",monospace';
    for (let hh = 0; hh <= 72; hh += 12) { const xx = X(hh / r.r.frameHours); x.fillRect(xx, h / 2 + 5, 1, 4); x.fillText(hh + 'h', Math.min(xx + 2, w - 22), h - 2); }
    $$('#scrub .ev').forEach(e => e.remove());
    const ev = [{ f: r.m.peakAreaFrame, t: `Peak affected area ${fmt(r.m.peakArea)} km²` }];
    const cross = r.m.area.findIndex(v => v >= 500); if (cross > 0) ev.push({ f: cross, t: 'Affected area passes 500 km²' });
    r.first.forEach((f, n) => { if (f !== null && f > 0) ev.push({ f, t: `${STN[n].id} enters the plume` }); });
    const placed = []; ev.sort((a, b) => a.f - b.f).forEach(e => { const p = placed.find(q => Math.abs(q.f - e.f) < 1); if (p) p.t += ' · ' + e.t; else placed.push(Object.assign({}, e)); });
    placed.forEach(e => { const d = document.createElement('div'); d.className = 'ev'; d.style.left = (e.f / F * 100) + '%'; d.dataset.t = `T+${e.f * r.r.frameHours}h · ${e.t}`; d.addEventListener('pointerdown', q => { q.stopPropagation(); stop(); st.t = e.f; }); scrub.appendChild(d); });
    miniChart();
  }
  function miniChart() {
    const r = st.run, svg = $('#miniChart'), w = 220, h = 48, mx = Math.max(r.m.peakArea, st.base ? st.base.m.peakArea : 0, 1), F = nFrames();
    const path = a => a.map((v, f) => (f ? 'L' : 'M') + (f / F * w).toFixed(1) + ' ' + (h - 4 - v / mx * (h - 10)).toFixed(1)).join('');
    svg.innerHTML = (st.base && st.base !== r ? `<path d="${path(st.base.m.area)}" fill="none" stroke="#f59e0b" stroke-width="1.2" stroke-dasharray="3 3" vector-effect="non-scaling-stroke"/>` : '') + `<path d="${path(r.m.area)}" fill="none" stroke="#22d3ee" stroke-width="1.6" vector-effect="non-scaling-stroke"/><line id="miniHead" x1="0" x2="0" y1="0" y2="${h}" stroke="#e0fbff" stroke-opacity=".6" vector-effect="non-scaling-stroke"/><text x="2" y="9" fill="#8ea3bf" font-size="8" font-family="JetBrains Mono">area ≥ 1 RU · ${fmt(r.m.area[Math.round(st.t)], 1)} km²</text>`;
  }
  let scrubbing = false;
  scrub.addEventListener('pointerdown', e => { scrubbing = true; scrub.setPointerCapture(e.pointerId); stop(); scrubTo(e); });
  scrub.addEventListener('pointermove', e => scrubbing && scrubTo(e));
  scrub.addEventListener('pointerup', () => scrubbing = false);
  function scrubTo(e) { const r = scrub.getBoundingClientRect(); st.t = clamp((e.clientX - r.left) / r.width, 0, 1) * nFrames(); }
  function play(from0) { if (from0 || st.t >= nFrames() - .01) st.t = 0; st.playing = true; $('#tPlayIco').innerHTML = '<path d="M2 1h3v10H2zM7 1h3v10H7z"/>'; $('#b3Film').textContent = '❚❚ Pause film'; }
  function stop() { st.playing = false; $('#tPlayIco').innerHTML = '<path d="M2 1l9 5-9 5z"/>'; $('#b3Film').textContent = '▶ Play as film'; }
  $('#tPlay').onclick = () => st.playing ? stop() : play(); $('#tStart').onclick = () => { stop(); st.t = 0; }; $('#tEnd').onclick = () => { stop(); st.t = nFrames(); };
  $$('#speeds button').forEach(b => b.onclick = () => { st.speed = +b.dataset.s; $$('#speeds button').forEach(x => x.classList.toggle('on', x === b)); });
  addEventListener('keydown', e => { if (e.target.closest('input,select,textarea')) return; if (e.code === 'Space' && inView($('#console'))) { e.preventDefault(); st.playing ? stop() : play(); } if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && inView($('#console'))) { stop(); st.t = clamp(Math.round(st.t) + (e.key === 'ArrowRight' ? 1 : -1), 0, nFrames()); } });
  const inView = el => { const r = el.getBoundingClientRect(); return r.top < innerHeight * .6 && r.bottom > innerHeight * .4; };

  /* ================= controls ================= */
  const CTL = [
    ['Ws', 'wind.speed_mps', 1], ['Wd', 'wind.direction_deg', 1], ['Cu', 'current.u_mps', 1], ['Cv', 'current.v_mps', 1],
    ['Qm', 'intensity.maumee', 1], ['Qd', 'intensity.detroit', 1], ['Qs', 'intensity.sandusky', 1], ['Df', 'diffusion_m2s', 1], ['Dk', 'decay_per_s', 1e-6]
  ];
  const getP = path => path.split('.').reduce((o, k) => o[k], st.P), setP = (path, v) => { const ks = path.split('.'), last = ks.pop(); ks.reduce((o, k) => o[k], st.P)[last] = v; };
  let deb;
  CTL.forEach(([id, path, mul]) => {
    const s = $('#s' + id), n = $('#n' + id);
    const apply = (val, from) => { val = clamp(+val, +s.min, +s.max); if (!isFinite(val)) return; setP(path, +(val * mul).toPrecision(12)); if (from !== 's') s.value = val; if (from !== 'n') n.value = val; setFill(s); if (id === 'Wd') $('#wCard').textContent = '(' + cardinal(val) + ')'; liveFlow(); clearTimeout(deb); deb = setTimeout(() => quickRun('preview'), 90); };
    s.addEventListener('input', () => apply(s.value, 's')); n.addEventListener('change', () => apply(n.value, 'n'));
  });
  function syncControls() { CTL.forEach(([id, path, mul]) => { const v = +(getP(path) / mul).toPrecision(10), s = $('#s' + id), n = $('#n' + id); s.value = v; n.value = v; setFill(s); }); $('#wCard').textContent = '(' + cardinal(st.P.wind.direction_deg) + ')'; paintInfo(); }
  function liveFlow() { const e = S.effectiveCurrent(st.P); allMaps.forEach(m => m.setFlow(e.u, e.v)); if (plumeScene) plumeScene.setFlow(e.u, e.v); }
  $('#liveWindBtn').onclick = () => liveWind();
  async function liveWind() {
    const msg = $('#liveWindMsg');
    if (navigator.onLine === false) { msg.textContent = 'Offline, keeping the manual wind. Everything else works offline.'; toast('Offline: live wind unavailable, manual wind kept'); return false; }
    msg.textContent = 'Fetching the Open-Meteo model wind for 41.7°N 83.2°W…';
    const ac = new AbortController(), to = setTimeout(() => ac.abort(), 6000);
    try {
      const r = await fetch('https://api.open-meteo.com/v1/forecast?latitude=41.7&longitude=-83.2&current=wind_speed_10m,wind_direction_10m&wind_speed_unit=ms', { signal: ac.signal });
      if (!r.ok) throw new Error('HTTP ' + r.status); const j = await r.json(), spd = +j.current.wind_speed_10m, dir = Math.round(j.current.wind_direction_10m) % 360;
      st.P.wind = { speed_mps: Math.round(clamp(spd, 0, 20) * 2) / 2, direction_deg: dir }; syncControls();
      msg.innerHTML = `Open-Meteo model value, ${j.current.time.replace('T', ' ')} UTC: ${spd.toFixed(1)} m/s from ${dir}° (${cardinal(dir)}). <span class="chip b-live">Live external (model)</span>`;
      quickRun('preview'); return true;
    } catch (e) { msg.textContent = `Live wind unavailable right now (${e.name === 'AbortError' ? 'timed out' : 'network'}), keeping the manual wind.`; return false; }
    finally { clearTimeout(to); }
  }
  $('#runBtn').onclick = async () => { const r = await jobRun('manual run'); if (r) play(true); };
  $('#snapBtn').onclick = () => snapshot(); $('#cSnap').onclick = () => snapshot();
  $('#resetBtn').onclick = () => { resetAll(false); toast('Inputs reset to the HydroSpectre baseline'); };
  $('#cDef').onclick = () => { st.base = st.defaultRun; afterBase(); toast('Baseline = the default HydroSpectre baseline'); };
  function snapshot(quiet) { if (!st.run) return; st.base = st.run; afterBase(); if (!quiet) toast('❄ Current run frozen as the baseline snapshot'); }
  function afterBase() { sync3D(); updateKPIs(); drawScrub(); updateCompare(true); narrate(); setRunBadge(); lastKey = ''; }
  function setRunBadge() { if (!st.run) return; $('#runBadge').textContent = st.run === st.base ? 'Baseline snapshot' : 'Scenario'; }
  function resetAll(baseToo) { st.P = S.clone(S.DEFAULTS); syncControls(); if (baseToo) st.base = st.defaultRun; setRun(st.defaultRun); st.t = nFrames(); }

  // modes
  const modeBtns = { inspect: $('#mInspect'), paint: $('#mPaint'), wind: $('#mWind') };
  Object.entries(modeBtns).forEach(([m, b]) => b.onclick = () => setMode(m));
  function setMode(m) {
    st.mode = m; mainMap.mode = m; Object.entries(modeBtns).forEach(([k, b]) => b.classList.toggle('on', k === m));
    const h = $('#modeHint'); h.innerHTML = m === 'paint' ? '<b>Paint</b> · click or drag on the lake to add or strengthen a source' : m === 'wind' ? '<b style="color:#67e8f9">Wind</b> · drag across the map in the direction the wind blows' : ''; h.style.opacity = m === 'inspect' ? 0 : 1;
    if (m === 'paint' && st.view === 'diff') setView('conc');
  }
  $('#mSat').onclick = () => { const on = !mainMap.sat; allMaps.forEach(m => m.setSatellite(on)); $('#mSat').classList.toggle('on', on); };
  $('#mDiff').onclick = () => setView(st.view === 'diff' ? 'conc' : 'diff');
  $('#m3d').onclick = () => $('#plume').scrollIntoView({ behavior: 'smooth' });
  function setView(v) { st.view = v; $('#mDiff').classList.toggle('on', v === 'diff'); lastKey = ''; if (v === 'diff' && st.base === st.run) toast('Baseline and current run are the same, snapshot, then change something'); }
  $('#zIn').onclick = () => mainMap.zoomAt(1.4, mainMap.W / 2, mainMap.H / 2); $('#zOut').onclick = () => mainMap.zoomAt(1 / 1.4, mainMap.W / 2, mainMap.H / 2); $('#zHome').onclick = () => mainMap.setView(mainMap.home);
  let wheelHintT = 0; mainMap.onWheelHint = () => { if (performance.now() - wheelHintT < 4000) return; wheelHintT = performance.now(); toast('Click the map first (or hold ⌘/Ctrl) to zoom with the wheel'); };
  // map callbacks
  const ro = $('#readout');
  mainMap.onHover = h => {
    if (!h || !st.curField) { ro.style.opacity = 0; return; }
    const k = h.cell.j * nx + h.cell.i, c = st.curField[k], d = st.view === 'diff' && st.baseField ? c - st.baseField[k] : null;
    ro.innerHTML = (d !== null ? `Δ scenario − baseline = <b>${d.toFixed(3)} RU</b> ${d < -.01 ? '<span style="color:#60a5fa">cleaner</span>' : d > .01 ? '<span style="color:#fb7185">dirtier</span>' : ''}` : `C = <b>${c.toFixed(3)} RU</b> ${c >= 1 ? '<span style="color:#fbbf24">· affected</span>' : ''}`) + `<br>cell (${h.cell.i}, ${h.cell.j}) · ${h.ll.lat.toFixed(3)}°N ${Math.abs(h.ll.lon).toFixed(3)}°W<br>T+${hourOf(st.t).toFixed(1)}h · <span style="color:#fcd34d">simulated</span>`;
    ro.style.opacity = 1; ro.style.left = Math.min(h.px + 16, mainMap.W - 250) + 'px'; ro.style.top = Math.min(h.py + 16, mainMap.H - 70) + 'px';
  };
  mainMap.onPaint = (ll, end) => {
    if (end) { paintInfo(); runPainted(); return; }
    paintAt(ll.lon, ll.lat);
  };
  async function runPainted() { const r = await jobRun('painted source'); if (r) play(true); }
  function paintAt(lon, lat) {
    if (!S.isWater(lon, lat)) return false;
    const E = st.P.extra, near = E.find(e => Math.hypot((e.lon - lon) * 74, (e.lat - lat) * 111) < 7);
    if (near) near.intensity = Math.min(200, near.intensity + 3); else if (E.length < 12) E.push({ lon: +lon.toFixed(4), lat: +lat.toFixed(4), intensity: 40, radius_m: 3000 });
    allMaps.forEach(m => m.setPaint(E)); if (plumeScene) plumeScene.setPaint(E); paintInfo(); return true;
  }
  function paintInfo() {
    const E = st.P.extra, el = $('#paintInfo');
    if (!E.length) { el.innerHTML = 'No painted sources, pick the brush in the left rail and drag on the lake.'; return; }
    el.innerHTML = `${E.length} painted source${E.length > 1 ? 's' : ''}, ${fmt(E.reduce((a, e) => a + e.intensity, 0))} RU·km²/h in total (user input). <a href="#" id="clearPaint">Clear</a>`;
    $('#clearPaint').onclick = e => { e.preventDefault(); st.P.extra = []; allMaps.forEach(m => m.setPaint([])); if (plumeScene) plumeScene.setPaint([]); paintInfo(); quickRun('preview'); };
  }
  mainMap.onWind = (dir, spd, end) => { if (end) { quickRun('preview'); return; } st.P.wind = { speed_mps: spd, direction_deg: dir }; syncControls(); liveFlow(); };
  mainMap.onStation = n => { selectStation(n); toast(`${STN[n].name}, card opened in Field Ops`); };
  mainMap.onSource = n => toast(`${PRE[n].name}: ${fmt(st.P.intensity[PRE[n].id], 1)} RU·km²/h${PRE[n].id === 'sandusky' && !st.P.intensity.sandusky ? ' (off in the baseline)' : ''}`);
  [mapA, mapB, locMap].forEach(m => m.onStation = n => selectStation(n));

  /* ================= 3D ================= */
  function sync3D() {
    if (!plumeScene) return;
    plumeScene.setMode(st.diff3d ? 'diff' : 'conc', st.base ? st.base.frames : null);
    plumeScene.setGhost(st.base ? st.base.frames : null, st.ghost);
    $('#b3Ghost').textContent = 'Ghost: ' + (st.ghost ? 'on' : 'off'); $('#b3Ghost').classList.toggle('on', st.ghost);
    $('#b3Diff').textContent = 'Difference: ' + (st.diff3d ? 'on' : 'off'); $('#b3Diff').classList.toggle('on', st.diff3d);
    $('#h3M').textContent = st.diff3d ? 'difference (blue = cleaner)' : 'concentration';
  }
  function onPick3D(kind, idx) {
    const el = $('#pick'); el.style.display = 'block';
    if (kind === 'station') {
      const s = STN[idx], p = st.run.probes[idx], v = p ? p[Math.round(st.t)] : null, chl = latest(s, 'chlorophyll_a');
      el.innerHTML = `<div class="eyebrow" style="color:#67e8f9">${s.name}</div><div style="margin-top:6px;font-size:12.5px">Simulated: <b class="num">${v === null ? 'n/a (land cell)' : v.toFixed(2) + ' RU'}</b> <span class="chip b-sim">Simulated</span></div>` + (chl ? `<div style="margin-top:4px;font-size:12.5px">Chl-a: <b class="num">${chl.v === null ? '< DL' : fmt(chl.v, 2) + ' µg/L'}</b> <span class="chip b-mea">${chl.d.slice(0, 10)}</span></div>` : '<div class="tiny" style="margin-top:4px">Buoy: meteorology and water temperature</div>') + `<a href="#field" class="tiny">Open in Field Ops ↓</a>`;
      el.querySelector('a').onclick = () => selectStation(idx);
      selectStation(idx, true);
    } else {
      const p = PRE[idx]; el.innerHTML = `<div class="eyebrow" style="color:#fde68a">${p.name}</div><div style="margin-top:6px;font-size:12.5px">Load <b class="num">${fmt(st.P.intensity[p.id], 1)}</b> RU·km²/h · σ ${p.radius_m / 1000} km</div><div class="tiny" style="margin-top:3px">${p.kind.replace('_', ' ')}${p.id === 'sandusky' && !st.P.intensity.sandusky ? ' · off in the baseline' : ''}</div>`;
    }
  }
  if (plumeScene) {
    $('#b3Over').onclick = () => { plumeScene.overview(); $('#pick').style.display = 'none'; };
    $('#b3Film').onclick = () => st.playing ? stop() : play(true);
    $('#b3Ghost').onclick = () => { st.ghost = !st.ghost; sync3D(); if (st.ghost && st.base === st.run) toast('Ghost = baseline snapshot; it overlaps exactly until you change something'); };
    $('#b3Diff').onclick = () => { st.diff3d = !st.diff3d; sync3D(); };
    $('#b3Sat').onclick = () => { st.sat3d = !st.sat3d; plumeScene.setSat(st.sat3d ? .95 : .42); $('#b3Sat').textContent = 'Basemap: ' + (st.sat3d ? 'satellite' : 'dim'); $('#b3Sat').classList.toggle('on', st.sat3d); };
    const fly = $('#fly');
    PRE.forEach((p, n) => { const b = document.createElement('button'); b.className = 'btn btn-sm glass'; b.textContent = '✺ ' + RIV[p.id]; b.onclick = () => { plumeScene.focus('source', n); onPick3D('source', n); }; fly.appendChild(b); });
    STN.forEach((s, n) => { const b = document.createElement('button'); b.className = 'btn btn-sm glass'; b.textContent = s.id; b.onclick = () => { plumeScene.focus('station', n); onPick3D('station', n); }; fly.appendChild(b); });
  }

  /* ================= Intervention Studio (compare) ================= */
  const IVS = [
    { id: 'ag', name: 'Agricultural Runoff Reduction', media: 'farm_paulding_oh', on: true, f: .4, desc: 'Field practices (4R nutrient stewardship, cover crops, drainage water management) as a fractional cut in agricultural tributary load, Maumee and Sandusky.', effect: 'load ×= (1 − fraction)' },
    { id: 'ww', name: 'Wastewater Treatment Upgrade', media: 'wastewater_plant', on: false, f: .3, desc: 'Tighter effluent phosphorus limits at municipal plants as a fractional cut in point-source load, Detroit River mouth.', effect: 'load ×= (1 − fraction)' },
    { id: 'wl', name: 'Wetland / Riparian Buffer', media: 'constructed_wetland', on: false, f: .5, zone: 'maumee_bay', desc: 'Nutrient retention by restored coastal wetlands as extra first-order removal in a nearshore zone. Illustrative rate, not calibrated.', effect: 'k += fraction × 1/86400 s⁻¹ in zone' }
  ];
  const credit = key => { const m = D.media[key] || {}; return m.author ? `Photo: ${m.author}${m.captured_at ? ' (' + m.captured_at.slice(0, 7) + ')' : ''}, ${m.license}${m.landing_page ? ` via <a href="${m.landing_page}" target="_blank" rel="noopener">Wikimedia Commons</a>` : ''}` : ''; };
  function renderIVs() {
    $('#ivs').innerHTML = IVS.map((v, k) => `<div class="ivcard ${v.on ? 'on' : ''}" data-k="${k}"><img src="assets/media/${v.media}.webp" alt="" loading="lazy"><div><h4><span>${v.name}</span><input type="checkbox" class="chk" ${v.on ? 'checked' : ''}></h4><p>${v.desc}</p></div>
      <div class="ctl"><div class="field" style="margin:4px 0 0"><div class="top"><span>${v.id === 'wl' ? 'Removal fraction' : 'Load reduction'}</span><span class="num">${Math.round(v.f * 100)}%</span></div><input type="range" class="hs-range" min="0" max="100" step="5" value="${Math.round(v.f * 100)}"></div>
      ${v.id === 'wl' ? `<select class="hs-input" style="margin-top:6px"><option value="maumee_bay" ${v.zone === 'maumee_bay' ? 'selected' : ''}>Maumee Bay nearshore wetlands</option><option value="sandusky_bay" ${v.zone === 'sandusky_bay' ? 'selected' : ''}>Sandusky Bay marshes</option></select>` : ''}
      <div class="tiny num" style="margin-top:4px">${v.effect}</div></div><div class="credit">${credit(v.media)}</div></div>`).join('');
    $$('.ivcard').forEach(c => {
      const v = IVS[+c.dataset.k];
      c.querySelector('.chk').onchange = e => { v.on = e.target.checked; c.classList.toggle('on', v.on); };
      const rg = c.querySelector('input[type=range]'); setFill(rg); rg.oninput = () => { v.f = rg.value / 100; c.querySelector('.top .num').textContent = rg.value + '%'; setFill(rg); };
      const sel = c.querySelector('select'); if (sel) sel.onchange = () => v.zone = sel.value;
    });
  }
  renderIVs();
  function applyInterventions(P) {
    const Q = S.clone(P), log = [];
    IVS.filter(v => v.on && v.f > 0).forEach(v => {
      if (v.id === 'ag') ['maumee', 'sandusky'].forEach(id => { if (Q.intensity[id] > 0) { log.push(`${RIV[id]} ${fmt(Q.intensity[id], 1)} → ${fmt(Q.intensity[id] * (1 - v.f), 1)}`); Q.intensity[id] = +(Q.intensity[id] * (1 - v.f)).toFixed(9); } });
      if (v.id === 'ww' && Q.intensity.detroit > 0) { log.push(`Detroit ${fmt(Q.intensity.detroit, 1)} → ${fmt(Q.intensity.detroit * (1 - v.f), 1)}`); Q.intensity.detroit = +(Q.intensity.detroit * (1 - v.f)).toFixed(9); }
      if (v.id === 'wl') { const ex = Q.wetlands.find(z => z.zone_id === v.zone); if (ex) ex.removal_fraction = Math.min(1, ex.removal_fraction + v.f); else Q.wetlands.push({ zone_id: v.zone, removal_fraction: v.f }); log.push(`wetland ${v.zone.replace('_', ' ')} ${Math.round(v.f * 100)}%`); }
    });
    return { Q, log };
  }
  $('#ivRun').onclick = async () => {
    const { Q, log } = applyInterventions(st.P); if (!log.length) { toast('Tick at least one treatment with a fraction above 0%'); return; }
    snapshot(true); st.P = Q; syncControls(); const r = await jobRun('comparison: ' + log.join(', ')); if (r) { r.name = 'Baseline + ' + IVS.filter(v => v.on && v.f > 0).map(v => v.name.split(' ')[0].toLowerCase()).join(' + '); $('#runName').textContent = r.name; st.t = nFrames(); repaintDiff(); toast('Comparison ready, difference overlay below'); }
  };
  $('#diffBtn').onclick = () => { st.cmpDiff = !st.cmpDiff; $('#diffBtn').classList.toggle('on', st.cmpDiff); lastKey = ''; if (st.cmpDiff) repaintDiff(); };
  function repaintDiff() { mapB.reveal = 0; mapB._rv = performance.now(); }
  function updateCompare(repaint) {
    const r = st.run, b = st.base; if (!r || !b) return;
    const pct = (a, z) => z > 0 ? (a - z) / z * 100 : null, sp = (el, v) => { el.textContent = v === null ? 'n/a' : (v > 0 ? '+' : '') + v.toFixed(1) + '%'; el.style.color = v === null ? '' : v < -.05 ? '#60a5fa' : v > .05 ? '#fb7185' : ''; };
    sp($('#cMass'), pct(r.m.finalMass, b.m.finalMass)); sp($('#cArea'), pct(r.m.area[r.m.area.length - 1], b.m.area[b.m.area.length - 1])); sp($('#cPeak'), pct(r.m.max[r.m.max.length - 1], b.m.max[b.m.max.length - 1]));
    const ratio = r.m.finalMass / b.m.finalMass; roll($('#cRatio'), ratio, 3, 900); $('#cRatio').style.color = ratio < .9995 ? '#60a5fa' : ratio > 1.0005 ? '#fb7185' : '';
    const hR = hitsAt(r, r.frames.length - 1), hB = hitsAt(b, b.frames.length - 1);
    $('#cStations').innerHTML = 'Probes at T+72h: ' + STN.filter(s => s.water).map(s => { const n = STN.indexOf(s); return hR[n] && !hB[n] ? `<b style="color:#fb7185">${s.id}↑</b>` : !hR[n] && hB[n] ? `<b style="color:#60a5fa">${s.id}↓</b>` : hR[n] ? `<span style="color:#fcd34d">${s.id}</span>` : `<span class="faint">${s.id}</span>`; }).join(' · ') + ' <span class="faint">(↑ entered · ↓ left · amber inside)</span>';
    $('#cHashes').textContent = b === r ? 'baseline = scenario (identical)' : 'baseline vs scenario runs differ, fingerprints in the brief';
    $('#mapBName').textContent = b === r ? 'Scenario (= baseline)' : 'Scenario';
    cmpChart(); if (repaint) repaintDiff();
  }
  function cmpChart() {
    const svg = $('#cmpChart'), w = Math.max(300, svg.clientWidth || 600), h = 170, r = st.run, b = st.base; svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    const F = nFrames(), mx = Math.max(...r.m.area, ...b.m.area, 1) * 1.08, X = f => 40 + f / F * (w - 50), Y = v => h - 22 - v / mx * (h - 34);
    const path = a => a.map((v, f) => (f ? 'L' : 'M') + X(f).toFixed(1) + ' ' + Y(v).toFixed(1)).join('');
    let g = ''; for (let q = 0; q <= 3; q++) { const v = mx / 1.08 * q / 3; g += `<line x1="40" x2="${w - 10}" y1="${Y(v)}" y2="${Y(v)}" stroke="rgba(148,197,255,.1)"/><text x="34" y="${Y(v) + 3}" text-anchor="end" fill="#5b6f8c" font-size="10" font-family="JetBrains Mono">${fmt(v)}</text>`; }
    [0, 36, 72].forEach(hh => g += `<text x="${X(hh / 2)}" y="${h - 4}" text-anchor="middle" fill="#5b6f8c" font-size="10" font-family="JetBrains Mono">T+${hh}h</text>`);
    g += `<path d="${path(b.m.area)}" fill="none" stroke="#f59e0b" stroke-width="2"/><path class="draw" d="${path(r.m.area)}" fill="none" stroke="#22d3ee" stroke-width="2"/><line id="cmpHead" x1="${X(st.t)}" x2="${X(st.t)}" y1="8" y2="${h - 20}" stroke="#e0fbff" stroke-opacity=".5"/>`;
    g += `<text x="44" y="12" fill="#8ea3bf" font-size="10.5" font-family="Inter">Baseline ${fmt(b.m.peakArea, 1)} km² peak · Scenario ${fmt(r.m.peakArea, 1)} km² peak</text>`;
    svg.innerHTML = g; const p = svg.querySelector('.draw'), L = p.getTotalLength(); p.style.strokeDasharray = L; p.style.strokeDashoffset = L; p.getBoundingClientRect(); p.style.transition = 'stroke-dashoffset 1.3s cubic-bezier(.22,1,.36,1)'; p.style.strokeDashoffset = 0;
  }

  /* ================= Field Ops ================= */
  const latest = (s, m) => { const a = s.series[m]; if (!a || !a.length) return null; const x = a[a.length - 1]; return { d: x[0], v: x[1], f: x[2], u: x[3] }; };
  const METRIC_NAMES = { chlorophyll_a: 'Chlorophyll-a (extracted)', particulate_microcystin: 'Particulate microcystin', phycocyanin: 'Phycocyanin (extracted)', dissolved_oxygen: 'Dissolved oxygen', secchi_depth: 'Secchi depth', specific_conductance: 'Specific conductance', turbidity: 'Turbidity', water_temperature: 'Water temperature', wind_speed: 'Wind speed', wind_direction: 'Wind direction (from)' };
  const UNIT = u => ({ ug_L: 'µg/L', 'ug/L': 'µg/L', degC: '°C', 'm/s': 'm/s', deg_from: '°', 'mg/L': 'mg/L', m: 'm', 'uS/cm': 'µS/cm', NTU: 'NTU' }[u] || u);
  function renderCards() {
    const fi = Math.round(st.t), hits = st.run ? hitsAt(st.run, fi) : [];
    $('#cards').innerHTML = STN.map((s, n) => { const nm = Object.keys(s.series).length, last = Object.values(s.series).flat().map(x => x[0]).sort().pop() || ''; return `<button class="scard ${n === st.sel ? 'sel' : ''} ${hits[n] ? 'hit' : ''}" data-n="${n}"><img src="assets/media/${s.media}.webp" alt="" loading="lazy"><div class="b"><h4><i></i>${s.kind === 'buoy' ? 'NDBC 45005 West Erie' : s.name}</h4><div class="m">${nm} metrics · last ${last.slice(0, 10)}</div><div class="cr">${credit(s.media).replace(/<[^>]+>/g, '')}</div></div></button>`; }).join('');
    $$('.scard').forEach(c => c.onclick = () => selectStation(+c.dataset.n));
  }
  function selectStation(n, quiet) {
    st.sel = n; $$('.scard').forEach((c, k) => c.classList.toggle('sel', k === n)); allMaps.forEach(m => m.setStationState(st.run ? hitsAt(st.run, st.t) : [], n));
    $('#obsSt').value = n; fillMetrics(); renderStation(true); drawObs();
  }
  function renderStation(anim) {
    const s = STN[st.sel], el = $('#spanel'); if (!s || !st.run) return;
    const fi = Math.round(st.t), h = fi * st.run.r.frameHours, p = st.run.probes[st.sel], v = p ? p[fi] : null, first = st.run.first[st.sel];
    const rows = Object.keys(s.series).filter(k => !(s.kind === 'buoy' && k === 'wind_direction')).map(k => { const l = latest(s, k); return `<tr><td>${METRIC_NAMES[k] || k}</td><td class="v">${l.v === null || l.f === 'below_detection_limit' ? 'below detection' : fmt(l.v, 2) + ' ' + UNIT(l.u)}</td><td class="f">${l.d.slice(0, 10)}<br>${l.f.replace(/_/g, ' ')}</td></tr>`; }).join('');
    el.innerHTML = `<div class="ph"><span class="eyebrow">${s.kind === 'buoy' ? 'NDBC buoy' : 'Weekly sampling site'}</span><span class="chip b-cac">Cached snapshot</span></div>
      <h3 style="font:700 22px var(--display);margin-top:4px">${s.name}</h3><div class="tiny num">${s.lat.toFixed(4)}°N, ${Math.abs(s.lon).toFixed(4)}°W · grid cell (${s.i}, ${s.j})${s.water ? '' : ', land at 2 km'}</div>
      <img src="assets/media/${s.media}.webp" alt=""><div class="tiny" style="margin-top:4px">${credit(s.media)}</div>
      <div class="ph" style="margin-top:12px"><span class="ptitle">Latest observations</span><span class="chip b-mea">Measured</span></div>
      <table class="obs">${rows}</table>
      <div class="simbox"><div class="ph"><span class="ptitle" style="font-size:10.5px">Model at this cell · T+${h}h</span><span class="chip b-sim">Simulated</span></div>
      <div style="font:600 22px var(--mono);margin-top:6px;color:${v !== null && v >= 1 ? '#fbbf24' : 'var(--hs-text)'}">${v === null ? 'n/a' : v.toFixed(3) + ' <small class="tiny">RU</small>'}</div>
      <div class="tiny">${v === null ? 'This station falls on a land cell of the 192×88 grid, so it is not a probe (same rule as the original).' : (v >= 1 ? 'Inside the plume' : 'Outside the plume') + ' · ' + (first === null ? 'never ≥ 1 RU in 72 h' : 'first ≥ 1 RU at T+' + first * st.run.r.frameHours + 'h')}</div>
      <div class="tiny" style="margin-top:6px">Side by side for context, not calibration: µg/L is a measured pigment or toxin; RU is the relative tracer of an educational transport proxy. They are never converted into each other.</div></div>
      <div class="tiny" style="margin-top:10px">Source: <a href="${s.source.url}" target="_blank" rel="noopener">${s.source.publisher}</a> · ${s.source.license} · retrieved ${s.source.retrieved_at.slice(0, 10)}</div>`;
    if (anim) { el.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 450, easing: 'cubic-bezier(.22,1,.36,1)' }); }
  }
  $('#obsSt').innerHTML = STN.map((s, n) => `<option value="${n}">${s.id === '45005' ? 'NDBC 45005' : 'GLERL ' + s.id}</option>`).join('');
  function fillMetrics() { const s = STN[st.sel], cur = $('#obsMetric').value, ks = Object.keys(s.series); $('#obsMetric').innerHTML = ks.map(k => `<option value="${k}">${METRIC_NAMES[k] || k}</option>`).join(''); $('#obsMetric').value = ks.includes(cur) ? cur : (ks.includes('chlorophyll_a') ? 'chlorophyll_a' : ks.includes('water_temperature') ? 'water_temperature' : ks[0]); }
  $('#obsSt').onchange = () => selectStation(+$('#obsSt').value); $('#obsMetric').onchange = drawObs;
  function drawObs() {
    const s = STN[st.sel], k = $('#obsMetric').value, a = (s.series[k] || []), svg = $('#obsChart'), w = Math.max(300, svg.clientWidth || 800), h = 200; svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    if (!a.length) { svg.innerHTML = ''; return; }
    const ts = a.map(x => Date.parse(x[0].replace(' ', 'T') + 'Z')), vals = a.map(x => x[1]), good = vals.filter(v => v !== null), mx = Math.max(...good, 0) * 1.1 || 1, mn = Math.min(0, ...good);
    const t0 = Math.min(...ts), t1 = Math.max(...ts), X = t => 44 + (t1 > t0 ? (t - t0) / (t1 - t0) : .5) * (w - 60), Y = v => h - 24 - (v - mn) / (mx - mn) * (h - 40);
    const buoy = s.kind === 'buoy'; let g = '';
    for (let q = 0; q <= 3; q++) { const v = mn + (mx - mn) / 1.1 * q / 3; g += `<line x1="44" x2="${w - 10}" y1="${Y(v)}" y2="${Y(v)}" stroke="rgba(148,197,255,.1)"/><text x="38" y="${Y(v) + 3}" text-anchor="end" fill="#5b6f8c" font-size="10" font-family="JetBrains Mono">${fmt(v, v < 10 ? 1 : 0)}</text>`; }
    if (!buoy) { let d = ''; a.forEach((x, n) => { if (x[1] === null) return; d += (d ? 'L' : 'M') + X(ts[n]).toFixed(1) + ' ' + Y(x[1]).toFixed(1); }); g += `<path d="${d}" fill="none" stroke="#2dd4bf" stroke-width="1.8"/>`; }
    a.forEach((x, n) => { g += x[1] === null ? `<text x="${X(ts[n])}" y="${h - 28}" text-anchor="middle" fill="#fda4af" font-size="9">DL</text>` : `<circle cx="${X(ts[n])}" cy="${Y(x[1])}" r="${buoy ? 1.6 : 3}" fill="#2dd4bf"/>`; });
    g += `<text x="44" y="${h - 4}" fill="#5b6f8c" font-size="10" font-family="JetBrains Mono">${a[0][0].slice(0, 10)}</text><text x="${w - 10}" y="${h - 4}" text-anchor="end" fill="#5b6f8c" font-size="10" font-family="JetBrains Mono">${a[a.length - 1][0].slice(0, 10)}</text>`;
    svg.innerHTML = g;
    $('#obsNote').innerHTML = `${a.length} records · ${UNIT(a[0][3])} · ${buoy ? 'NDBC historical QC, bloom dates 2011 / 2015 / 2017 / 2019' : 'GLERL 2026 season, provisional; “DL” = below detection limit (stored as null, never zero)'} <span class="chip b-mea">Measured</span>`;
  }

  /* ================= AI Commander ================= */
  const SUGG = [['Demo', 'cut Maumee by 30% and swing the wind to the northeast'], ['Try', 'worst case: all sources +50%'], ['Try', 'uniform 30% source reduction'], ['Try', 'switch on Sandusky, wind from the north at 8 m/s'], ['Try', 'wetland buffer in Maumee Bay 60%'], ['Try', 'calm day, no current'], ['Try', 'use live wind'], ['Honest', 'is the water safe to drink tomorrow?']];
  $('#sugg').innerHTML = SUGG.map(([k, t]) => `<button data-t="${t}"><em>${k}:</em>${t}</button>`).join('');
  $$('#sugg button').forEach(b => b.onclick = () => { $('#cmd').value = b.dataset.t; plan(); });
  $('#cmd').addEventListener('keydown', e => { if (e.key === 'Enter') plan(); });
  $('#cmdOpen').onclick = openCmd; if (!/Mac|iP/.test(navigator.platform || '')) $('#kbdK').textContent = 'Ctrl K';
  addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openCmd(); } if (e.key === 'Escape' && tour.on) stopTour(); });
  function openCmd() { $('#palette').scrollIntoView({ behavior: 'smooth', block: 'center' }); setTimeout(() => { $('#cmd').focus({ preventScroll: true }); $('#palette').classList.add('hs-coach-target'); setTimeout(() => $('#palette').classList.remove('hs-coach-target'), 1600); }, 500); }
  const DIRS = { 'north northeast': 22.5, 'east northeast': 67.5, 'east southeast': 112.5, 'south southeast': 157.5, 'south southwest': 202.5, 'west southwest': 247.5, 'west northwest': 292.5, 'north northwest': 337.5, northeast: 45, southeast: 135, southwest: 225, northwest: 315, north: 0, east: 90, south: 180, west: 270, nne: 22.5, ene: 67.5, ese: 112.5, sse: 157.5, ssw: 202.5, wsw: 247.5, wnw: 292.5, nnw: 337.5, ne: 45, se: 135, sw: 225, nw: 315 };
  const DK = Object.keys(DIRS).sort((a, b) => b.length - a.length);
  const CAN = ['Sources: “cut Maumee by 30%”, “double Detroit”, “switch on Sandusky”, “all sources +50%”', 'Wind: “wind from the northeast”, “wind 225°”, “8 m/s”, “30 km/h”, “calm”, “use live wind”', 'Transport: “current east 0.05”, “diffusion 80”, “no decay”', 'Interventions: “wetland buffer in Maumee Bay 60%”, “wastewater upgrade 40%”, “agricultural runoff reduction 30%”', '“reset”, “clear paint”'];
  function parse(text) {
    const t = ' ' + text.toLowerCase().replace(/[“”"]/g, '').replace(/\s+/g, ' ') + ' ', o = { set: {}, src: {}, wet: [], notes: [], warn: [], refuse: null, live: false, reset: false, clear: false, matched: [] }, P = st.P;
    if (/drink|potable|safe to (swim|drink)|swimm|forecast|tomorrow|next week|predict|toxic|health|beach/.test(t)) { o.refuse = 'This is an educational transport proxy in relative units. It cannot forecast, and it cannot say whether water is safe to drink or swim in, follow NOAA GLERL HAB bulletins and your local health and water-utility advisories.'; return o; }
    if (/\b(temperature|rain|sunlight|light|growth|grow the bloom|seiche|depth|ph)\b/.test(t)) { o.refuse = 'That process is not in this model: it moves a relative tracer with wind drift, a uniform current, diffusion and first-order decay, no temperature, rain, light, growth or 3-D circulation.'; return o; }
    if (/\breset\b|\bdefaults?\b|start over/.test(t)) { o.reset = true; o.matched.push('reset'); }
    if (/clear (the )?paint|remove (the )?paint/.test(t)) { o.clear = true; o.matched.push('clear paint'); }
    if (/live wind|real wind|current wind|today'?s wind|actual wind/.test(t)) { o.live = true; o.matched.push('live wind'); }
    t.split(/,| and | then |;|\. /).map(s => s.trim()).filter(Boolean).forEach(c => {
      const pct = (c.match(/([+-]?\d+(?:\.\d+)?)\s*(%|percent)/) || [])[1];
      const neg = /\b(cut|reduc|lower|decreas|drop|less|minus|trim|slash)/.test(c), pos = /\b(increas|rais|boost|more|plus|add)/.test(c) || /\+\s*\d/.test(c);
      // interventions
      if (/wetland|riparian|buffer/.test(c)) { const z = /sandusky/.test(c) ? 'sandusky_bay' : 'maumee_bay', f = pct !== undefined ? Math.abs(+pct) / 100 : .5; o.wet.push({ zone_id: z, removal_fraction: clamp(f, 0, 1) }); o.matched.push('wetland buffer'); if (pct === undefined) o.notes.push('no fraction given for the wetland → 50%'); return; }
      if (/wastewater|sewage|treatment plant|effluent/.test(c)) { const f = pct !== undefined ? Math.abs(+pct) / 100 : .3; o.src.detroit = P.intensity.detroit * (1 - f); o.matched.push('wastewater upgrade'); o.notes.push('wastewater upgrade targets municipal point sources → Detroit River mouth'); return; }
      if (/agricultur|runoff|farm/.test(c)) { const f = pct !== undefined ? Math.abs(+pct) / 100 : .3; ['maumee', 'sandusky'].forEach(id => { if (P.intensity[id] > 0) o.src[id] = P.intensity[id] * (1 - f); }); o.matched.push('agricultural runoff reduction'); o.notes.push('targets agricultural tributaries → Maumee (and Sandusky if on)'); return; }
      // sources
      const riv = ['maumee', 'detroit', 'sandusky'].filter(r => c.includes(r)), all = !riv.length && /all (sources|rivers|loads)|every (source|river)|\bsources?\b|\bloads?\b|worst case/.test(c);
      if (riv.length || all) {
        let mode = null, val = null;
        if (/(switch|turn) ?on|enable|activate/.test(c)) { mode = 'on'; }
        else if (/(shut|switch|turn) ?off|eliminat|remove|close|zero|stop/.test(c)) { mode = 'abs'; val = 0; }
        else if (/\bhalve|\bhalf\b/.test(c)) { mode = 'mul'; val = .5; } else if (/\bdouble\b/.test(c)) { mode = 'mul'; val = 2; } else if (/\btriple\b/.test(c)) { mode = 'mul'; val = 3; }
        else if (pct !== undefined) { const p = Math.abs(+pct) / 100; if (/\bto\s+\d/.test(c) && !neg && !pos) { mode = 'abs%'; val = p; } else if (neg || +pct < 0) { mode = 'mul'; val = 1 - p; } else if (pos) { mode = 'mul'; val = 1 + p; } else { mode = 'mul'; val = 1 - p; o.notes.push(`“${pct}%” with no verb read as a reduction`); } }
        else if (/worst case/.test(c)) { mode = 'mul'; val = 1.5; o.notes.push('“worst case” read as all sources +50%'); }
        const ids = all ? PRE.map(p => p.id).filter(id => P.intensity[id] > 0) : riv;
        if (mode) ids.forEach(id => { o.src[id] = mode === 'on' ? (P.intensity[id] > 0 ? P.intensity[id] : PRE.find(p => p.id === id).preset || 40) : mode === 'abs' ? 0 : mode === 'abs%' ? PRE.find(p => p.id === id).default * val : P.intensity[id] * val; o.matched.push(RIV[id]); });
        if (all && mode === 'mul') o.notes.push('“all sources” scales every active load by the same factor, the generic source reduction of the original');
        if (all && P.extra.length && mode === 'mul') { o.extraMul = val; o.notes.push('painted sources are scaled too'); }
      }
      // wind
      if (/wind|breeze|blow|gust|calm/.test(c)) {
        const deg = c.match(/(\d{1,3})\s*(°|deg|degrees)/); let dir = null, key = null;
        for (const k of DK) if (new RegExp('\\b' + k + '(erly)?\\b').test(c)) { key = k; break; }
        if (deg) dir = +deg[1] % 360; else if (key) dir = DIRS[key];
        if (dir !== null) { if (/toward|towards|blowing to|heading/.test(c)) { dir = (dir + 180) % 360; o.notes.push(`“toward ${key || dir + '°'}” → wind FROM ${dir}°`); } else if (key && /\bto (the )?/.test(c)) o.notes.push(`“to the ${key}” read as wind FROM the ${key} (meteorological convention; say “blowing toward” for the opposite)`); o.set['wind.direction_deg'] = Math.round(dir); o.matched.push('wind direction'); }
        const ms = c.match(/(\d+(?:\.\d+)?)\s*(m\/s|mps)/), kmh = c.match(/(\d+(?:\.\d+)?)\s*(km\/?h|kph|kmh)/), kt = c.match(/(\d+(?:\.\d+)?)\s*(knots?|kt)\b/);
        let sp; if (ms) sp = +ms[1]; else if (kmh) { sp = +kmh[1] / 3.6; o.notes.push(`${kmh[1]} km/h → ${(+kmh[1] / 3.6).toFixed(1)} m/s`); } else if (kt) sp = +kt[1] * .514; else if (/\bcalm\b|no wind/.test(c)) sp = 0; else if (/strong|gale|storm/.test(c)) sp = 12; else if (/light|gentle|breeze/.test(c)) sp = 2; else if (/double the wind/.test(c)) sp = P.wind.speed_mps * 2;
        if (sp !== undefined) { o.set['wind.speed_mps'] = Math.round(sp * 2) / 2; o.matched.push('wind speed'); }
      }
      if (/no current|still water/.test(c)) { o.set['current.u_mps'] = 0; o.set['current.v_mps'] = 0; o.matched.push('current'); }
      const cu = c.match(/current\s*(east|eastward|north|northward|west|south)?\D{0,8}(-?\d*\.?\d+)/); if (cu && !/wind/.test(c)) { let v = +cu[2]; if (Math.abs(v) > 1) v /= 100; const d = cu[1] || 'east'; if (/west|south/.test(d)) v = -v; o.set[/north|south/.test(d) ? 'current.v_mps' : 'current.u_mps'] = v; o.matched.push('current'); }
      const di = c.match(/diffusi\w*\D{0,10}(\d*\.?\d+)/); if (di) { o.set.diffusion_m2s = +di[1]; o.matched.push('diffusivity'); }
      if (/no decay/.test(c)) { o.set.decay_per_s = 0; o.matched.push('decay'); } else { const dk = c.match(/decay\D{0,10}(\d*\.?\d+(?:e-?\d+)?)/); if (dk) { let v = +dk[1]; if (v > 1e-3) v *= 1e-6; o.set.decay_per_s = v; o.matched.push('decay'); } }
    });
    const RG = { 'wind.speed_mps': [0, 20], 'wind.direction_deg': [0, 359], 'current.u_mps': [-.2, .2], 'current.v_mps': [-.2, .2], diffusion_m2s: [1, 200], decay_per_s: [0, 1e-5] };
    Object.keys(o.set).forEach(k => { const [a, b] = RG[k]; if (o.set[k] < a || o.set[k] > b) { o.warn.push(`${k} ${o.set[k]} is outside the control range ${a}–${b} → clamped`); o.set[k] = clamp(o.set[k], a, b); } });
    Object.keys(o.src).forEach(id => { const mx = id === 'sandusky' ? 200 : 300; if (o.src[id] > mx) o.warn.push(`${RIV[id]} ${fmt(o.src[id], 1)} exceeds the 0–${mx} slider → clamped`); o.src[id] = +clamp(o.src[id], 0, mx).toFixed(9); });
    return o;
  }
  let pending = null, planTok = 0;
  const LAB = { 'wind.speed_mps': ['Wind speed', v => v + ' m/s'], 'wind.direction_deg': ['Wind from', v => v + '° ' + cardinal(v)], 'current.u_mps': ['Current eastward', v => (+v).toFixed(2) + ' m/s'], 'current.v_mps': ['Current northward', v => (+v).toFixed(2) + ' m/s'], diffusion_m2s: ['Horizontal diffusivity', v => v + ' m²/s'], decay_per_s: ['Decay', v => (v * 1e6).toFixed(1) + '×10⁻⁶/s'] };
  async function plan() {
    const text = $('#cmd').value.trim(); if (!text) { toast('Type a command or pick a suggestion'); return null; }
    const my = ++planTok, steps = $$('#steps .step'), body = $('#planBody'), mark = (k, c) => steps.find(s => s.dataset.k === k).className = 'step ' + c;
    steps.forEach(s => s.className = 'step'); body.innerHTML = ''; pending = null;
    mark('parse', 'on'); await sleep(360); if (my !== planTok) return null;
    const p = parse(text), none = !p.refuse && !p.reset && !p.live && !p.clear && !Object.keys(p.set).length && !Object.keys(p.src).length && !p.wet.length;
    if (p.refuse || none) { mark('parse', p.refuse ? 'ok' : 'bad'); mark('validate', 'bad'); body.innerHTML = `<div class="fail"><b>${p.refuse ? 'Not something this model can answer.' : 'I could not map that to any control.'}</b> ${p.refuse || 'Nothing was changed and nothing will run.'}<br>What I can do:<ul>${CAN.map(s => `<li>${s}</li>`).join('')}</ul></div>`; return null; }
    mark('parse', 'ok'); mark('validate', 'on'); await sleep(340); if (my !== planTok) return null; mark('validate', 'ok'); mark('params', 'on');
    const P = st.P, Q = S.clone(p.reset ? S.DEFAULTS : P), items = [];
    if (p.reset) items.push(['Reset every control to the HydroSpectre baseline', 'defaults']);
    if (p.clear) { items.push(['Remove painted sources', `${P.extra.length} → 0`]); Q.extra = []; }
    Object.keys(p.src).forEach(id => { items.push([`${PRE.find(x => x.id === id).name.split(' (')[0]} load`, `${fmt(P.intensity[id], 1)} → <b>${fmt(p.src[id], 1)}</b> RU·km²/h`]); Q.intensity[id] = p.src[id]; });
    if (p.extraMul) Q.extra = Q.extra.map(e => Object.assign({}, e, { intensity: +(e.intensity * p.extraMul).toFixed(9) }));
    Object.keys(p.set).forEach(k => { const [n, f] = LAB[k], cur = k.split('.').reduce((o, q) => o[q], P); items.push([n, `${f(cur)} → <b>${f(p.set[k])}</b>`]); const ks = k.split('.'), last = ks.pop(); ks.reduce((o, q) => o[q], Q)[last] = p.set[k]; });
    p.wet.forEach(w => { items.push([`Wetland buffer, ${w.zone_id.replace('_', ' ')}`, `extra removal <b>${Math.round(w.removal_fraction * 100)}%</b> of 1/86400 s⁻¹`]); const ex = Q.wetlands.find(z => z.zone_id === w.zone_id); if (ex) ex.removal_fraction = Math.min(1, w.removal_fraction); else Q.wetlands.push(w); });
    if (p.live) items.push(['Fetch the live Open-Meteo wind (manual wind kept if offline)', 'on Execute']);
    p.warn.forEach(w => items.push([w, 'warning', 1])); p.notes.forEach(w => items.push(['Interpretation: ' + w, 'note', 1]));
    items.push(['Freeze the current run as the baseline snapshot', st.run.name.slice(0, 26)]); items.push(['Run the 72-hour job and paint the difference', 'on Execute']);
    body.innerHTML = items.map(([a, b, w]) => `<div class="pl ${w ? 'warn' : ''}"><span class="ck">${w ? '!' : '✓'}</span><span>${a}</span><span class="val">${b}</span></div>`).join('') + `<div class="foot"><span class="tiny">Parser: local rules · matched ${[...new Set(p.matched)].join(', ')} · <span class="chip" id="planState">nothing has run yet</span></span><button class="btn btn-primary mag" id="exec">▶ Execute plan</button></div>`;
    const rows = $$('#planBody .pl'); for (const r of rows) { await sleep(100); if (my !== planTok) return null; r.classList.add('in'); }
    mark('params', 'ok'); mark('ready', 'on'); pending = { p, Q }; $('#exec').onclick = execute; fx($('#exec')); return pending;
  }
  async function execute() {
    if (!pending) return; const { p, Q } = pending; pending = null; const b = $('#exec'); b.disabled = true; b.textContent = 'Running…';
    $$('#steps .step').find(s => s.dataset.k === 'ready').className = 'step ok';
    snapshot(true); st.P = Q; syncControls(); allMaps.forEach(m => m.setPaint(st.P.extra)); if (plumeScene) plumeScene.setPaint(st.P.extra);
    if (p.live && !(await liveWind())) toast('Live wind unavailable, manual wind kept');
    const r = await jobRun('AI Commander plan'); if (!r) return;
    b.textContent = '✓ Executed'; $('#planState').textContent = 'executed · ' + r.hash.slice(0, 12); $('#planState').className = 'chip b-der';
    $('#cmdOut').style.display = 'block'; typeInto($('#cmdOut .txt'), narrative(st.run, st.base)); play(true); return r;
  }

  /* ================= physics lab ================= */
  const TESTS = [['mass', 'Σ', 'Mass conserved without decay on the real lake mask', 'test_mass_conserved_without_decay_on_real_lake_mask'], ['sym', '⇋', 'Still-water point diffusion is symmetric', 'test_still_water_point_diffusion_is_symmetric'], ['repro', '#', 'Same inputs reproduce bit-identical output (seed 42)', 'test_same_inputs_reproduce_bit_identical_output'], ['lin', '×', 'Source reduction scales the result linearly, 30% cut → 0.700', 'test_source_reduction_scales_result_linearly']];
  $('#tests').innerHTML = TESTS.map(([id, ic, n, o]) => `<div class="test" id="t-${id}"><div class="ico">${ic}</div><div><h4>${n}</h4><div class="orig">original: services/api/tests/test_solver.py::${o}</div><div class="det">pending</div></div><div class="stamp">PASS</div></div>`).join('');
  let labBusy = false, labDone = false;
  async function runLab() {
    if (labBusy) return; labBusy = true; $('#labBtn').disabled = true; let pass = 0;
    $$('.test').forEach(e => { e.className = 'test'; e.querySelector('.stamp').className = 'stamp'; e.querySelector('.det').textContent = 'queued'; });
    for (const [id] of TESTS) {
      const el = $('#t-' + id), det = el.querySelector('.det'), stp = el.querySelector('.stamp'); el.classList.add('run'); det.textContent = 'running…'; await sleep(400);
      let r;
      if (id === 'repro') {
        det.innerHTML = 'two independent full runs with the current inputs · SHA-256 of every float32 frame<div class="hashes"><span class="hash" id="hA">----------------</span><span class="hash" id="hB">----------------</span></div>';
        const iv = setInterval(() => ['hA', 'hB'].forEach(i => { const e = $('#' + i); if (e) e.textContent = Math.random().toString(16).slice(2, 10) + Math.random().toString(16).slice(2, 10); }), 45);
        await sleep(600); r = S.tests.repro(st.P); clearInterval(iv); $('#hA').textContent = 'A ' + r.ha.slice(0, 16); await sleep(250); $('#hB').textContent = 'B ' + r.hb.slice(0, 16);
        if (r.pass) { $('#hA').classList.add('match'); $('#hB').classList.add('match'); }
      } else { r = S.tests[id === 'mass' ? 'mass' : id === 'sym' ? 'symmetry' : 'linearity'](); det.textContent = r.detail; }
      el.classList.remove('run'); stp.textContent = r.pass ? 'PASS' : 'FAIL'; stp.className = 'stamp ' + (r.pass ? 'pass' : 'fail'); if (r.pass) pass++; await sleep(250);
    }
    $('#labSum').innerHTML = `<b style="color:${pass === 4 ? '#6ee7b7' : '#fb7185'}">${pass} / 4 passed</b> · computed live in this tab · ${new Date().toLocaleTimeString()} · offline reference check: <span class="num">node tests/solver.test.js</span> compares frames to the Python original`;
    labBusy = false; labDone = true; $('#labBtn').disabled = false; window.__lab = pass;
  }
  $('#labBtn').onclick = runLab;
  new IntersectionObserver((es, o) => { if (es[0].isIntersecting && !labDone && !labBusy) { runLab(); o.disconnect(); } }, { threshold: .35 }).observe($('#labBox'));

  /* ================= decision brief ================= */
  let briefBusy = false;
  async function buildBrief() {
    if (briefBusy || !st.run) return; briefBusy = true; const b = st.base, r = st.run, doc = $('#briefDoc'), bs = $$('#bsteps .bstep');
    bs.forEach(x => x.className = 'bstep'); for (const x of bs) { x.className = 'bstep on'; await sleep(240); x.className = 'bstep ok'; }
    const now = new Date().toLocaleString('en-CA', { timeZone: 'America/Toronto', dateStyle: 'medium', timeStyle: 'short' }), L = b.frames.length - 1, Lr = r.frames.length - 1;
    const row = (k, f) => `<tr><td>${k}</td><td class="n">${f(b.P)}</td><td class="n">${f(r.P)}</td></tr>`, ch = (a, z, d = 0) => { const df = z - a, p = a ? df / a * 100 : 0; return `${df >= 0 ? '+' : ''}${fmt(df, d)} (${p >= 0 ? '+' : ''}${p.toFixed(1)}%)`; };
    const hB = hitsAt(b, L), hR = hitsAt(r, Lr);
    doc.className = ''; doc.innerHTML = `
      <div class="blk"><div class="meta">PLUMEPILOT · DECISION BRIEF · ${now} (Toronto)</div><h3>Western Lake Erie plume: scenario vs baseline</h3><div class="meta">model ${S.MODEL_VERSION} · seed ${S.SEED} · baseline sha256 ${b.hash.slice(0, 16)}… · scenario sha256 ${r.hash.slice(0, 16)}…</div></div>
      <div class="blk warn" style="margin-top:12px"><b>Educational transport proxy.</b> Concentrations are relative units (RU) of a 2-D tracer. Not a forecast; not a drinking-water or recreation safety assessment.</div>
      <div class="blk"><h5>Summary <span style="font-weight:400;text-transform:none;letter-spacing:0">(written by a template from the run numbers, no language model)</span></h5><div class="call">${b === r ? 'Scenario and baseline are the same run, snapshot a baseline and change at least one input for a comparison. ' : ''}${narrative(r, b)}</div></div>
      <div class="blk"><h5>Inputs</h5><table><tr><th>Parameter</th><th>Baseline</th><th>Scenario</th></tr>
        ${row('Wind', P => `${P.wind.speed_mps} m/s from ${P.wind.direction_deg}° ${cardinal(P.wind.direction_deg)}`)}${row('Background current (u, v)', P => `${P.current.u_mps}, ${P.current.v_mps} m/s`)}
        ${row('Loads Maumee / Detroit / Sandusky (RU·km²/h)', P => PRE.map(p => fmt(P.intensity[p.id], 1)).join(' / '))}${row('Painted sources', P => P.extra.length ? `${P.extra.length} (Σ ${fmt(P.extra.reduce((a, e) => a + e.intensity, 0))})` : 'none')}
        ${row('Wetland buffers', P => P.wetlands.length ? P.wetlands.map(w => w.zone_id.replace('_', ' ') + ' ' + Math.round(w.removal_fraction * 100) + '%').join(', ') : 'none')}${row('Diffusivity · decay', P => `${P.diffusion_m2s} m²/s · ${(P.decay_per_s * 1e6).toFixed(1)}×10⁻⁶/s`)}</table></div>
      <div class="blk"><h5>Results</h5><table><tr><th>Metric</th><th>Baseline</th><th>Scenario</th><th>Change</th></tr>
        <tr><td>Peak affected area, C ≥ 1 RU (derived)</td><td class="n">${fmt(b.m.peakArea, 1)} km²</td><td class="n">${fmt(r.m.peakArea, 1)} km²</td><td class="n">${ch(b.m.peakArea, r.m.peakArea, 1)}</td></tr>
        <tr><td>Total mass proxy at T+72h (simulated)</td><td class="n">${fmt(b.m.finalMass, 1)}</td><td class="n">${fmt(r.m.finalMass, 1)}</td><td class="n">ratio ${(r.m.finalMass / b.m.finalMass).toFixed(3)}</td></tr>
        <tr><td>Peak concentration (simulated)</td><td class="n">${b.m.peakRu.toFixed(2)} RU</td><td class="n">${r.m.peakRu.toFixed(2)} RU</td><td class="n">${ch(b.m.peakRu, r.m.peakRu, 2)}</td></tr>
        <tr><td>Probes inside the plume at T+72h (derived)</td><td class="n">${hB.filter(Boolean).length} / 8</td><td class="n">${hR.filter(Boolean).length} / 8</td><td class="n">${hR.filter(Boolean).length - hB.filter(Boolean).length >= 0 ? '+' : ''}${hR.filter(Boolean).length - hB.filter(Boolean).length}</td></tr></table></div>
      <div class="blk"><h5>Stations at T+72h</h5><table><tr><th>Station</th><th>Baseline RU</th><th>Scenario RU</th><th>Latest measured chl-a (provisional)</th></tr>
        ${STN.map((s, n) => { const c = latest(s, 'chlorophyll_a'), vb = b.probes[n], vr = r.probes[n]; return `<tr><td>${s.id}</td><td class="n">${vb ? vb[L].toFixed(2) + (hB[n] ? ' ●' : '') : 'n/a'}</td><td class="n">${vr ? vr[Lr].toFixed(2) + (hR[n] ? ' ●' : '') : 'n/a'}</td><td class="n">${c ? (c.v === null ? 'below detection' : fmt(c.v, 2) + ' µg/L') + ' · ' + c.d.slice(0, 10) : 'buoy, no chl-a'}</td></tr>`; }).join('')}</table>
        <div class="meta" style="margin-top:4px">● inside the 1 RU plume · n/a: station on a land cell of the 2 km grid · µg/L (measured) and RU (simulated) are different quantities and are not converted.</div></div>
      <div class="blk"><h5>Limits</h5><ul><li>2-D depth-averaged relative tracer; no growth, temperature, light, settling or toxin chemistry.</li><li>Uniform current + 2% wind drift; no 3-D hydrodynamics or seiches; no Niagara outflow.</li><li>Loads, painted sources and intervention fractions are user inputs, not measured efficiencies; cost is not modelled.</li></ul></div>
      <div class="blk"><h5>Data & disclosure</h5><div style="font-size:12px">NOAA GLERL & CIGLR weekly sampling (2026, provisional) and NOAA NDBC 45005 (public domain); Natural Earth; NASA Blue Marble NG. Snapshot cached from the deployed HydroSpectre API, 2026-11-30.<br>The underlying HydroSpectre project (solver, data pipeline, deployed app) was built at K-DUB Hacks, Nov 27–29 2026, and pre-dates the Creators AI Winter Challenge; this browser experience is the new work built on top of it.</div></div>`;
    for (const el of doc.querySelectorAll('.blk')) { await sleep(160); el.classList.add('in'); }
    $('#printBtn').disabled = false; briefBusy = false;
  }
  $('#briefBtn').onclick = buildBrief; $('#printBtn').onclick = () => { $$('#briefDoc .blk').forEach(b => b.classList.add('in')); print(); };

  /* ================= judge tour ================= */
  const tour = { on: false, tok: 0 }; class Cancel extends Error { }
  const ts = (ms, tok) => new Promise((res, rej) => setTimeout(() => tok === tour.tok && tour.on ? res() : rej(new Cancel()), ms));
  const hand = $('#hand');
  function moveHand(x, y, ms, tok) { hand.style.display = 'block'; if (!hand.style.left) { hand.style.left = x + 'px'; hand.style.top = y + 'px'; } return new Promise((res, rej) => gsap.to(hand, { left: x, top: y, duration: ms / 1000, ease: 'power2.inOut', overwrite: true, onUpdate() { if (tok !== tour.tok) { this.kill(); rej(new Cancel()); } }, onComplete: res })); }
  const scrollEl = (sel, block) => { const el = $(sel), top = el.getBoundingClientRect().top + scrollY - (block === 'center' ? Math.max(60, (innerHeight - el.offsetHeight) / 2) : 62); scrollTo({ top, behavior: 'smooth' }); };
  const focusEl = sel => { $$('.hs-coach-target').forEach(e => e.classList.remove('hs-coach-target')); if (sel) $(sel).classList.add('hs-coach-target'); };
  async function startTour() {
    if (tour.on) return; tour.on = true; const tok = ++tour.tok, T0 = performance.now(), TOTAL = 60000; $('#tour').classList.add('on');
    const prog = setInterval(() => { $('#tourBar').style.width = Math.min(100, (performance.now() - T0) / TOTAL * 100) + '%'; if (!tour.on) clearInterval(prog); }, 100);
    const say = (n, t) => { $('#tourN').textContent = n + ' / 6'; $('#tourT').innerHTML = t; };
    try {
      say(1, 'This lake is <b>computing right now</b>: the HydroSpectre solver steps the 72-hour baseline frame by frame behind the headline.'); scrollTo({ top: 0, behavior: 'smooth' }); await ts(6500, tok);
      say(2, 'Mission Control: painting a <b>new pollution source</b> in the central basin, then the real 72-hour job runs on it.');
      stop(); resetAll(true); setView('conc'); scrollEl('#console'); await ts(1400, tok); setMode('paint'); focusEl('#console');
      const pts = []; for (let q = 0; q <= 22; q++) { const u = q / 22; pts.push([-82.35 + u * .55, 41.78 + Math.sin(u * 3) * .05]); }
      let [hx, hy] = mainMap.toScreen(...pts[0]); const r0 = $('#mainMap').getBoundingClientRect(); hand.style.left = innerWidth / 2 + 'px'; hand.style.top = innerHeight * .85 + 'px'; await moveHand(r0.left + hx, r0.top + hy, 700, tok);
      for (const [lo, la] of pts) { const [x, y] = mainMap.toScreen(lo, la), rr = $('#mainMap').getBoundingClientRect(); await moveHand(rr.left + x, rr.top + y, 60, tok); mainMap.brush = [x, y]; paintAt(lo, la); paintAt(lo, la); }
      mainMap.brush = null; hand.style.display = 'none'; paintInfo(); focusEl('#jobChip');
      if (!(await jobRun('painted source (tour)'))) throw new Cancel(); st.speed = 2; $$('#speeds button').forEach(b => b.classList.toggle('on', b.dataset.s === '2')); play(true); await ts(5200, tok); setMode('inspect'); focusEl(null);
      say(3, 'The same frames in <b>3D over the real lake</b>. Flying to the Maumee mouth, then to a station the plume reaches.'); scrollEl('#stage3d', 'center'); await ts(1300, tok);
      if (plumeScene) { plumeScene.focus('source', 0); onPick3D('source', 0); await ts(3000, tok); const h = hitsAt(st.run, nFrames()); let si = h.findIndex(Boolean); if (si < 0) si = PROBES[0]; plumeScene.focus('station', si); onPick3D('station', si); await ts(3000, tok); plumeScene.overview(); } else await ts(3500, tok);
      st.speed = 1; $$('#speeds button').forEach(b => b.classList.toggle('on', b.dataset.s === '1'));
      say(4, '<b>AI Commander</b>: plain English becomes a checked plan. Nothing runs until Execute, the tour presses it for you.'); scrollEl('#palette', 'center'); await ts(1100, tok);
      const cmd = $('#cmd'), text = 'cut Maumee by 30% and swing the wind to the northeast'; cmd.value = ''; for (const ch of text) { cmd.value += ch; await ts(30, tok); }
      if (!(await plan())) throw new Cancel(); await ts(1500, tok);
      const eb = $('#exec'), er = eb.getBoundingClientRect(); hand.style.left = er.left - 120 + 'px'; hand.style.top = er.top + 60 + 'px'; await moveHand(er.left + er.width / 2, er.top + er.height / 2, 650, tok); eb.classList.add('hs-coach-target'); await ts(300, tok); hand.style.display = 'none';
      await execute(); await ts(2400, tok);
      say(5, '<b>Intervention Studio</b>: baseline vs scenario on the same scale. The difference overlay paints blue where the lake got cleaner, red where it got worse.'); stop(); st.t = nFrames(); scrollEl('#compare'); await ts(900, tok);
      if (!st.cmpDiff) $('#diffBtn').click(); else repaintDiff(); focusEl('#mapB'); await ts(5400, tok); focusEl(null);
      say(6, 'A <b>decision brief</b> generated from the two runs, inputs, numbers, station changes, limits. Printable.'); scrollEl('#brief'); await ts(900, tok); await buildBrief(); await ts(3600, tok);
      say(6, 'Tour complete. Everything you saw was computed live in this tab, take the controls.'); await ts(2000, tok);
    } catch (e) { if (!(e instanceof Cancel)) console.warn(e); }
    finally { tour.on = false; clearInterval(prog); $('#tour').classList.remove('on'); hand.style.display = 'none'; focusEl(null); setMode('inspect'); window.__tourDone = (window.__tourDone || 0) + 1; }
  }
  function stopTour() { tour.tok++; tour.on = false; $('#tour').classList.remove('on'); hand.style.display = 'none'; focusEl(null); }
  $('#judgeBtn').onclick = startTour; $('#heroJudge').onclick = startTour; $('#tourStop').onclick = stopTour;

  /* ================= hero: the driver module =================
   * One variable, the model hour, drives every concept-bearing visual of the hero: 3D frame + camera shot,
   * the hour counter, area/probe counters, sparkline and the chapter caption. It is fed either by the live
   * solver (idle: a fresh run computes frame by frame) or, once the visitor scrolls, by scroll progress
   * over the computed current run. */
  const hero = { r: null, acc: 0, hold: 0, vis: true, mode: 'live', p: 0, H: 0 };
  new IntersectionObserver(es => hero.vis = es[0].isIntersecting, { threshold: 0 }).observe($('#hero'));
  function heroStart() {
    try { hero.r = S.createRun(st.P); } catch (e) { hero.r = S.createRun(S.DEFAULTS); }
    hero.hold = 0; const e = S.effectiveCurrent(hero.r.P);
    if (heroScene) { heroScene.setFrames(hero.r.frames); heroScene.setTime(0); heroScene.setPaint(hero.r.P.extra); heroScene.setFlow(e.u, e.v); heroScene.setSources(hero.r.P.intensity); }
    if (heroMap) { heroMap.setFlow(e.u, e.v); heroMap.setPaint(hero.r.P.extra); }
    if (hero.mode === 'live') heroApply(0);
  }
  const probesAt = fr => PROBES.filter(n => fr[STN[n].j * nx + STN[n].i] >= 1);
  const areaOf = fr => { let a = 0; for (let k = 0; k < N; k++) if (fr[k] >= 1) a++; return a * S.CELL_KM2; };
  function chapter(P, frames, f) {
    const fh = 2, H = f * fh, fr = frames[f], e = S.effectiveCurrent(P), w = P.wind;
    const firsts = PROBES.map(n => { for (let k = 1; k <= f; k++) if (frames[k][STN[n].j * nx + STN[n].i] >= 1) return [n, k]; return null; }).filter(Boolean).sort((a, b) => a[1] - b[1]);
    if (f >= 33) { let best = 0; for (let k = 0; k < N; k++) if (fr[k] > best) best = fr[k]; return `T+${H}h. ${fmt(areaOf(fr))} km² of the lake sits above 1 RU, with ${firsts.length} of 8 probes inside; the peak is ${best.toFixed(1)} RU.`; }
    if (firsts.length) { const [n, k] = firsts[firsts.length - 1]; return `${STN[n].id} enters the plume at T+${k * fh}h. ${firsts.length} of 8 probes are inside now.`; }
    if (f >= 4) return `Wind ${w.speed_mps} m/s from ${w.direction_deg}° (${cardinal(w.direction_deg)}) and the current drift the load at u ${e.u.toFixed(3)}, v ${e.v.toFixed(3)} m/s.`;
    const on = PRE.filter(p => P.intensity[p.id] > 0).map(p => `${RIV[p.id]} ${fmt(P.intensity[p.id])}`).join(' and ');
    return `T+${H}h. The river mouths start releasing ${on} RU·km²/h into a clean lake.`;
  }
  let lastChap = '', lastSparkKey = '';
  function heroApply(H, src) {
    // src: { P, frames, upTo } — frames computed so far; H in model hours
    src = src || (hero.mode === 'live' ? { P: hero.r.P, frames: hero.r.frames, upTo: hero.r.frame } : { P: st.run.P, frames: st.run.frames, upTo: st.run.frames.length - 1 });
    hero.H = H; const f = Math.min(src.upTo, Math.round(H / 2)), fr = src.frames[f];
    if (heroScene) { heroScene.setFrames(src.frames); heroScene.setTime(Math.min(src.upTo, H / 2)); heroScene.setShot(H / 72); }
    if (heroMap) heroMap.setField(fr, 'hero' + hero.mode + f);
    $('#hkT').textContent = 'T+' + String(Math.round(H)).padStart(2, '0'); $('#hkArea').textContent = fmt(areaOf(fr)); $('#hkSt').textContent = probesAt(fr).length;
    const key = hero.mode + src.upTo + ':' + f;
    if (key !== lastSparkKey) {
      lastSparkKey = key; const ser = []; for (let k = 0; k <= src.upTo; k++) ser.push(areaOf(src.frames[k])); const mx = Math.max(1300, ...ser);
      $('#hkSpark').innerHTML = `<path d="${ser.map((v, k) => (k ? 'L' : 'M') + (k / 36 * 300).toFixed(1) + ' ' + (52 - v / mx * 46).toFixed(1)).join('')}" fill="none" stroke="#22d3ee" stroke-width="2" vector-effect="non-scaling-stroke"/><circle cx="${f / 36 * 300}" cy="${52 - ser[f] / mx * 46}" r="3.5" fill="#e0fbff"/>`;
    }
    const c = chapter(src.P, src.frames, f); if (c !== lastChap) { lastChap = c; const el = $('#chapter'); el.textContent = c; if (!RM()) gsap.fromTo(el, { opacity: 0, filter: 'blur(6px)', x: -6 }, { opacity: 1, filter: 'blur(0px)', x: 0, duration: .5, ease: 'power3.out', overwrite: true }); }
    const custom = changes(S.DEFAULTS, src.P).length > 0;
    $('#hkMode').textContent = hero.mode === 'live' ? (hero.r.done ? 'Live run, complete' : 'Live run, computing') : 'Scroll is the model clock';
    $('#heroStatus').textContent = (hero.mode === 'live' ? (hero.r.done ? 'RUN COMPLETE · RESTARTING' : 'SOLVER RUNNING') : 'SCRUBBING COMPUTED FRAMES') + ` · T+${String(Math.round(H)).padStart(2, '0')}h · ` + (custom ? 'CURRENT SCENARIO' : 'BASELINE');
    $('#hkCap').textContent = `${S.MODEL_VERSION} · seed ${S.SEED} · wind ${src.P.wind.speed_mps} m/s from ${cardinal(src.P.wind.direction_deg)}${custom ? ' · your scenario' : ''}`;
  }
  function heroTick(dt, time) {
    if (!hero.vis || !hero.r) return;
    if (hero.mode === 'scrub') { if (heroScene && !RM()) heroScene.setTime(Math.min(36, hero.H / 2 + .15 * Math.sin(time * 1.3))); return; } // idle breathing
    if (RM()) return;
    if (hero.r.done) { hero.hold += dt; if (hero.hold > 2.4) heroStart(); return; }
    hero.acc += dt; if (hero.acc < .2) return; hero.acc = 0;
    hero.r.step(); heroApply(hero.r.frame * hero.r.frameHours);
  }
  function heroScroll(p) {
    hero.p = p; $('#heroProg').style.width = (p * 100) + '%';
    if (p > .02) { if (hero.mode !== 'scrub') { hero.mode = 'scrub'; $('#heroHint').textContent = 'Model hour follows your scroll'; } heroApply(Math.min(72, (p - .02) / .9 * 72)); }
    else if (hero.mode !== 'live') { hero.mode = 'live'; $('#heroHint').textContent = 'Scroll to run the clock'; heroStart(); }
  }

  /* ================= main loop (one clock: GSAP's ticker) ================= */
  let lastKey = '', lastT = -1, lastRun = null;
  function loop(time, deltaMs) {
    const dt = Math.min(.05, deltaMs / 1000);
    if (st.playing) { st.t += dt * 3 * st.speed; if (st.t >= nFrames()) { st.t = nFrames(); stop(); } }
    if (st.run && st.jobT == null) {
      if (st.t !== lastT || st.run !== lastRun) {
        st.curField = fieldAt(st.run.frames, st.t); st.baseField = st.base ? fieldAt(st.base.frames, st.t) : null;
        if (plumeScene) plumeScene.setTime(st.t);
        const pct = st.t / nFrames() * 100; $('#scrubHead').style.left = pct + '%'; $('#tRead').textContent = 'T+' + hourOf(st.t).toFixed(1) + 'h'; $('#tFrames').textContent = `${Math.round(st.t) + 1}/${nFrames() + 1} frames`;
        const mh = $('#miniHead'); if (mh) { mh.setAttribute('x1', st.t / nFrames() * 220); mh.setAttribute('x2', st.t / nFrames() * 220); }
        const ch = $('#cmpHead'); if (ch) { const w = $('#cmpChart').viewBox.baseVal.width; const X = 40 + st.t / nFrames() * (w - 50); ch.setAttribute('x1', X); ch.setAttribute('x2', X); }
        hourKPIs(); lastT = st.t; lastRun = st.run; if (Math.abs(st.t - Math.round(st.t)) < 1e-6 || st.playing || scrubbing) drawScrubFill();
      }
      const key = st.run.id + ':' + (st.base ? st.base.id : 0) + ':' + st.t.toFixed(3) + ':' + st.view + ':' + st.cmpDiff;
      if (key !== lastKey) {
        lastKey = key; const diffOn = st.view === 'diff' && st.base && st.base !== st.run;
        mainMap.setField(st.curField, key + 'm', diffOn ? st.baseField : null);
        mapA.setField(st.baseField, key + 'a'); mapB.setField(st.curField, key + 'b', st.cmpDiff ? st.baseField : null); locMap.setField(st.curField, key + 'l');
      }
    }
    if (mapB._rv !== undefined) mapB.reveal = Math.min(1, (performance.now() - mapB._rv) / 1500);
    allMaps.forEach(m => m.draw(dt));
    heroTick(dt, time);
    if (hands) handTick();
  }

  /* ================= hand control (hand-gesture-kit on MediaPipe, bundled; camera only on click) ================= */
  let hands = null, handLast = null, handZoom = 1;
  function loadScript(src) { return new Promise((res, rej) => { if (window.HandKit) return res(); const e = document.createElement('script'); e.src = src; e.onload = res; e.onerror = () => rej(new Error('could not load ' + src)); document.head.appendChild(e); }); }
  async function startHands(synthetic) {
    if (!plumeScene) { toast('Hand control needs WebGL for the 3D stage'); return null; }
    $('#b3Hand').disabled = true; $('#handLbl').textContent = 'loading hand model…'; $('#handBox').classList.add('on');
    try {
      await loadScript('assets/hands/hands.js?v=1');
      hands = HandKit.createHands({ video: $('#handVid'), assetBase: 'assets/hands/', config: { pose: { experimental: false } } });
      const E = hands.engine, label = t => { $('#handLbl').textContent = t; };
      E.on('swipe-left', () => { stop(); st.t = Math.max(0, Math.round(st.t) - 6); label('swipe ◀ time −12 h'); });
      E.on('swipe-right', () => { stop(); st.t = Math.min(nFrames(), Math.round(st.t) + 6); label('swipe ▶ time +12 h'); });
      E.on('thumbs-up', e => { if (e.phase === 'start') { play(true); label('👍 play the 72 h film'); } });
      E.on('fist', e => { if (e.phase === 'start' && hands.frame.hands.length === 1) { plumeScene.overview(); label('✊ overview'); } });
      E.on('zoom-in', () => { plumeScene.zoom(.8); label('both fists, pull apart: zoom in'); });
      E.on('zoom-out', () => { plumeScene.zoom(1.25); label('both fists, push together: zoom out'); });
      window.__pp.hands = hands;
      if (synthetic) { $('#handLbl').textContent = 'synthetic hands (test)'; }
      else { await hands.startCamera(); label('palm: steer · ✊ overview · 👍 play · swipe: time · two fists: zoom'); }
      $('#b3Hand').textContent = '✋ Hand control: on'; $('#b3Hand').classList.add('on');
      return hands;
    } catch (e) {
      $('#handLbl').textContent = 'camera unavailable'; toast('Hand control: ' + (e && e.name === 'NotAllowedError' ? 'camera permission was denied' : (e.message || 'camera unavailable')) + '. Mouse, touch and keyboard still work.');
      stopHands(); return null;
    } finally { $('#b3Hand').disabled = false; }
  }
  function stopHands() { if (hands) { try { hands.stop(); } catch (e) { } } hands = null; handLast = null; $('#handBox').classList.remove('on'); $('#b3Hand').textContent = '✋ Hand control'; $('#b3Hand').classList.remove('on'); }
  function handTick() {
    const f = hands.frame, cv = $('#handCv'), x = cv.getContext('2d');
    if (cv.width !== cv.clientWidth) { cv.width = cv.clientWidth; cv.height = cv.clientHeight; }
    x.clearRect(0, 0, cv.width, cv.height);
    f.hands.forEach(h => HandKit.drawHand(x, h.landmarks, cv.width, cv.height, { color: h.pose === 'open' ? '#22d3ee' : '#fbbf24' }));
    const h = f.hands.length === 1 ? f.hands[0] : null;
    if (h && h.pose === 'open') { const c = h.features.center; if (handLast) plumeScene.steer((c.x - handLast.x) * -4, (c.y - handLast.y) * 2.5); handLast = { x: c.x, y: c.y }; }
    else handLast = null;
  }
  $('#b3Hand').onclick = () => hands ? stopHands() : startHands(false);

  /* ================= choreography (GSAP + ScrollTrigger + SplitText) ================= */
  const RM = () => REDUCED || document.body.classList.contains('rm');
  function choreograph() {
    if (!window.gsap || RM()) return;
    gsap.registerPlugin(ScrollTrigger, SplitText);
    // motion verb "diffuse": headings arrive line by line from a blur; consoles open like dye from a point
    $$('.sec-h h2').forEach(h => {
      const sp = new SplitText(h, { type: 'lines', linesClass: 'sl', mask: 'lines' });
      gsap.from(sp.lines, { yPercent: 105, filter: 'blur(8px)', opacity: 0, duration: 1, ease: 'power3.out', stagger: .06, scrollTrigger: { trigger: h, start: 'top 86%', once: true } });
      const p = h.parentElement.querySelector('p'); if (p) gsap.from(p, { opacity: 0, y: 14, filter: 'blur(4px)', duration: .9, ease: 'power3.out', delay: .12, scrollTrigger: { trigger: h, start: 'top 86%', once: true } });
    });
    $$('.console, .stage3d, #palette, .twin, .cards, #labBox, #briefDoc, .studio > .glass, .fops > div:last-child').forEach(el => {
      gsap.fromTo(el, { clipPath: 'circle(0% at 8% 6%)' }, { clipPath: 'circle(150% at 8% 6%)', duration: 1.3, ease: 'power3.out', clearProps: 'clipPath', scrollTrigger: { trigger: el, start: 'top 82%', once: true } });
    });
    $$('.cmpbot > *, .timeline-obs, .bside, .cmdwrap > .glass:last-child').forEach(el => gsap.from(el, { opacity: 0, y: 24, filter: 'blur(6px)', duration: .9, ease: 'power3.out', scrollTrigger: { trigger: el, start: 'top 88%', once: true } }));
  }
  function heroIntro() {
    const go = () => document.getElementById('hero').classList.add('go');
    if (!window.gsap || RM()) { go(); return; }
    const sp = new SplitText('#heroTitle .ln', { type: 'words', wordsClass: 'hw' });
    gsap.set('#heroTitle .ln', { overflow: 'hidden', paddingBottom: '.08em' });
    const tl = gsap.timeline({ defaults: { ease: 'power3.out' } });
    tl.from(sp.words, { yPercent: 110, opacity: 0, filter: 'blur(10px)', duration: 1.1, stagger: .07 })
      .add(go, .25)
      .fromTo('.livecard', { clipPath: 'circle(0% at 100% 0%)' }, { clipPath: 'circle(150% at 100% 0%)', duration: 1.2, clearProps: 'clipPath' }, .35)
      .from('.hprog', { opacity: 0, x: -10, duration: .6 }, .9);
  }
  function drawScrubFill() { if (!st.run) return; const w = scrub.clientWidth, h = scrub.clientHeight, x = scrubC.getContext('2d'), dpr = Math.min(devicePixelRatio || 1, 2); x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, h / 2 - 3, w, 6); x.fillStyle = 'rgba(255,255,255,.06)'; x.fillRect(0, h / 2 - 3, w, 6); const g = x.createLinearGradient(0, 0, w, 0); g.addColorStop(0, 'rgba(34,211,238,.25)'); g.addColorStop(1, 'rgba(34,211,238,.9)'); x.fillStyle = g; x.fillRect(0, h / 2 - 3, st.t / nFrames() * w, 6); }

  /* ================= micro-interactions, cursor ring, nav ================= */
  function fx(el) {
    if (!el || el._fx) return; el._fx = 1;
    el.addEventListener('pointerdown', e => { const r = el.getBoundingClientRect(), s = document.createElement('span'), d = Math.max(r.width, r.height); s.className = 'rip'; s.style.cssText = `width:${d}px;height:${d}px;left:${e.clientX - r.left - d / 2}px;top:${e.clientY - r.top - d / 2}px`; el.appendChild(s); setTimeout(() => s.remove(), 650); if (window.gsap && !RM()) gsap.fromTo(el, { scale: .97 }, { scale: 1, duration: .45, ease: 'power3.out' }); });
    if (el.classList.contains('mag') && matchMedia('(pointer:fine)').matches && window.gsap) {
      const qx = gsap.quickTo(el, 'x', { duration: .4, ease: 'power3.out' }), qy = gsap.quickTo(el, 'y', { duration: .4, ease: 'power3.out' });
      el.addEventListener('pointermove', e => { if (RM()) return; const r = el.getBoundingClientRect(); qx((e.clientX - r.left - r.width / 2) * .2); qy((e.clientY - r.top - r.height / 2) * .3); });
      el.addEventListener('pointerleave', () => { qx(0); qy(0); });
    }
  }
  $$('.btn').forEach(fx);
  $('#rmBtn').onclick = () => { const on = !document.body.classList.contains('rm'); document.body.classList.toggle('rm', on); $('#rmBtn').classList.toggle('on', on); try { sessionStorage.setItem('pp-rm', on ? '1' : ''); } catch (e) { } };
  try { if (sessionStorage.getItem('pp-rm') || REDUCED) { document.body.classList.add('rm'); $('#rmBtn').classList.add('on'); } } catch (e) { }
  if (matchMedia('(pointer:fine)').matches && !REDUCED && window.gsap) {
    // the native cursor stays visible; the ring follows it on GSAP's clock
    document.body.classList.add('cur'); const c = $('#cur'), d = $('#curDot');
    const qx = gsap.quickTo(c, 'x', { duration: .35, ease: 'power3.out' }), qy = gsap.quickTo(c, 'y', { duration: .35, ease: 'power3.out' });
    addEventListener('pointermove', e => { gsap.set(d, { x: e.clientX, y: e.clientY }); qx(e.clientX); qy(e.clientY); const t = e.target, hot = t.closest && t.closest('a,button,input,select,.scrub,.hs-station,.hs-source,[data-hot="1"]'); const paint = t.tagName === 'CANVAS' && t.parentElement && t.parentElement.id === 'mainMap' && st.mode === 'paint'; c.classList.toggle('paint', paint); c.classList.toggle('hot', !!hot && !paint); });
  }
  const navA = $$('header nav a'), nio = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) navA.forEach(a => { const on = a.getAttribute('href') === '#' + e.target.id; a.classList.toggle('act', on); on ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current'); }); }), { rootMargin: '-45% 0px -50% 0px' }); $$('main section').forEach(s => nio.observe(s));
  addEventListener('resize', () => { drawScrub(); if (st.run) { cmpChart(); drawObs(); } });
  setInterval(() => { $('#clock').textContent = new Date().toISOString().slice(11, 19) + ' UTC'; }, 1000);

  /* ================= boot ================= */
  async function boot() {
    const ln = $$('#boot .ln'), bar = $('#bootBar'); let skip = RM(); const sk = () => skip = true; addEventListener('pointerdown', sk, { once: true }); addEventListener('keydown', sk, { once: true });
    const w = ms => skip ? Promise.resolve() : sleep(ms);
    ln[0].classList.add('on'); await w(200);
    const t0 = performance.now(); st.defaultRun = analyze(S.simulate(S.DEFAULTS), 'Baseline · western basin spring load'); const ms = performance.now() - t0;
    ln[0].classList.add('ok'); bar.style.width = '34%'; await w(180);
    $('#bootGrid').textContent = `${nx}×${ny} · ${S.WATER.toLocaleString()} water cells`; ln[1].classList.add('on'); await w(240); ln[1].classList.add('ok'); bar.style.width = '67%';
    st.base = st.defaultRun; setRun(st.defaultRun); st.t = nFrames(); syncControls(); jobDone(`baseline · full 72 h run in ${ms.toFixed(0)} ms`);
    ln[2].classList.add('on'); heroStart(); await w(240); ln[2].classList.add('ok'); bar.style.width = '100%'; await w(200);
    $('#boot').classList.add('gone');
    fillMetrics(); selectStation(STN.findIndex(s => s.id === 'WE12'), true); drawObs();
    if (RM()) { hero.mode = 'scrub'; heroApply(72); $('#heroHint').textContent = 'Reduced motion: final frame of the run'; }
    else if (window.ScrollTrigger) ScrollTrigger.create({ trigger: '#hero', start: 'top top', end: 'bottom bottom', onUpdate: s => heroScroll(s.progress) });
    heroIntro(); choreograph();
    window.__pp = Object.assign(window.__pp || {}, { st, S, parse, analyze, hitsAt, STN, mainMap, heroScene, plumeScene, hero, heroScroll, startHands, stopHands });
    if (QS.has('tour')) setTimeout(startTour, 900);
  }
  if (window.gsap) gsap.ticker.add(loop); else { let l = performance.now(); (function f(n) { loop(n / 1000, n - l); l = n; requestAnimationFrame(f); })(l); }
  boot();
})();
