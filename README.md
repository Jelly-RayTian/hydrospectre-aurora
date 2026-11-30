# PlumePilot 🌊

**See the plume. Steer the lake.** — the western Lake Erie algal-bloom transport model from [HydroSpectre](https://csclub.uwaterloo.ca/~j49ni/hydrospectre/), running live in your browser on the real lake grid. Built for the **Creators AI Winter Challenge**.

> **Educational transport proxy.** Concentrations are relative units (RU) of a 2-D tracer, not calibrated chlorophyll-a or microcystin. **Not a forecast. Not a drinking-water safety tool.**

## Disclosure

The underlying HydroSpectre project (solver, data pipeline, deployed app) was built at K-DUB Hacks, Nov 27–29 2026, and pre-dates this challenge. This browser experience is the new work built on top of it for the Creators AI Winter Challenge.

## Run it

No build step, no CDN, works offline:

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

Add `?tour=1` to start the 60-second judge tour on load, or `?nogl=1` to check the no-WebGL fallback.

## What is on the page

| Section | What it really does |
|---|---|
| **Hero (signature)** | A pinned 3-D Lake Erie on the NASA Blue Marble basemap. At rest the solver computes a live 72-hour run frame by frame; once you scroll, **scroll becomes the model clock**: one driver variable (the model hour) moves the 3D frame, pulls the camera back from the Maumee mouth to the basin, and drives the hour counter, area and probe counters, sparkline and a caption written from the run (e.g. the hour each station enters the plume). Short skippable boot sequence. |
| **Mission Control** | HydroSpectre's console layout: full-bleed map (Natural Earth outline, rivers, borders, places, glowing coast), the field on the original fixed inferno log scale, flow particles, station and source markers. Left: scenario parameters (wind, current, three river loads, diffusivity, decay). Right: situation KPIs with provenance badges, legend and a run narrator. Bottom: play / scrub timeline with derived events. Paint mode adds sources on water; wind mode sets the wind by dragging on the map; every slider re-runs the full 72 h model (~40 ms). Job progress shows the real steps. |
| **3D Plume** | The same frames as 2 × 2-cell columns over the real lake (the rule of HydroSpectre's 3-D mode). Drag to orbit, scroll to zoom, click a beacon or river mouth to fly there; ghost layer (baseline) and 3-D difference view. **Hand control** (opt-in, webcam on click): open palm steers, two fists pulled apart / pushed together zoom, swipe scrubs time by 12 h, thumbs-up plays the film, one fist returns to the overview. |
| **AI Commander** | A deterministic, local natural-language parser. Plain English → animated plan (parse → validate → parameters → ready) checked against the real control ranges; nothing runs until **Execute**. Unsupported or unsafe questions (e.g. drinking-water safety) are refused with what *is* supported. After a run, a template narrates what changed from the run's numbers (labelled; no language model). |
| **Intervention Studio** | Baseline snapshot vs scenario on twin synced maps, with HydroSpectre's three treatments (agricultural runoff, wastewater upgrade, wetland buffer), an animated difference overlay (blue = cleaner), area-over-time chart and modelled change tiles. |
| **Field Ops** | The 8 NOAA GLERL weekly sampling sites + NDBC buoy 45005 at real coordinates, with photos (credited), latest measured observations, an observation timeline, and the simulated value at each station's grid cell beside the measured one. |
| **Physics tests** | The original repository's solver tests (mass conservation on the real mask, point-diffusion symmetry, bit-identical reproducibility, linearity), run live with animated stamps. |
| **Decision brief** | Built from the baseline snapshot and the scenario; printing the page prints only the brief. |

## Motion and design

Direction and the design record live in `DESIGN.md` (concept, palette, type, motion verb, composition). Motion runs on one clock, GSAP's ticker: solver playback, the 2-D maps, both WebGL scenes, counters and the cursor ring. Headings split into lines with SplitText and diffuse in; consoles open with a circular `clip-path`; ScrollTrigger drives the pinned hero. The native cursor stays visible. Reduced motion (system setting or the header toggle) turns off the scrub, the live hero run and GL in the hero, and pauses the 3D stage until asked.

## The solver

`assets/solver.js` is a line-for-line port of HydroSpectre's `hs-adr-1.2.0` (`services/api/app/model/solver.py`): first-order upwind advection and explicit diffusion in flux form, zero flux across land faces, exact exponential decay, Gaussian sources, CFL ≤ 0.9, on the 192 × 88 Natural-Earth grid (6,279 water cells). Arithmetic follows the NumPy original operation-for-operation, including NumPy's pairwise summation.

Verified with `node tests/solver.test.js` against reference runs produced by the original Python solver (`tests/reference.json`):

- baseline peak affected area **1,207.657 km²** (the deployed app shows it as 1,208), final mass 10,076.82 RU·km², peak 109.91 RU;
- a 30% source cut gives a total-mass ratio of **0.700** (every frame is 0.7 × baseline);
- on all four reference scenarios the float32 frames are **bit-identical** to Python (same SHA-256).

Note: the earlier AURORA build of this repository used a schematic 96 × 44 grid whose baseline was ≈1,204 km². This rebuild uses the real HydroSpectre grid and solver instead, so the baseline is the original's 1,208 km².

## Data and credits

- Lake outline, land, rivers, borders, places: Natural Earth (public domain)
- Basemap: NASA Blue Marble Next Generation via GIBS (public domain, monthly composite)
- Stations: NOAA GLERL & CIGLR western Lake Erie weekly sampling (2026 season, provisional) and NOAA NDBC 45005 (public domain) — a snapshot cached from the deployed HydroSpectre API on 2026-11-30
- Photos: Wikimedia Commons, credited on each card
- Live wind (only when you click): Open-Meteo, CC BY 4.0 — a model value, not a buoy measurement
- Fonts: Inter, Space Grotesk, JetBrains Mono (SIL OFL, bundled in `assets/fonts/` with licences); Three.js r128 (MIT, bundled)
- GSAP 3 with ScrollTrigger and SplitText (`assets/vendor/`, GreenSock standard no-charge licence)
- Hand control: hand-gesture-kit (MIT) + MediaPipe tasks-vision 1.1.0 (Apache-2.0) bundled as `assets/hands/hands.js`, with the wasm and `hand_landmarker.task` model next to it; MediaPipe's usage-telemetry call is disabled in the bundle, so the camera feature makes no network requests. Loaded only when you click Hand control.

`tests/build_assets.py` regenerates `assets/hs-data.js`, the media/fonts/basemap copies and `tests/reference.json` from a HydroSpectre checkout.

## Limits

- 2-D depth-averaged relative tracer: no algal growth, temperature, light, settling or toxin chemistry.
- Uniform current plus wind drift at 2% of wind speed; no 3-D hydrodynamics, seiches or real circulation.
- Closed basin: Niagara River outflow is not modelled.
- Loads, painted sources and intervention fractions are user inputs, not measured efficiencies; cost is not modelled.
- WE6 lies on a land cell of the 2 km grid, so (as in the original) it has no simulated value.

## License

MIT
