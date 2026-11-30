# PlumePilot: design record

Written with the `awwwards` skill (direction), `ui-ux-pro-max` + `frontend-design` (system), `threejs` / `threeui` / `3d-web-experience` (3D), `gsap-*` (motion) and `hand-gestures` (camera input).

## Brief

- **Subject:** HydroSpectre's hs-adr-1.2.0 transport model of the western Lake Erie algal-bloom plume, running live in the browser.
- **Audience:** hackathon judges (60 seconds, then they leave) and anyone deciding between cleanup plans.
- **Job:** prove in the first screen that a real model is running, then let people steer it and leave with a brief.
- **Constraints:** one static page, no build step, no CDN, offline; the solver, the numbers and the HydroSpectre visual language (real map, inferno log scale, HS tokens) are fixed. Not a forecast.

## Concepts

| # | Territory | Idea | Signature | Anchor | Orig | Fit | Feas | Portability |
|---|---|---|---|---|---|---|---|---|
| A | The profession's material | **Dye tracer.** Hydrologists release dye to see where water goes; the page is one release, followed for 72 hours | Scroll is the model clock: the hero pins and the real frames of one run scrub from T+0 to T+72h while the camera pulls back from the Maumee mouth | The baseline is a single 72 h run starting from a clean lake at one river mouth | 4 | 5 | 5 | 1 |
| B | Place | **Toledo 2014.** The page opens on the city's tap-water ban | Archive headlines dissolve into the plume | The 2014 microcystin event | 4 | 3 | 4 | 2 |
| C | Formal system | **Monitoring ledger.** Everything is a station log row | A ledger that fills as the plume reaches each station | GLERL weekly sampling | 3 | 4 | 4 | 2 |

**Chosen: A.** It is the only one where the signature *is* the model (real frames, real station arrival hours), so it cannot be moved to another subject, and B would put a health claim on a tool that must not make one.

## Concept card

```
Idea:        Follow one river's load for 72 hours, frame by real frame.
Metaphor:    A dye-tracer release in a lake.
Signature:   Pinned hero; scroll drives the model hour (0 to 72 h of the computed baseline):
             3D columns grow, camera pulls back from the Maumee mouth to the basin, the hour counter,
             area counter and chapter caption all read the same variable (driver module in app.js).
Emotion:     "That is a real model, and it is moving right now."
Motion verb: diffuse (things arrive like dye spreading: blur to sharp, a circle opening from a point).
Screenshot:  T+48h, columns glowing over the dark NASA basemap, "WE13 enters the plume" caption.
```

**Idle state:** at the top of the page the solver computes a fresh run live (frames stepping); inside the pinned range the driver breathes ±0.15 frame and particles keep drifting with the model current. Off under reduced motion.

## System

- **Palette (inherited from HydroSpectre, by role):** ground `#030711`, panel `#081524`, ink `#e6f1ff`, muted `#8ea3bf`, line `rgba(148,197,255,.14)`, accent `#22d3ee`, source `#fbbf24`. Inferno (matplotlib, CC0) is reserved for data only.
- **Type:** Space Grotesk 500/700 display (tracking −0.035em at 92 px, −0.02em at 34 px), Inter 400–700 body (15–16 px, 1.5–1.6), JetBrains Mono 400/600 for numbers and labels. All bundled.
- **Grid:** 12 columns, 20 px gutter, 1440 px max; app sections are full-bleed consoles, text blocks sit on columns 1 to 7.
- **Shape:** 14 px panels, 10 px controls, 999 px chips. One rule each.
- **Motion:** one ease family (`power3.out` in GSAP, `cubic-bezier(.22,1,.36,1)` in CSS), 0.5 to 1.1 s, big things slower, staggers 40 to 60 ms. One clock: GSAP's ticker drives the solver playback, maps, both WebGL scenes, the cursor follower and counters.
- **Section treatments (one per role):** headings split into lines and diffuse in (blur 8 px to 0, rise 40%); consoles and maps open with a circle `clip-path` from their top-left; buttons press with scale 0.97 and a ripple from the pointer.

## Composition

```
HERO (pinned 260vh)         [logo/nav ...................................... Judge mode]
                            H1 two lines            |   3D lake, plume     |  live card
                            caption (chapter)        |                      |  T+hh counter
                            CTAs                     |                      |  area/probes/spark
MISSION CONTROL             full-bleed console: rail | params | MAP | situation | timeline
3D PLUME                    full-bleed stage, HUD corners, fly chips, hand control
COMMANDER                   palette 8 cols | capabilities 4 cols
INTERVENTION STUDIO         treatments 3 cols | twin maps 9 cols / chart + change tiles
FIELD OPS                   photo grid + timeline 9 cols | locator + station panel 3 cols
PHYSICS                     ledger of tests with stamps
BRIEF                       steps 3 cols | white document 9 cols
FOOTER                      model card | limits | sources ; disclosure band
```

## Genericness test, and what changed

- "Centered hero over a gradient" → replaced by an asymmetric pinned stage whose subject is the model itself.
- "Eyebrow label above every heading" and decorative 01/02 numbering → removed; headings stand alone.
- Hidden native cursor → the native cursor stays; the ring only augments it.
- "Fade-up on every section" → one diffuse treatment for headings, one iris for consoles.
- Glass panels are kept on purpose: they are HydroSpectre's product language, not decoration.

## Camera input

The 3D stage accepts webcam hand gestures (hand-gesture-kit on MediaPipe 1.1.0, model and wasm bundled, telemetry disabled). Open palm steers the orbit, both fists pulled apart / pushed together zoom, swipe left/right scrubs time by 12 h, thumbs-up plays the film, a single fist returns to the overview. Verified with synthetic hands fed through the real gesture engine (no webcam). Mouse, touch and keyboard keep working; the camera starts only on a click.
