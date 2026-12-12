# Touchline — football match replay

A local browser app that replays the SkillCorner tracking data already in this repository. No installation, build step, external services, or package dependencies are needed. Requires Node.js 18 or newer.

## Run

From the repository root:

```bash
cd touchline-app
npm start
```

Open **http://127.0.0.1:3000**. Stop the server with Ctrl+C.

Configuration can be passed via environment variables or a local `.env` file (see `.env.example`, zero dependencies):

- `DATA_DIR` — path to the SkillCorner data directory (`matches.json`, `matches/`, `aggregates/`). Relative paths resolve from `touchline-app/`; defaults to `../data`.
- `PORT` — local loopback port; defaults to `3000`.

For example: `PORT=3001 DATA_DIR=/path/to/data npm start` or copy `.env.example` to `.env`. Running `node touchline-app/src/server.mjs` from the repository root also works.

## Controls

- Select any of the 20 matches. Loading progress appears while the local tracking file is streamed.
- Play/pause, skip ±10 seconds, scrub the timeline, or jump to the previous/next enabled event with `|<` / `>|`. The goal/yellow/red filters control both markers and event navigation; jumps start 10 seconds before the event (clamped to the start of its half) when player tracking exists. Otherwise they use the first available tracking frame after that point, even if tracking resumes after the event. Empty position records are skipped; a jump is disabled if no later tracking is available. Clicking timeline event markers or event-list entries uses the same lead-in and tracking fallback. Repeated navigation clicks move between events, and navigation stops at the first/last event.
- Restart and previous/next frame controls live in the small `···` menu beside speed. Comma/period shortcuts still step frames.
- Jump to either half and adjust the speed slider through equally spaced logarithmic stops: ¼×, ½×, 1×, 2×, 4×, and 8×.
- Toggle light/dark theme from the header button; preference is saved locally in the browser.
- Toggle player names. Jersey numbers are always shown.
- Toggle goals, yellow cards, and red cards independently on the seek bar. Hover for names, times, and timing precision; select a marker to seek. Cards at the same time are grouped, and the expandable Match events list provides individual entries. The selected fixtures contain no red cards, so that filter correctly shows zero.
- Goal banners include the scorer, reported minute, and own-goal/penalty designation.
- Match pulse panels share the replay position. Click a chart to seek; hover to inspect; use left/right arrows when the chart is focused. Use Add indicator to choose and reorder panels, and hide the panels when desired.
- Keyboard: Space to play/pause; left/right arrows to skip; comma/period to step backward/forward. Shortcuts apply when focus is outside form controls.
- The selected match is reflected in the URL, e.g. `/?match=1925299`.

## Reading the replay

Players and the scoreboard shirts use `home_team_kit` / `away_team_kit` jersey colors from the match metadata; player numbers use the corresponding `number_color`. Outlines keep dark shirts visible. Peach/blue are fallbacks only when a valid kit color is missing. These are the supplied team kit colors, not individual goalkeeper kits or rendered shirt patterns. A white marker is a detected ball; an amber dashed marker is an estimated ball. The status badge shows detection state and the supplied Z height. Faded player markers with dashed outlines indicate extrapolated positions, and a ring identifies the player in possession when supplied.

Tracking can disagree with events: for example, the ball becomes undetected around 45:38 in match 1874553 and its estimated path misses the goal mouth despite a recorded goal. The app preserves the supplied trajectory rather than inventing a goal-line crossing. It renders XY positions in 2D; the height badge reports Z separately.

The scoreboard shows the **score at the current replay position**, starting at 0–0 and updating on playback, seeking, and half changes. A brief GOAL banner appears around a goal sequence, and the pitch caption identifies the player or team in possession. The final result is displayed beside the date, labeled **FT**. Goal markers show all recorded goals and can be hidden with the Goals toggle.

The center clock uses the original match timestamp, including stoppage time. The timeline displays elapsed tracking time, which can differ from the match clock when the clock resets to 45:00 for the second half. Half-time video is not part of this dataset.

### Score timing and data sources

`src/score-timeline.mjs` reads dynamic-event `team_score` and `opponent_team_score`, converts them to home/away scores, and identifies score changes. It pairs each change with the preceding `goal_for` / `goal_against` interruption and uses the associated phase endpoint as the approximate goal time. Score fields, rather than the interruption's team label, determine the scoring side; this also accommodates own goals and inconsistent interruption labels. The app does not count `lead_to_goal` flags, which can appear on several actions leading to the same goal.

These files do not provide an exact goal-line crossing timestamp. If a goal interruption is missing, the score changes at the first event recording the new score, which may be the restart. In the current v3 data this fallback applies to Melbourne City's second goal in match 2006229 and Auckland FC's second goal in match 1886347. Nineteen of the 20 reconstructed final scores agree with match metadata; upstream dynamic events v3 for match 1899585 omits Auckland FC's 70' goal (ending at 1–1 vs 2–1 in metadata), so the UI notes incomplete event coverage and skips goal-scorer joining rather than misaligning identities. No goal time is inferred from ball coordinates, and source files are not changed.

### Card times and scorer enrichment

The original repository has card totals but no card timestamps. `data/match-reports.json` therefore stores a separate curated snapshot of [Ultimate A-League](https://www.ultimatealeague.com/) public match reports, attributed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Every fixture includes its source URL, and the UI links the selected report. The snapshot covers 20 matches: 66 goal identities and 79 yellow-card entries (77 player bookings and two staff bookings), with no red cards. Public names are explicitly linked to local player/team IDs. Source files under `data/` remain unchanged; the app works offline after checkout.

Goal identities are joined in score-sequence order only after checking the scoring team, including own-goal reversal. The existing tracking-aligned goal times remain in use. Card markers use the report's nominal minute and map to the nearest tracking clock within the correct half. They are approximate: the reports often show `45` or `90` without added-time offsets. Those markers disclose that uncertainty; no sub-minute or stoppage-time precision is invented. External card records can differ from the original metadata and include staff bookings absent there.

### Analytics calculations

Use **Add indicator** to search the catalog and toggle panels. Selected-panel chips allow removal and reordering; **Reset to default panels** restores the original four. The selection and order are saved locally in the browser. Hover a panel to inspect its home/away values; click any panel to seek the replay. Panels retain match kit colors.

The catalog includes shots; pass attempts, completions, completion percentages, distance, direction, line breaks and bypassed opponents; option completion probability and dangerous options; possession/pass EPV and value changes; all ten run subtypes, distances, separation, targeted/received runs and speed bands; pressing, counter-pressing, recovery pressing, chain participation, engagement distance, regains, forced backward play and pressure bands; and team width/length.

All chart series are derived from the local events and phases, using separate 30-second bins for each period:

- **Phases:** in-possession phase intervals, on separate home and away lanes. Intensity varies by phase; hover displays its name. Blank spans have no phase supplied.
- **Threat:** the maximum `xthreat` among passing-option events starting in a bin. This is potential option threat, not shot xG or a sum over all alternative passes.
- **EPV:** sum of nonempty `possession_epv_total` on player-possession rows starting in a bin. Missing values remain null, not zero. EPV is available in all 20 matches in the v3 dataset; matches without EPV columns show an unavailable message.
- **Runs / engagements:** counts of off-ball runs and on-ball engagements starting in a bin. These are event counts, not counts of unique players or continuous pressure scores.

Numeric indicators distinguish zero from missing values. Counts use zero when the metric has coverage in the match; means, percentages, sums and peaks stay null in bins without measurements. Event IDs are deduplicated before aggregation. Pass attempts come from possessions, not hypothetical passing options. Percentage denominators include only known outcomes. Negative EPV and separation values remain negative.

Pressure panels average the supplied 1–5 bands and are attributed to the team receiving pressure. Team width/length average phase-start/end boundary samples within each bin, mapped to each actual team regardless of possession. They are not continuous tracking measurements. Bars represent counts, sums and peaks; dots represent means and percentages. Every indicator has its definition and units in the picker.

### Season comparisons

The separate **Player comparison** section uses the three local aggregate CSVs. Choose two players from the current match squads, including a position group for each. Player/team/position rows are kept separate; no averages or totals are combined across roles. Physical values are displayed as supplied season aggregates, and passing/run rates identify their per-30-minutes-in-possession normalization. Missing values show a dash; available coverage counts appear per source. The repository filters these aggregates to performances over 60 minutes. They do not follow the replay clock.

Charts and their legend use the same match kit colors as the pitch, with subtle contrasting outlines to keep dark kits visible. Every panel and event marker uses the same source-frame axis as the seek bar. Explicit gaps between periods are shaded and skipped during playback rather than animated as frozen footage.

Positions use each match's actual pitch dimensions, with the origin at the center and positive Y drawn upward. Motion is interpolated between adjacent 10 FPS tracking samples; interpolation does not cross period boundaries or larger gaps. Missing coordinates are not plotted. This is a 2D positional replay, not video or a reconstruction of body pose. The app pauses when its tab is hidden.

## Estimated player speeds

Selecting a match computes motion before playback becomes ready. Enable **Speed arrows** beside **Player names**. Arrows follow estimated movement direction (not body orientation), their length scales with speed, and labels show rounded km/h. Extrapolated samples use dashed arrows. Estimates below 0.5 m/s are hidden to suppress near-stationary jitter; missing/rejected estimates have no arrow.

The estimator uses source X/Y metres and match-clock seconds, never the playback speed or browser animation timing. It fits X and Y independently against time in a centered window of up to 11 samples (1 second), requiring at least three consecutive samples on each side. It does not modify player positions.

Safety checks split tracks at missing players/frames, period changes, detection-state transitions, non-finite/out-of-bounds positions, duplicate player IDs, or inconsistent timestamps. Adjacent samples must be exactly one source frame apart and approximately 0.1 seconds apart. Steps over 15 m/s break the track; fitted speeds over 12.5 m/s (45 km/h) and fits with positional RMS residual over 0.35 m are omitted. Locations beyond the pitch plus a 10 m margin are rejected. These are conservative visualization heuristics, not validated athletic-performance measurements; a smooth extrapolated trajectory can still differ from the player’s actual movement.

The server saves gzip-compressed compact replay frames plus aligned velocity pairs under `touchline-app/.cache/motion/` (git-ignored). Repeat selections, including after a server restart, stream this derived cache without recomputing speeds or reparsing the original JSONL. Keys include source tracking and match-metadata file size/mtime/ctime plus the estimator version. Concurrent requests share one build; writes are atomic, stale versions for the same match are pruned, and corrupt caches are removed for rebuilding on retry. Deleting this app-owned cache directory is safe; originals are never changed. Cached estimates still have to transfer to the browser when a match is selected.

## Implementation and checks

`src/server.mjs` serves only the app assets and read-only match endpoints on loopback. It streams compact frame batches from an app-owned derived cache without changing source data. The browser retains one selected match in memory; switching matches aborts the previous request. No runtime dependencies or CDN assets are used.

```bash
npm test
```

Motion tests cover known velocities, stationary jitter, gaps, invalid timestamps, period/detection transitions, jumps, implausible speeds, duplicate IDs, tuple alignment, disk reuse, concurrent builds and source-change invalidation. Tests also cover indicator deduplication, passing denominators, negative EPV, missing coverage, run subtypes, defending-team attribution, phase-boundary samples, and season position-group separation. Tests cover missing/zero coordinates, clocks, seeking and interpolation boundaries, score reconstruction and backward seeking, kit colors, all 20 final scores, allowed server routes, and streaming a complete real match with both halves. Tests read the existing data and do not modify it.

Data: SkillCorner Open Data, in partnership with PySport. See the repository README and LICENSE for attribution and licensing.
