# HydroSpectre AURORA 🌊

**See the Invisible. Simulate the Future.**

A radically visual re-imagining of [**HydroSpectre**](https://csclub.uwaterloo.ca/~j49ni/hydrospectre/) — the geospatial digital twin of Lake Erie's nutrient / harmful-algal-bloom problem built for K-DUB Hacks Track 1 (First Sons Solutions, UN SDG 6.3). Built for the **Creators AI Winter Challenge** (Devpost).

**▶ Live demo: https://jelly-raytian.github.io/hydrospectre-aurora/** · Repository: https://github.com/Jelly-RayTian/hydrospectre-aurora

> Educational transport proxy. Concentrations are **relative units (RU)**, not calibrated chlorophyll-a or microcystin. Not a forecast and not a drinking-water safety tool — exactly as the original states.

## What's in AURORA (all interactive, all working)

| Experience | What it really does |
|---|---|
| 🎛️ **Mission Control** | A working advection–diffusion transport solver in the browser (JS port of `hs-adr`): lake-shaped grid, Maumee / Detroit / Sandusky sources, background current + disclosed wind drift (2% of wind speed), closed no-flux shoreline. 72-hour runs with job stages, playback, and KPIs computed from the field — each labelled SIMULATED / DERIVED. |
| 🌐 **3D Plume** | The solver field extruded as WebGL columns (Three.js), height = relative concentration, same frames and colour scale as the 2D view — mirroring the original's MapLibre fill-extrusion 3D mode. Drag to rotate. |
| 🌬️ **Wind dial + live wind** | Clickable compass dial for wind direction, speed slider, and a real **Open-Meteo** fetch for the western basin's current 10 m wind (labelled as a model value, with graceful fallback — same behaviour as the original). |
| 🤖 **AI Commander** | Plain-English orders ("compare a 30% source reduction with wind from the west") parsed into a **validated plan** by a labelled deterministic parser; nothing runs until you press **Execute** — the original's exact safety boundary. |
| ⚖️ **Difference overlay** | Baseline vs scenario on the same scale: blue = cleaner. Verified in testing: a 30% source cut produces a mass ratio of exactly 0.700, because the model is linear in the source — and we say so on screen. |
| 📍 **Monitoring map** | The 8 NOAA GLERL western-basin stations + NDBC buoy 45005 on a lake map; each shows its cached snapshot reading (MEASURED) next to the simulated concentration at that point (SIMULATED). |
| 🧪 **Physics tests** | The original's three solver tests, runnable live against this port: mass conservation, symmetry, reproducibility (seed 42). |
| 📄 **Decision Brief** | One click generates the hand-to-your-boss page: both runs, parameters, seed, model version, differences, and the full limits list. Print / save as PDF included. |
| 🌱 **Intervention library** | Cover crops, wetland restoration, precision fertilizer timing, CSO upgrades — click to apply a source-reduction fraction (user-entered fractions, not measured efficiencies; cost not modelled — as disclosed in the original). |

## Verified during the build

- JS syntax checked; page served locally with HTTP 200.
- Solver executed headlessly: baseline peak affected area ≈ **1,204 km²** (deployed original: 1,208 km², seed 42, `hs-adr-1.2.0`).
- 30% source reduction → total-mass ratio **0.700** (linearity check, matching the original's on-screen claim).

## Same project, disclosed (not a rewrite)

The original HydroSpectre — deployed at https://csclub.uwaterloo.ca/~j49ni/hydrospectre/ — already provides: a FastAPI backend with the NumPy solver `hs-adr-1.2.0` on a 192×88 Natural-Earth-derived grid (6,279 water cells), NOAA GLERL + NDBC observations, MODIS Aqua imagery, live Open-Meteo wind, role-based access (viewer / analyst / admin), SSE job tracking, an LLM-or-deterministic AI Commander chain, server-rendered decision briefs with sha256, and physics tests.

**What is new in this repository** is the AURORA visualization layer (`index.html`): the in-browser solver port and every interactive experience above. Pre-existing work is disclosed here and in the Devpost submission, as the challenge rules require.

## Run it

```bash
python3 -m http.server 8000   # no build step
# open http://localhost:8000
```

Three.js loads from a CDN and live wind needs the Open-Meteo API; everything else is inline and works offline — like the original.

## Model limitations (unchanged from the original)

- 2-D depth-averaged transport of a relative tracer: no algal growth, temperature, light, settling or sediment exchange.
- Uniform background current plus a disclosed wind-drift factor (2% of wind speed, downwind). No 3-D hydrodynamics, seiches or real circulation.
- Closed no-flux basin: outflow to the Niagara River is not modelled, so mass piles up against the shore.
- Intervention effects are user-entered fractions, not measured efficiencies. Cost is not modelled.

## Data sources

Lake outline: Natural Earth (public domain) · Observations: NOAA GLERL western Lake Erie HAB sampling, NDBC 45005 · Satellite: MODIS Aqua (NASA GIBS / NOAA CoastWatch ERDDAP) · Live wind: Open-Meteo (CC BY 4.0, keyless)

## License

MIT
