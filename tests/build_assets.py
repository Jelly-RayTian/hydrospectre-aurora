"""Bundle HydroSpectre assets + reference runs for the PlumePilot browser build.
Run with the original project's venv python (numpy). Reads only; writes into the aurora repo."""
import base64, hashlib, json, math, shutil, sys, importlib.util
from pathlib import Path
import numpy as np

HS = Path(sys.argv[1]); OUT = Path(sys.argv[2]); SCR = Path(sys.argv[3])
WEB = HS / 'apps/web'
spec = importlib.util.spec_from_file_location('hsolver', HS / 'services/api/app/model/solver.py')
sol = importlib.util.module_from_spec(spec); sys.modules['hsolver'] = sol; spec.loader.exec_module(sol)

reg = json.loads((HS / 'fixtures/region_lake_erie.json').read_text())
z = np.load(HS / 'fixtures/lake_erie_grid.npz')
mask = z['mask'].astype(np.uint8); lon_c = z['lon_centers']; lat_c = z['lat_centers']
ny, nx = mask.shape; b = reg['bounds']; dx = reg['grid']['dx_m']; dy = reg['grid']['dy_m']

def cell(lon, lat):
    i = int((lon - b['lon_min']) / (b['lon_max'] - b['lon_min']) * nx)
    j = int((lat - b['lat_min']) / (b['lat_max'] - b['lat_min']) * ny)
    return j, i

def eff(speed, deg, u0=0.02, v0=0.0, k=0.02):
    to = math.radians((deg + 180.0) % 360.0)
    return round(u0 + k * speed * math.sin(to), 9), round(v0 + k * speed * math.cos(to), 9)

SRC = {'maumee': (-83.40, 41.715, 4000.0), 'detroit': (-83.13, 42.02, 4000.0), 'sandusky': (-82.73, 41.50, 3000.0)}
def run(name, wind=(5.0, 225.0), cur=(0.02, 0.0), q=None, D=50.0, k=2e-6, extra=()):
    q = q or {'maumee': 120.0, 'detroit': 60.0}
    u, v = eff(wind[0], wind[1], cur[0], cur[1])
    srcs = []
    for sid, inten in q.items():
        if inten <= 0 and sid != 'maumee': continue
        lon, lat, r = SRC[sid]; j, i = cell(lon, lat)
        srcs.append(sol.GridSource(i=i, j=j, intensity_per_h=inten, radius_m=r, id=sid))
    for (lon, lat, inten, r) in extra:
        j, i = cell(lon, lat); srcs.append(sol.GridSource(i=i, j=j, intensity_per_h=inten, radius_m=r, id='paint'))
    out = sol.solve(sol.SolverInput(mask=mask, dx=dx, dy=dy, u=u, v=v, diffusion=D, decay=k, duration_s=72 * 3600.0,
                                    frame_interval_s=7200.0, sources=srcs))
    m = out.metrics
    return {'name': name, 'u': u, 'v': v, 'substeps': out.diagnostics['substeps_per_frame'], 'dt': out.diagnostics['dt_s'],
            'peak_area_km2': max(m['affected_area_km2']), 'final_mass': m['mass_proxy'][-1], 'peak_ru': max(m['max']),
            'area_series': m['affected_area_km2'], 'mass_series': m['mass_proxy'],
            'sha256_f32': hashlib.sha256(np.ascontiguousarray(out.frames.astype('<f4')).tobytes()).hexdigest()}

refs = [run('baseline'), run('cut30', q={'maumee': 84.0, 'detroit': 42.0}),
        run('ne_wind_maumee70', wind=(5.0, 45.0), q={'maumee': 84.0, 'detroit': 60.0}),
        run('sandusky_paint', wind=(8.0, 270.0), q={'maumee': 120.0, 'detroit': 60.0, 'sandusky': 40.0},
            extra=[(-82.2, 41.9, 40.0, 3000.0)], D=80.0)]
refs[1]['mass_ratio_vs_baseline'] = refs[1]['final_mass'] / refs[0]['final_mass']
(OUT / 'tests').mkdir(exist_ok=True)
(OUT / 'tests/reference.json').write_text(json.dumps({'generated_by': 'original hs-adr-1.2.0 (Python/NumPy)', 'runs': refs}, indent=1))
for r in refs: print(r['name'], round(r['peak_area_km2'], 3), round(r['final_mass'], 4), round(r['peak_ru'], 4), r['substeps'], r['sha256_f32'][:12])
print('ratio', refs[1]['mass_ratio_vs_baseline'])

# ---------------- geo layers, clipped to a box around the lake
BOX = (-84.6, 40.7, -78.0, 43.6)
def bbox_of(coords):
    xs, ys = [], []
    def walk(c):
        if isinstance(c[0], (int, float)): xs.append(c[0]); ys.append(c[1])
        else: [walk(q) for q in c]
    walk(coords); return min(xs), min(ys), max(xs), max(ys)
def rnd(c):
    return [round(c[0], 4), round(c[1], 4)] if isinstance(c[0], (int, float)) else [rnd(q) for q in c]
def clip(fc, keep_props=()):
    out = []
    for f in fc['features']:
        g = f['geometry']
        if not g: continue
        x0, y0, x1, y1 = bbox_of(g['coordinates'])
        if x1 < BOX[0] or x0 > BOX[2] or y1 < BOX[1] or y0 > BOX[3]: continue
        out.append({'t': g['type'], 'c': rnd(g['coordinates']), 'p': {k: f['properties'].get(k) for k in keep_props}})
    return out
geo = {k: clip(json.loads((WEB / f'public/geo/{k}.json').read_text()), props) for k, props in
       [('land', ()), ('lakes', ('name',)), ('rivers', ('name',)), ('states', ('name',)), ('countries', ('name',))]}
places = json.loads((WEB / 'public/geo/places.json').read_text())['features']
geo['places'] = [{'n': p['properties']['name'], 'r': p['properties'].get('rank'), 'pop': p['properties'].get('pop_max'), 'c': rnd(p['geometry']['coordinates'])}
                 for p in places if BOX[0] < p['geometry']['coordinates'][0] < BOX[2] and BOX[1] < p['geometry']['coordinates'][1] < BOX[3]]
geo['lake'] = rnd(json.loads((SCR / 'orig/region.json').read_text())['water_geometry']['coordinates'])

# ---------------- stations (cached snapshot from the deployed API) + media
st_api = {s['external_id']: s for s in json.loads((SCR / 'orig/stations.json').read_text())['items']}
obs = json.loads((SCR / 'orig/obs_all.json').read_text())
stations = []
for sid, s in st_api.items():
    j, i = cell(s['lon'], s['lat'])
    series = {}
    for o in obs:
        if o['station'] == sid: series.setdefault(o['metric'], []).append([o['observed_at'][:16].replace('T', ' '), o['value'], o['quality_flag'], o['unit']])
    for k in series: series[k].sort()
    stations.append({'id': sid, 'name': s['name'], 'kind': s['kind'], 'lat': s['lat'], 'lon': s['lon'], 'j': j, 'i': i, 'water': bool(mask[j, i]),
                     'media': s.get('media_key'), 'source': {k: s['source'][k] for k in ('publisher', 'url', 'license', 'retrieved_at')}, 'series': series})
stations.sort(key=lambda s: 999 if s['id'] == '45005' else int(s['id'][2:]))
print('stations on water:', [(s['id'], s['water']) for s in stations])
manifest = json.loads((HS / 'fixtures/media_manifest.json').read_text())
(OUT / 'assets/media').mkdir(parents=True, exist_ok=True)
media = {}
for key in sorted({s['media'] for s in stations if s['media']} | {'farm_paulding_oh', 'wastewater_plant', 'constructed_wetland'}):
    shutil.copy(HS / f'fixtures/media/{key}.webp', OUT / f'assets/media/{key}.webp')
    m = manifest.get(key, {}); media[key] = {k: m.get(k) for k in ('title', 'author', 'license', 'license_url', 'landing_page', 'captured_at')}

# ---------------- fonts + basemap
(OUT / 'assets/fonts').mkdir(exist_ok=True); (OUT / 'assets/img').mkdir(exist_ok=True)
FS = WEB / 'node_modules/@fontsource'
for fam, ws in [('inter', (400, 500, 600, 700)), ('space-grotesk', (500, 700)), ('jetbrains-mono', (400, 600))]:
    for w in ws: shutil.copy(FS / f'{fam}/files/{fam}-latin-{w}-normal.woff2', OUT / f'assets/fonts/{fam}-{w}.woff2')
    for lic in ('LICENSE', 'LICENSE.md'):
        if (FS / fam / lic).exists(): shutil.copy(FS / fam / lic, OUT / f'assets/fonts/{fam}-LICENSE.txt')
shutil.copy(WEB / 'public/img/erie_bm.webp', OUT / 'assets/img/erie_bm.webp')

data = {
    'note': 'Bundled from the HydroSpectre project (K-DUB Hacks, Nov 27-29 2026): grid, outline and presets from its fixtures; '
            'station observations cached from its deployed API on 2026-11-30 (read-only viewer role).',
    'grid': {'nx': nx, 'ny': ny, 'dx': dx, 'dy': dy, 'bounds': b, 'cell_km2': dx * dy / 1e6, 'water': int(mask.sum()),
             'mask_b64': base64.b64encode(mask.tobytes()).decode(), 'mask_sha256': reg['grid'].get('mask_checksum_sha256'),
             'lon_c': [round(float(x), 6) for x in lon_c], 'lat_c': [round(float(x), 6) for x in lat_c]},
    'bm': {'x0': -9573000, 'y0': 4930000, 'x1': -8590000, 'y1': 5350000, 'credit': 'NASA Blue Marble Next Generation via GIBS (monthly composite)'},
    'presets': {'sources': [{'id': 'maumee', 'name': 'Maumee River mouth (Toledo, OH)', 'lon': -83.40, 'lat': 41.715, 'radius_m': 4000.0, 'default': 120.0, 'kind': 'agricultural_tributary'},
                            {'id': 'detroit', 'name': 'Detroit River mouth', 'lon': -83.13, 'lat': 42.02, 'radius_m': 4000.0, 'default': 60.0, 'kind': 'municipal_point'},
                            {'id': 'sandusky', 'name': 'Sandusky River / Bay', 'lon': -82.73, 'lat': 41.50, 'radius_m': 3000.0, 'default': 0.0, 'preset': 40.0, 'kind': 'agricultural_tributary'}],
                'wetlands': json.loads((SCR / 'orig/region.json').read_text())['presets']['wetland_zones']},
    'geo': geo, 'stations': stations, 'media': media,
}
(OUT / 'assets/hs-data.js').write_text('/* generated by build script - do not edit */\nwindow.HS_DATA=' + json.dumps(data, separators=(',', ':')) + ';\n')
print('hs-data.js', (OUT / 'assets/hs-data.js').stat().st_size, 'bytes; places', len(geo['places']), {k: len(v) for k, v in geo.items()})
