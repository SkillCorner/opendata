# Pitch Model Lab

An interactive viewer that plays back SkillCorner tracking and compares three versions of the defensive-shape models
from `notebooks/defensive_shape_integrity.ipynb`, frame by frame:

| Layer | v0 | v2 | v3 |
|---|---|---|---|
| **Pitch control** (P_att or P_succ) | literature settings (0.5 s reaction, 15 m/s ball, σ 0.45, …) | 10 settings fitted on 15 matches (`notebooks/fitted/pitch_control_settings.json`) | same as v2 |
| **EPV** | location only (`V_loc`) | location × defensive-context multiplier (`notebooks/fitted/value_model.json`) | same as v2 |
| **Carries** (P_keep) | none: passes only | none: passes only | survival model fitted on carries from 15 training matches (`notebooks/fitted/carry_model.json`) |
| **Gain** | passing: v0 P_succ × v0 value | passing: v2 P_succ × v2 value | the better of passing or carrying |
| **Integrity** (protection) | 1 − P_succ, weighted by `V_loc` | 1 − P_succ, weighted by `V_loc` | 1 − max(P_succ, P_keep), weighted by `V_loc` |

**Integrity** is the notebook's protection score (Section 5, definition chosen in Section 8b): how well the defence
denies passes (v3: passes or carries) into the space from 5 m behind the ball to goal,
I = Σ V_loc·(1 − P) / Σ V_loc over that zone. The layer shows 1 − P in the zone (faded where the space is worth
little), each pitch shows the frame's I, and a timeline under the player plots I for all three versions across the
clip (click it to jump). On Perth's goal the viewer reproduces the notebook's v2 values exactly: 0.861 → 0.561 → 0.575 → 0.620.

**Carries** (v3 only): the player on the ball, ringed in gold, can carry it instead of passing. Pitch control → P<sub>keep</sub>
shows the chance they keep it on a straight run to each spot (notebook Section 4c: 81% of top speed, a survival model
in which the risk of losing the ball grows with every defender who can reach the carrier within about a second).
Grey = no carry there: nobody on the ball (e.g. the ball in flight), v0/v2, or further than the longest real carries
(6.4 s). In a sequence the carrier is the player in possession; otherwise the attacker within 1.5 m of the ball.
v3 shares v2's pitch control and value, so v3 − v2 isolates what carries change; v2 − v0 isolates what fitting changed.

**Danger** is the second frame score, reported beside integrity: how dangerous the attackers the defence has left free
are. Each outfield attacker except the one nearest the ball is projected ahead (position + velocity × seconds ahead);
each outfield defender is assigned one attacker (minimum total arrival time, as `scipy.optimize.linear_sum_assignment`);
an attacker is covered if their defender arrives within the ball's travel time + 1 s (halved if not goal-side), and each
attacker's share is V × (1 − covered), with V the version's value (location value in v0, context value in v2/v3).
The Danger layer has two scores, switched by the toggle next to the layer buttons (`dk=` in the link):

| Score | Seconds ahead | D | Held-out ρ with peak EPV, next 4 actions |
|---|---|---|---|
| **Extended** (notebook Section 8f, `danger_ext` → `free_top2_3s`, the default) | 3 s | sum of the two largest shares | 0.141 |
| **8d** (notebook Section 8d, `free_attacker_danger` → `free_ctx_1s`) | 1 s | the largest share | 0.106 |

Integrity predicts the defence winning the ball back; danger predicts how dangerous the next actions get if it doesn't.
The extended score sees further (ρ 0.214 vs 0.115 over the next two actions) and overlaps less with integrity (0.115 vs
0.326). The Danger layer draws each attacker's projected spot sized by their share, rings the attackers behind the score
(two for the extended score, one for 8d) and joins each to their assigned defender; every pitch badge shows I and D
together, the timeline plots D for all three versions, and the hover table has a D column. Danger is identical in v2 and
v3: carries change the ball carrier's options, not who is free. On Perth's goal the viewer reproduces the notebook:
extended D 0.227 → 0.256 → 0.235 → 0.184; 8d D 0.037 → 0.088 → 0.107 → 0.078.

Views: side by side (three pitches), single model, or the differences v2 − v0 and v3 − v2. Hover a pitch to read all
three models' values at one spot.

## How it works

- `server.mjs` (Node 22, no dependencies) serves the page and `/api/clip/<match>?start=&end=`. Tracking is not in the
  image: it is read from the repo's Git LFS media URL with HTTP range requests (binary search on byte offset, then only
  the clip is downloaded, ~1–2 s). If a real tracking file is present locally under `data/matches/`, it is read from disk.
- `public/model.js` is a line-for-line JavaScript port of the notebook's `pitch_control`, `time_to_reach`, `carry_options`, the protection score and
  `context_value`. Two web workers (one per version) compute every frame of the clip in the browser, starting at the
  playhead. `test/model.test.mjs` checks the port against the Python model (`scripts/make_fixtures.py`): worst
  difference 5e-7.
- `data/` is built by `scripts/build_data.py` from the match files, the physical aggregates and the fitted model files:
  each player's top speed / acceleration and every team-possession sequence (goals, shots, high-EPV chains).

Surfaces are always from the attacking team's point of view (the sequence's team; **Swap** flips it).
Run credit is not applied: on a free-playing frame there is no known receiver.

## Run locally

```bash
cd model_viewer
npm start            # http://localhost:3000
npm test             # model parity + clip API
```

After the fitted models or event data change: `python model_viewer/scripts/build_data.py` (and
`python model_viewer/scripts/make_fixtures.py` to refresh the parity fixtures; it reads the model code straight from the notebook), from the repo root.

## Deploy on Railway

Create a **new service** from this repository and set its **Root Directory** to `/model_viewer`. Railway picks up
`model_viewer/Dockerfile` and `model_viewer/railway.json` (health check `/health`). No variables are needed;
`TRACKING_REF` (default `main`) chooses the branch or commit tracking is read from. Then generate a domain.
The existing Pitch Tiles service is unaffected.


## v3 on the Pitch control, EPV and Danger tabs; defender attribution

Carries change gain and integrity, not pitch control, EPV or danger, so on those three tabs v2 and v3 are identical: the
viewer shows two panels (v0 and v3) and one difference view (v3 − v0). Gain and Integrity keep all three versions and both
difference views. The danger switch reads *Two free runners · 3 s ahead* (Section 8f, the default) and *One free runner ·
1 s ahead* (Section 8d).

**Defender attribution** (switch above the pitches, `at=on` in the URL) ports the engine of
`notebooks/defender_attribution.ipynb` (`attribution_wip/attr_core.py`) to `model.attribution(state, state1sEarlier)`.
For each outfield defender: the spots they could have reached from where they were 1 s earlier (momentum to p₀ + v₀·t,
then anywhere within ½·a·t², capped by top speed), the one that cuts D₃ most with everyone else in place, and the named
runner (of D₃'s top two) they could most have helped on. The worker runs it on every v3 frame from 1 s into the clip
(about 6 ms a frame, against 31 ms for the v3 model). The overlay rings the defender who could have done most in
green, draws a dark-green arrow from them to the runner they should have helped on (ringed red), and adds a note naming
both, the runner's marker and the danger cut. `scripts/make_attribution_fixtures.py` writes reference values from the notebook engine; the tests
check every defender's cut, best spot, assigned runner and runner to help on, on four frames.
