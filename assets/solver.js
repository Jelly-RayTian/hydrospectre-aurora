/* hs-adr-1.2.0 — browser port of the HydroSpectre solver (services/api/app/model/solver.py).
 *
 *   dC/dt = -u dC/dx - v dC/dy + D (d2C/dx2 + d2C/dy2) + S - k C
 *
 * First-order upwind advection and explicit diffusion, both in flux form on cell faces; faces touching
 * land carry zero flux (closed, no-flux coastline). Exact exponential decay per step, Gaussian sources
 * normalised over water cells, dt from the CFL limit (0.9). C is a relative concentration (RU).
 * Arithmetic follows the NumPy original operation-for-operation (float64), including NumPy's pairwise
 * summation where the original sums, so frames reproduce the Python reference bit-for-bit.
 * Works in the browser (window.HSolver, needs window.HS_DATA) and in Node (module.exports.create(data)).
 */
(function (root) {
  'use strict';
  const MODEL_VERSION = 'hs-adr-1.2.0';
  const SEED = 42;
  const WETLAND_MAX_EXTRA_DECAY = 1.0 / 86400.0;

  // NumPy's pairwise summation (numpy/core/src/umath/loops_utils.h.src, PW_BLOCKSIZE = 128)
  function pairwise(a, off, n) {
    if (n < 8) { let res = -0.0; for (let i = 0; i < n; i++) res += a[off + i]; return res; }
    if (n <= 128) {
      const r = [a[off], a[off + 1], a[off + 2], a[off + 3], a[off + 4], a[off + 5], a[off + 6], a[off + 7]];
      let i = 8; const lim = n - (n % 8);
      for (; i < lim; i += 8) for (let q = 0; q < 8; q++) r[q] += a[off + i + q];
      let res = ((r[0] + r[1]) + (r[2] + r[3])) + ((r[4] + r[5]) + (r[6] + r[7]));
      for (; i < n; i++) res += a[off + i];
      return res;
    }
    let n2 = Math.floor(n / 2); n2 -= n2 % 8;
    return pairwise(a, off, n2) + pairwise(a, off + n2, n - n2);
  }
  const npSum = a => pairwise(a, 0, a.length);

  function create(D) {
    const G = D.grid, nx = G.nx, ny = G.ny, N = nx * ny, dx = G.dx, dy = G.dy, B = G.bounds;
    const bin = typeof atob === 'function' ? atob(G.mask_b64) : Buffer.from(G.mask_b64, 'base64').toString('binary');
    const MASK = new Uint8Array(N); for (let k = 0; k < N; k++) MASK[k] = bin.charCodeAt(k);
    const WATER = MASK.reduce((a, b) => a + b, 0);
    const CELL_KM2 = dx * dy / 1e6;
    const PRESETS = D.presets.sources;

    const lonlatToCell = (lon, lat) => {
      if (!(B.lon_min <= lon && lon <= B.lon_max && B.lat_min <= lat && lat <= B.lat_max)) return null;
      const i = Math.trunc((lon - B.lon_min) / (B.lon_max - B.lon_min) * nx), j = Math.trunc((lat - B.lat_min) / (B.lat_max - B.lat_min) * ny);
      return { i: Math.min(i, nx - 1), j: Math.min(j, ny - 1) };
    };
    const isWater = (lon, lat) => { const c = lonlatToCell(lon, lat); return !!c && MASK[c.j * nx + c.i] === 1; };
    const round9 = x => Math.round(x * 1e9) / 1e9;

    const DEFAULTS = Object.freeze({
      wind: { speed_mps: 5.0, direction_deg: 225.0 }, wind_drift_factor: 0.02, current: { u_mps: 0.02, v_mps: 0.0 },
      intensity: { maumee: 120.0, detroit: 60.0, sandusky: 0.0 }, extra: [], wetlands: [],
      diffusion_m2s: 50.0, decay_per_s: 2e-6, duration_hours: 72, frame_interval_hours: 2, threshold_ru: 1.0
    });
    const clone = P => JSON.parse(JSON.stringify(P));

    /** Background current + wind drift (drift = factor × wind speed, downwind) — effective_current() of the original. */
    function effectiveCurrent(P) {
      const to = ((P.wind.direction_deg + 180.0) % 360.0) * Math.PI / 180;
      const k = P.wind_drift_factor;
      return { u: round9(P.current.u_mps + k * P.wind.speed_mps * Math.sin(to)), v: round9(P.current.v_mps + k * P.wind.speed_mps * Math.cos(to)) };
    }
    function sourceList(P) {
      const out = [];
      PRESETS.forEach((s, n) => { const q = P.intensity[s.id]; if (n === 0 || q > 0) out.push({ id: s.id, lon: s.lon, lat: s.lat, q, r: s.radius_m }); });
      (P.extra || []).forEach((e, n) => out.push({ id: 'paint' + n, lon: e.lon, lat: e.lat, q: e.intensity, r: e.radius_m || 3000 }));
      return out;
    }
    function sourceWeights(ci, cj, radius) {
      const sigma = Math.max(radius, 0.5 * Math.min(dx, dy)), lim = (3.0 * sigma) ** 2, w = new Float64Array(N);
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const k = j * nx + i, r2 = ((i - ci) * dx) ** 2 + ((j - cj) * dy) ** 2;
        w[k] = r2 > lim ? 0 : Math.exp(-r2 / (2.0 * sigma * sigma)) * MASK[k];
      }
      const kc = cj * nx + ci; w[kc] = Math.max(w[kc], 1e-12);
      const s = npSum(w); for (let k = 0; k < N; k++) w[k] = w[k] / s;
      return w;
    }
    function wetlandMask(zone) {
      const z = D.presets.wetlands && D.presets.wetlands.find(x => x.id === zone); const m = new Float64Array(N); if (!z) return m;
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const lon = G.lon_c[i], lat = G.lat_c[j], b = z.bbox;
        if (MASK[j * nx + i] && lon >= b.lon_min && lon <= b.lon_max && lat >= b.lat_min && lat <= b.lat_max) m[j * nx + i] = 1;
      }
      return m;
    }
    const stableDt = (u, v, Dm, cfl) => { const rate = Math.abs(u) / dx + Math.abs(v) / dy + 2.0 * Dm * (1.0 / dx ** 2 + 1.0 / dy ** 2); return rate === 0 ? Infinity : cfl / rate; };

    /** Incremental solve: call step() once per output frame (2 model hours by default). */
    function createRun(P0) {
      const P = Object.assign(clone(DEFAULTS), clone(P0 || {}));
      P.intensity = Object.assign({}, DEFAULTS.intensity, P.intensity || {});
      const { u, v } = effectiveCurrent(P), Dm = +P.diffusion_m2s, cfl = 0.9;
      const fi = P.frame_interval_hours * 3600.0, nFrames = Math.round(P.duration_hours * 3600.0 / fi);
      const dtMax = stableDt(u, v, Dm, cfl), substeps = isFinite(dtMax) ? Math.max(1, Math.ceil(fi / dtMax)) : 1, dt = fi / substeps;
      const courant = Math.abs(u) * dt / dx + Math.abs(v) * dt / dy + 2 * Dm * dt * (1 / dx ** 2 + 1 / dy ** 2);
      const S = new Float64Array(N), srcs = sourceList(P), bad = [];
      for (const s of srcs) {
        const c = lonlatToCell(s.lon, s.lat); if (!c || !MASK[c.j * nx + c.i]) { bad.push(s.id); continue; }
        if (s.q < 0) throw new Error('source intensity must be >= 0');
        const w = sourceWeights(c.i, c.j, s.r);
        for (let k = 0; k < N; k++) S[k] += (s.q / 3600.0) * w[k] / CELL_KM2;
      }
      if (bad.length) throw new Error('source cell is not water: ' + bad.join(', '));
      const kField = new Float64Array(N).fill(+P.decay_per_s);
      (P.wetlands || []).forEach(z => { const m = wetlandMask(z.zone_id); for (let k = 0; k < N; k++) kField[k] = kField[k] + m[k] * z.removal_fraction * WETLAND_MAX_EXTRA_DECAY; });
      const decay = new Float64Array(N); for (let k = 0; k < N; k++) decay[k] = Math.exp(-kField[k] * dt);
      const openX = new Uint8Array(N), openY = new Uint8Array(N); // face (j,i)-(j,i+1) and (j,i)-(j+1,i)
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i; if (i < nx - 1) openX[k] = MASK[k] & MASK[k + 1]; if (j < ny - 1) openY[k] = MASK[k] & MASK[k + nx]; }
      let C = new Float64Array(N); const Fx = new Float64Array(N), Fy = new Float64Array(N), div = new Float64Array(N);
      const frames = [new Float32Array(N)], f64 = [new Float64Array(N)];
      let f = 0, clipped = 0;
      function step() {
        if (f >= nFrames) return frames[f];
        for (let s = 0; s < substeps; s++) {
          for (let j = 0; j < ny; j++) for (let i = 0; i < nx - 1; i++) {
            const k = j * nx + i; let F = 0;
            if (u !== 0) F = u * (u > 0 ? C[k] : C[k + 1]) * openX[k];
            if (Dm !== 0) F = F - Dm * (C[k + 1] - C[k]) / dx * openX[k];
            Fx[k] = F;
          }
          for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx; i++) {
            const k = j * nx + i; let F = 0;
            if (v !== 0) F = v * (v > 0 ? C[k] : C[k + nx]) * openY[k];
            if (Dm !== 0) F = F - Dm * (C[k + nx] - C[k]) / dy * openY[k];
            Fy[k] = F;
          }
          div.fill(0);
          for (let j = 0; j < ny; j++) for (let i = 0; i < nx - 1; i++) div[j * nx + i] += Fx[j * nx + i] / dx;
          for (let j = 0; j < ny; j++) for (let i = 1; i < nx; i++) div[j * nx + i] -= Fx[j * nx + i - 1] / dx;
          for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx; i++) div[j * nx + i] += Fy[j * nx + i] / dy;
          for (let j = 1; j < ny; j++) for (let i = 0; i < nx; i++) div[j * nx + i] -= Fy[(j - 1) * nx + i] / dy;
          for (let k = 0; k < N; k++) C[k] = (C[k] - dt * div[k]) + dt * S[k];
          for (let k = 0; k < N; k++) C[k] = C[k] * decay[k];
        }
        let cmax = 0, cmin = 0;
        for (let k = 0; k < N; k++) { if (!MASK[k]) C[k] = 0; if (!isFinite(C[k])) throw new Error('non-finite concentration'); if (C[k] > cmax) cmax = C[k]; if (C[k] < cmin) cmin = C[k]; }
        if (cmin < 0) { if (cmin < -1e-9 * Math.max(cmax, 1)) throw new Error('negative concentration'); for (let k = 0; k < N; k++) if (C[k] < 0) { C[k] = 0; clipped++; } }
        f++;
        f64.push(Float64Array.from(C)); frames.push(Float32Array.from(C));
        return frames[f];
      }
      return {
        P, u, v, dt, substeps, courant, nFrames, frameHours: P.frame_interval_hours, frames, f64,
        get frame() { return f; }, get done() { return f >= nFrames; }, get clipped() { return clipped; }, step
      };
    }
    function simulate(P) { const r = createRun(P); while (!r.done) r.step(); return r; }

    /** compute_metrics() of the original, on the float64 frames. */
    function metrics(run) {
      const area = CELL_KM2, out = { area: [], mass: [], max: [], centroid: [] };
      for (const fr of run.f64) {
        let a = 0, mx = 0, sj = 0, si = 0;
        for (let k = 0; k < N; k++) { const c = fr[k]; if (c >= 1.0) a++; if (c > mx) mx = c; sj += c * ((k / nx) | 0); si += c * (k % nx); }
        const tot = npSum(fr);
        out.area.push(a * area); out.mass.push(tot * area); out.max.push(mx); out.centroid.push(tot > 0 ? [sj / tot, si / tot] : null);
      }
      let pa = 0, ph = 0; out.area.forEach((v, h) => { if (v > pa) { pa = v; ph = h; } });
      out.peakArea = pa; out.peakAreaFrame = ph; out.peakRu = Math.max(...out.max); out.finalMass = out.mass[out.mass.length - 1];
      return out;
    }

    /* SHA-256 of the float32 frames (little-endian), same bytes the original stores in frames.f32 */
    function sha256(bytes) {
      const K = new Uint32Array([0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
      const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
      const len = bytes.length, total = ((len + 9 + 63) >> 6) << 6, m = new Uint8Array(total); m.set(bytes); m[len] = 0x80;
      const bits = len * 8; for (let q = 0; q < 8; q++) m[total - 1 - q] = Math.floor(bits / 2 ** (8 * q)) & 255;
      const W = new Uint32Array(64);
      for (let o = 0; o < total; o += 64) {
        for (let t = 0; t < 16; t++) W[t] = (m[o + 4 * t] << 24) | (m[o + 4 * t + 1] << 16) | (m[o + 4 * t + 2] << 8) | m[o + 4 * t + 3];
        for (let t = 16; t < 64; t++) { const a = W[t - 15], b = W[t - 2]; const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3), s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10); W[t] = (W[t - 16] + s0 + W[t - 7] + s1) | 0; }
        let [a, b, c, d, e, f, g, h] = H;
        for (let t = 0; t < 64; t++) {
          const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7)), ch = (e & f) ^ (~e & g), t1 = (h + S1 + ch + K[t] + W[t]) | 0;
          const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10)), mj = (a & b) ^ (a & c) ^ (b & c), t2 = (S0 + mj) | 0;
          h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
        }
        H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
      }
      return Array.from(H, x => ('00000000' + x.toString(16)).slice(-8)).join('');
    }
    function framesHash(run) {
      const n = run.frames.length * N, buf = new Float32Array(n);
      run.frames.forEach((fr, t) => buf.set(fr, t * N));
      const u8 = new Uint8Array(buf.buffer);
      if (new Uint8Array(new Uint16Array([1]).buffer)[0] !== 1) for (let q = 0; q < u8.length; q += 4) { const a = u8[q], b = u8[q + 1]; u8[q] = u8[q + 3]; u8[q + 1] = u8[q + 2]; u8[q + 2] = b; u8[q + 3] = a; }
      return sha256(u8);
    }

    /* ---------- physics tests: the original's test_solver.py, run live ---------- */
    const box = (n, fn) => { const m = new Uint8Array(n * n).fill(1); if (fn) fn(m); return m; };
    function btoa_(u8) { let s = ''; for (let k = 0; k < u8.length; k++) s += String.fromCharCode(u8[k]); return typeof btoa === 'function' ? btoa(s) : Buffer.from(s, 'binary').toString('base64'); }
    // raw solve with explicit u, v, initial condition (used by the tests)
    function _raw({ u = 0, v = 0, Dm = 0, k = 0, hours = 24, fh = 2, init = null }) {
      const fi = fh * 3600, nF = Math.round(hours / fh), dtMax = stableDt(u, v, Dm, 0.9), sub = isFinite(dtMax) ? Math.max(1, Math.ceil(fi / dtMax)) : 1, dt = fi / sub;
      let C = new Float64Array(N); if (init) for (let q = 0; q < N; q++) C[q] = MASK[q] ? init[q] : 0;
      const dec = Math.exp(-k * dt), Fx = new Float64Array(N), Fy = new Float64Array(N), div = new Float64Array(N), out = [Float64Array.from(C)];
      for (let t = 0; t < nF; t++) {
        for (let s = 0; s < sub; s++) {
          for (let j = 0; j < ny; j++) for (let i = 0; i < nx - 1; i++) { const q = j * nx + i, o = MASK[q] & MASK[q + 1]; let F = 0; if (u !== 0) F = u * (u > 0 ? C[q] : C[q + 1]) * o; if (Dm !== 0) F = F - Dm * (C[q + 1] - C[q]) / dx * o; Fx[q] = F; }
          for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx; i++) { const q = j * nx + i, o = MASK[q] & MASK[q + nx]; let F = 0; if (v !== 0) F = v * (v > 0 ? C[q] : C[q + nx]) * o; if (Dm !== 0) F = F - Dm * (C[q + nx] - C[q]) / dy * o; Fy[q] = F; }
          div.fill(0);
          for (let j = 0; j < ny; j++) for (let i = 0; i < nx - 1; i++) div[j * nx + i] += Fx[j * nx + i] / dx;
          for (let j = 0; j < ny; j++) for (let i = 1; i < nx; i++) div[j * nx + i] -= Fx[j * nx + i - 1] / dx;
          for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx; i++) div[j * nx + i] += Fy[j * nx + i] / dy;
          for (let j = 1; j < ny; j++) for (let i = 0; i < nx; i++) div[j * nx + i] -= Fy[(j - 1) * nx + i] / dy;
          for (let q = 0; q < N; q++) C[q] = (C[q] - dt * div[q]) * dec;
        }
        for (let q = 0; q < N; q++) if (!MASK[q]) C[q] = 0;
        out.push(Float64Array.from(C));
      }
      return { frames: out, dt, sub };
    }
    const tests = {
      mass() {
        // mass conserved without decay, on the real lake mask (test_mass_conserved_without_decay_on_real_lake_mask)
        const init = new Float64Array(N); const c = lonlatToCell(-83.0, 41.8); init[c.j * nx + c.i] = 1000; init[(c.j + 2) * nx + c.i + 15] = 500;
        const r = _raw({ u: 0.08, v: 0.03, Dm: 60, hours: 72, init });
        const m0 = npSum(r.frames[0]); let worst = 0; r.frames.forEach(fr => worst = Math.max(worst, Math.abs(npSum(fr) - m0) / m0));
        return { id: 'mass', pass: worst < 1e-9, worst, m0, mEnd: npSum(r.frames[r.frames.length - 1]), detail: `real 192×88 mask, u=0.08 v=0.03 m/s, D=60 m²/s, 72 h, no source/decay · max relative mass drift ${worst.toExponential(2)} (limit 1e-9)` };
      },
      symmetry() {
        // still-water point diffusion is symmetric (test_still_water_point_diffusion_is_symmetric) — 41×41 open box
        const n = 41, sub = create({ grid: { nx: n, ny: n, dx: 2000, dy: 2000, bounds: { lon_min: 0, lon_max: n, lat_min: 0, lat_max: n }, mask_b64: btoa_(box(n)), lon_c: [], lat_c: [] }, presets: { sources: [] } });
        const init = new Float64Array(n * n); init[20 * n + 20] = 100;
        const r = sub._raw({ Dm: 100, hours: 24, init }), f = r.frames[r.frames.length - 1]; let mx = 0, dev = 0;
        for (let q = 0; q < f.length; q++) mx = Math.max(mx, f[q]);
        for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = f[j * n + i]; dev = Math.max(dev, Math.abs(a - f[(n - 1 - j) * n + i]), Math.abs(a - f[j * n + (n - 1 - i)]), Math.abs(a - f[i * n + j])); }
        return { id: 'sym', pass: f[20 * n + 20] < 100 && dev <= 1e-6 * mx, dev, rel: dev / mx, detail: `41×41 still water, point release, D=100 m²/s, 24 h · centre ${f[20 * n + 20].toFixed(3)} (spread) · max deviation under N–S, E–W and diagonal mirrors ${(dev / mx).toExponential(2)} of peak (limit 1e-6)` };
      },
      repro(P) {
        const a = simulate(P), b = simulate(P), ha = framesHash(a), hb = framesHash(b);
        return { id: 'repro', pass: ha === hb, ha, hb, detail: `two independent full runs · SHA-256 of float32 frames` };
      },
      linearity() {
        const a = simulate(DEFAULTS), P = clone(DEFAULTS); P.intensity.maumee = 120 * 0.7; P.intensity.detroit = 60 * 0.7;
        const b = simulate(P), ma = metrics(a), mb = metrics(b); let worst = 0;
        for (let t = 0; t < a.frames.length; t++) for (let q = 0; q < N; q++) { const x = a.frames[t][q], y = b.frames[t][q]; worst = Math.max(worst, Math.abs(y - 0.7 * x) - 1e-5 * Math.abs(0.7 * x)); }
        const ratio = mb.finalMass / ma.finalMass;
        return { id: 'lin', pass: worst <= 1e-7 && ratio.toFixed(3) === '0.700', ratio, area: ma.peakArea, detail: `baseline peak affected area ${ma.peakArea.toFixed(1)} km² · 30% source cut: every frame = 0.7 × baseline, total-mass ratio ${ratio.toFixed(6)}` };
      }
    };

    return { MODEL_VERSION, SEED, nx, ny, N, dx, dy, B, MASK, WATER, CELL_KM2, PRESETS, DEFAULTS, clone, lonlatToCell, isWater,
      effectiveCurrent, createRun, simulate, metrics, framesHash, npSum, tests, _raw, WETLAND_MAX_EXTRA_DECAY };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.HSolverFactory = api; if (root.HS_DATA) root.HSolver = create(root.HS_DATA); }
})(typeof self !== 'undefined' ? self : this);
