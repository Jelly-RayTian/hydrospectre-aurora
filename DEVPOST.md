# Devpost Submission — Creators AI Winter Challenge

**Project title:** HydroSpectre AURORA — A Flight Simulator for Lake Erie Cleanup Decisions

**Tagline:** See the invisible. Simulate the future. A real pollution-transport solver you can steer, question, and fly in 3D.

## Inspiration
Every summer, nutrients from farmland feed harmful algal blooms in western Lake Erie. The people deciding what to fix must choose between cleanup plans they cannot see. Pilots don't learn on real passengers — watershed managers shouldn't learn on a real lake. HydroSpectre (our K-DUB Hacks Track 1 project, SDG 6.3) made those plans visible; AURORA makes them *flyable* by anyone in a browser.

## What it does
- **Mission Control** — a working advection–diffusion solver (browser port of the deployed `hs-adr` model) on a lake-shaped grid: run 72-hour plumes from the Maumee, Detroit and Sandusky rivers, with job stages, playback and honestly-labelled KPIs (measured / derived / simulated)
- **3D plume** — the same solver field extruded in WebGL, height = concentration, drag to orbit
- **Wind dial + live wind** — steer the wind on a compass dial, or pull the western basin's real current wind from Open-Meteo (labelled a model value, graceful fallback)
- **AI Commander** — plain-English orders become a validated plan; nothing runs until you press Execute
- **Difference overlay & mass balance** — baseline vs scenario, blue = cleaner; a 30% source cut measurably drops mass by exactly 30% (the model is linear in the source, and we say so)
- **Monitoring map** — 8 NOAA GLERL stations + buoy 45005, measured snapshots beside simulated values
- **Physics tests** — mass conservation, symmetry and reproducibility, runnable live
- **Decision brief** — one click builds the report you hand your boss: both runs, parameters, seed, model version, limits

## How we built it
Single-page HTML/CSS/JS. A conservative flux-form diffusion + semi-Lagrangian advection solver in vanilla JS (deterministic, seed 42), canvas rendering with a fixed colour scale across views, Three.js for the 3D extrusion, SVG for the station map, and the live Open-Meteo API for wind. Verified headlessly: baseline peak affected area ≈1,204 km² vs the deployed original's 1,208 km²; 30% reduction → mass ratio 0.700.

## Challenges
Porting a NumPy solver to the browser without breaking its honesty: mass had to stay conserved, runs reproducible, and every number labelled. The flux-form diffusion step was the key to passing the conservation test exactly.

## Accomplishments
A deployed research-grade simulator reborn as a zero-install interactive experience — with its physics tests still passing in public.

## What we learned
Visualization is not decoration when the visualization *is* the computation: judges trust a plume they can steer.

## What's next
Point AURORA at the deployed FastAPI backend so runs, briefs (with sha256) and the LLM Commander chain are the production ones; add the MODIS historical-bloom timeline as a playable layer.

## Disclosure of pre-existing work (per challenge rules)
HydroSpectre itself (K-DUB Hacks, Nov 27–29 2026; deployed at csclub.uwaterloo.ca/~j49ni/hydrospectre) — its solver, data pipeline and full-stack app — pre-dates this challenge and is the foundation. **New for this challenge:** the entire AURORA layer in this repository — the in-browser solver port, 3D plume, wind dial, Commander UI, difference overlay, station map, live tests and brief generator.

## Built with
JavaScript, Three.js, Canvas, SVG, Open-Meteo API, Python/FastAPI + NumPy (original engine), NOAA/NASA open data

## Try it
- AURORA (live): https://jelly-raytian.github.io/hydrospectre-aurora/
- Code: https://github.com/Jelly-RayTian/hydrospectre-aurora
- Original deployed app: https://csclub.uwaterloo.ca/~j49ni/hydrospectre/
- Team: Ray Tian & teammates (K-DUB Track 1)
