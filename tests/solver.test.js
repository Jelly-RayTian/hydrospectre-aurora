// node tests/solver.test.js — the browser solver against the original Python hs-adr-1.2.0 reference runs.
const fs = require('fs'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '../assets/hs-data.js'), 'utf8');
const data = JSON.parse(src.slice(src.indexOf('=') + 1).trim().replace(/;$/, ''));
const S = require('../assets/solver.js').create(data);
const ref = JSON.parse(fs.readFileSync(path.join(__dirname, 'reference.json'), 'utf8')).runs;
let fail = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };

const P = n => { const p = S.clone(S.DEFAULTS);
  if (n === 'cut30') { p.intensity.maumee = 84; p.intensity.detroit = 42; }
  if (n === 'ne_wind_maumee70') { p.wind.direction_deg = 45; p.intensity.maumee = 84; }
  if (n === 'sandusky_paint') { p.wind = { speed_mps: 8, direction_deg: 270 }; p.intensity.sandusky = 40; p.extra = [{ lon: -82.2, lat: 41.9, intensity: 40, radius_m: 3000 }]; p.diffusion_m2s = 80; }
  return p; };
const runs = {};
for (const r of ref) {
  const t0 = Date.now(), run = S.simulate(P(r.name)), ms = Date.now() - t0, m = S.metrics(run), h = S.framesHash(run); runs[r.name] = m;
  ok(Math.abs(m.peakArea - r.peak_area_km2) < 1e-6, `${r.name}: peak area ${m.peakArea.toFixed(3)} km² (Python ${r.peak_area_km2.toFixed(3)}) · ${ms} ms`);
  ok(Math.abs(m.finalMass - r.final_mass) / r.final_mass < 1e-12, `${r.name}: final mass ${m.finalMass.toFixed(6)} (Python ${r.final_mass.toFixed(6)})`);
  ok(h === r.sha256_f32, `${r.name}: float32 frames SHA-256 ${h.slice(0, 16)}… ${h === r.sha256_f32 ? 'identical to' : 'differs from'} Python`);
}
ok((runs.cut30.finalMass / runs.baseline.finalMass).toFixed(3) === '0.700', `30% cut total-mass ratio ${(runs.cut30.finalMass / runs.baseline.finalMass).toFixed(6)}`);
global.btoa = s => Buffer.from(s, 'binary').toString('base64');
for (const t of [S.tests.mass(), S.tests.symmetry(), S.tests.repro(S.DEFAULTS), S.tests.linearity()]) ok(t.pass, `${t.id}: ${t.detail}`);
process.exit(fail ? 1 : 0);
