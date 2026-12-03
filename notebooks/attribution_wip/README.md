# Attribution (work in progress)

**Start with `notebooks/defender_attribution.ipynb`**: it reads the results saved here and walks through the analysis,
charts and conclusions in a few minutes. This folder holds the code that produced those results.

Exploratory code and results for attributing integrity and danger (D₃) to individual defenders; not yet in
`defensive_shape_integrity.ipynb`. Findings are written up in the project doc ("Version 6 work").

- `load_model.py` — loads the integrity notebook's models into a namespace `g` (run from `notebooks/`).
- `data/` — inputs the notebook needs: ball positions 1 s / 2 s later (`extras.csv`), regain outcomes (`recov.csv`),
  player names, goal tags, and the 0.5 s / 1.5 s look-back samples.
- `attr_core.py` — the engine, exec'd into the notebook's namespace (Sections 1–8f): `Moment` recomputes v3 integrity
  with one defender moved (cached everyone-else terms; matches a full recompute exactly), `FastDanger` does the same
  for D₃, `reachable_spots` gives the momentum disc (½·a·t² around p₀ + v₀·t, capped by top speed), and
  `attribute_moment` returns per defender: missed integrity (best gain with D₃ not rising) and the D₃ drop available.
- `run_attr.py <train|test> <lookback s> [sample]` — runs it for the cached 8b states.
- `extras.py` — ball position 1 s / 2 s later and period, for the checks.
- `checks.py` — does blame point to where the ball goes next (within-moment, beyond closeness now); split-half reliability.
- `attr_{train,test}_1s.csv.gz` — results at a 1 s look-back (one row per outfield defender per moment).

## Investigations (version 6, second round)

In `investigations/`, run with `inv_run.py <train|test>` (one pass per moment):

- **Two-action integrity** (`i2_core.py`): a Python port of the viewer's `integrityTwoActions` (PR #16), matching it to
  six decimals on the fixture frames (`i2check.py`). Tested against regains in `an_integrity.py`.
- **Integrity by zone**: five lanes (wide, half-space, centre; split at the six-yard and penalty-box edges) with the box
  separate. `an_integrity.py` tests the zones against regains; `an_zones.py` tests whether the attack moves into the
  weakest zone.
- **Sharper danger attribution**: per defender, the D₃ cut available for each of the top two runners, the runner they
  could most help with, who they were assigned to, and a joint move for the two defenders who could do most
  (`an_danger.py`). `walk.py` lists the 12 s before each of 29 goals (`walkthroughs.csv`).
- `mom_*.csv.gz` (one row per moment) and `def_*.csv.gz` (one row per outfield defender per moment) are the results.
