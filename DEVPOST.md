# Devpost submission: Creators AI Winter Challenge

**Project title:** PlumePilot: fly the Lake Erie algal-bloom plume

**Tagline:** One river, seventy-two hours. HydroSpectre's real transport model, running live in your browser, that you can steer, question and fly in 3D.

## Inspiration
Every summer, nutrients from farmland feed harmful algal blooms in western Lake Erie. The people deciding what to fix have to choose between cleanup plans they cannot see. HydroSpectre (our K-DUB Hacks Track 1 project, SDG 6.3) made those plans visible on a server. PlumePilot puts the same model in anyone's browser, with no install and no server, so the plume can be watched, steered and argued about in real time.

## What it does
- **A hero where scroll is the model clock.** At rest the solver computes a fresh 72-hour run frame by frame. Scroll, and one variable (the model hour) drives the 3D frame, pulls the camera back from the Maumee mouth to the whole basin, and updates the hour, affected area, probes in the plume and a caption written from the run itself ("WE13 enters the plume at T+38h").
- **Mission Control.** HydroSpectre's console on a real map (NASA Blue Marble, Natural Earth outline, rivers, cities) with the plume on its fixed inferno log scale. Wind, current, three river loads, diffusivity and decay; every change re-runs the full 72 h model in about 40 ms. Paint a new source on the lake, or drag on the map to set the wind. Live wind from Open-Meteo on request, labelled as a model value.
- **3D plume.** The same frames as columns over the real lake: drag, zoom, click a station or river mouth to fly there, ghost layer and 3D difference view. **Hand control** through the webcam: open palm steers, two fists zoom, swipe scrubs time, thumbs-up plays the film.
- **AI Commander.** Plain English ("cut Maumee by 30% and swing the wind to the northeast") becomes an animated, validated plan checked against the real control ranges. Nothing runs until you press Execute. Unsupported or unsafe questions (drinking-water safety) are refused with what it can do. A template narrates each result from the run's numbers. It is a deterministic local parser, not a language model, and the page says so.
- **Intervention Studio.** Baseline vs scenario on twin maps with HydroSpectre's three treatments (agricultural runoff, wastewater upgrade, wetland buffer), an animated difference overlay (blue = cleaner) and the modelled change.
- **Field Ops.** The 8 NOAA GLERL sampling sites and buoy 45005 at real coordinates, with credited photos and measured observations next to the simulated value at each station.
- **Physics tests.** The original repository's solver tests run live in the page: mass conservation, symmetry, bit-identical reproducibility, linearity.
- **Decision brief.** A printable page built from both runs: inputs, results, station changes, SHA-256 fingerprints and limits.

## How we built it
A single static page with no build step and no CDN; everything (fonts, basemap, photos, GSAP, Three.js, the hand-tracking model) is bundled, so it works offline. The solver is a line-for-line JavaScript port of HydroSpectre's `hs-adr-1.2.0` (first-order upwind advection and explicit diffusion in flux form, closed coastline, exact decay) on the real 192 × 88 lake grid. Arithmetic follows the NumPy original operation for operation, including NumPy's pairwise summation, and on four reference scenarios the float32 frames are **bit-identical** to the Python original (same SHA-256). The baseline peak affected area is 1,207.7 km² (the deployed app shows 1,208), and a 30% source cut gives a total-mass ratio of exactly 0.700.

Motion runs on one clock (GSAP's ticker) with ScrollTrigger and SplitText; the 2-D map is a small canvas renderer that reproduces HydroSpectre's MapLibre style; the 3-D lake is Three.js. Hand control uses hand-gesture-kit on MediaPipe, with its usage telemetry disabled so it makes no network requests.

## Challenges
Making a browser port honest: the only acceptable proof was matching the Python solver bit for bit, which meant reproducing NumPy's operation order and summation. Then keeping a 60 fps budget while two WebGL scenes, four maps and a live solver share one page.

## Accomplishments
The model in the browser is not an approximation of the deployed one: it produces the same bytes. And the signature moment is the computation itself, not decoration.

## What we learned
When the visualization is the computation, honesty becomes a design feature: every number on the page carries a Simulated, Measured or Derived label, and judges can check the physics live.

## What's next
Load MODIS historical bloom grids as initial conditions, connect runs and briefs to the deployed HydroSpectre backend, and test hand control on more devices.

## Disclosure of pre-existing work (per challenge rules)
The underlying HydroSpectre project (solver, data pipeline, deployed app) was built at K-DUB Hacks, Nov 27–29 2026 (deployed at csclub.uwaterloo.ca/~j49ni/hydrospectre), and pre-dates this challenge. **New for this challenge:** this browser experience: the in-browser solver port and its verification, the map and 3D renderers, the scroll-driven hero, the Commander UI, Intervention Studio, Field Ops, live physics tests, the brief generator and hand control. PlumePilot is an educational transport proxy: not a forecast, not a drinking-water safety tool.

## Built with
JavaScript, Three.js, GSAP (ScrollTrigger, SplitText), Canvas, MediaPipe + hand-gesture-kit, Open-Meteo API, Python/NumPy (original engine and reference runs), NOAA GLERL / NDBC, NASA Blue Marble, Natural Earth

## Try it
- PlumePilot (live): https://jelly-raytian.github.io/hydrospectre-aurora/
- Code: https://github.com/Jelly-RayTian/hydrospectre-aurora
- Original deployed app: https://csclub.uwaterloo.ca/~j49ni/hydrospectre/
- Team: Ray Tian & teammates (K-DUB Track 1)
