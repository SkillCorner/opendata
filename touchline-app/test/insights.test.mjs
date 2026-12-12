import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { buildAnalytics, enrichReport, loadInsights } from '../src/insights.mjs';
import { loadConfig } from '../src/config.mjs';
import { cardMarkers } from '../public/replay-core.js';

const metadata = { home_team: { id: 1 }, away_team: { id: 2 }, date_time: '2024-11-23T00:00:00Z',
  match_periods: [{ period: 1, start_frame: 100, end_frame: 700 }, { period: 2, start_frame: 2000, end_frame: 2600 }] };

test('30-second panels preserve missing values, use peak option threat, and keep half-time empty', () => {
  const events = [
    { frame_start: '110', frame_end: '111', period: '1', team_id: '1', event_type: 'passing_option', xthreat: '0.1' },
    { frame_start: '120', frame_end: '121', period: '1', team_id: '1', event_type: 'passing_option', xthreat: '0.3' },
    { frame_start: '120', frame_end: '121', period: '1', team_id: '1', event_type: 'off_ball_run' },
    { frame_start: '140', frame_end: '142', period: '1', team_id: '2', event_type: 'on_ball_engagement' },
    { frame_start: '405', frame_end: '410', period: '1', team_id: '1', player_id: '1', event_type: 'player_possession', possession_epv_total: '0', end_type: 'shot' },
    { frame_start: '2100', frame_end: '2110', period: '2', team_id: '2', event_type: 'off_ball_run' },
  ];
  const result = buildAnalytics(events, [], metadata);
  assert.equal(result.bins.length, 4);
  assert.deepEqual(result.bins[0].threat, [.3, null]);
  assert.deepEqual(result.bins[0].epv, [null, null]);
  assert.deepEqual(result.bins[1].epv, [0, null]);
  assert.deepEqual(result.bins[0].engagements, [0, 1]);
  assert.deepEqual(result.bins[2].runs, [0, 1]);
  assert.equal(result.hasEpv, true);
  assert.equal(buildAnalytics(events.filter(e => e.event_type !== 'player_possession'), [], metadata).hasEpv, false);
  assert.ok(result.bins.every(b => b.end <= 700 || b.start >= 2000));
});

test('card minutes map only within the correct half and retain uncertainty and red-card types', () => {
  const frames = [[100, 1, 2640], [200, 1, 2700], [300, 1, 2760], [2000, 2, 2700], [2100, 2, 2760], [2500, 2, 5400]];
  const cards = cardMarkers([{ kind: 'yellow', minute: '45', period: 1 }, { kind: 'red', minute: '46', period: 2 }, { kind: 'yellow', minute: '90', period: 2 }], frames);
  assert.equal(cards[0].frame, 200);
  assert.equal(cards[1].frame, 2100);
  assert.equal(cards[1].kind, 'red');
  assert.match(cards[2].timingNote, /added-time offset unspecified/);
  assert.deepEqual(cardMarkers([], []), []);
});

test('report enrichment validates fixture identity and handles own-goal attribution', () => {
  const score = { timeline: [{ frame: 0, home: 0, away: 0 }, { frame: 400, home: 1, away: 0, team: 'home' }] };
  const report = { date: '2024-11-23', homeTeamId: 1, awayTeamId: 2, sourceUrl: 'https://www.ultimatealeague.com/',
    events: [{ type: 'Own Goal', teamId: 2, name: 'Defender', playerId: 22, minute: '7' }, { type: 'Red Card', teamId: 2, name: 'Defender', minute: '60' }] };
  const result = enrichReport(score, metadata, report);
  assert.equal(result.score.timeline[1].scorer, 'Defender');
  assert.equal(result.score.timeline[1].ownGoal, true);
  assert.equal(result.cards[0].kind, 'red');
  assert.equal(enrichReport(score, metadata, { ...report, date: '2025-01-01' }).source, null);
});

test('all cached fixtures have validated goal identities, card provenance, and expected EPV coverage', async () => {
  const { dataDir } = loadConfig();
  const directory = path.join(dataDir, 'matches');
  const matches = JSON.parse(await readFile(path.join(dataDir, 'matches.json'), 'utf8'));
  let goals = 0, cards = 0, staff = 0, red = 0, epvMatches = 0;
  for (const match of matches) {
    const folder = path.join(directory, String(match.id));
    const meta = JSON.parse(await readFile(path.join(folder, `${match.id}_match.json`), 'utf8'));
    const insights = await loadInsights(folder, match.id, meta);
    // Upstream dynamic events v3 for 1899585 omits Auckland's 70' goal, so score coverage is incomplete and goal identities are not joined.
    const completeScore = match.id !== 1899585;
    assert.equal(insights.score.matchesFinalScore, completeScore);
    assert.match(insights.source.url, /^https:\/\/www\.ultimatealeague\.com\/match\//);
    for (const goal of insights.score.timeline.filter(e => e.team)) {
      if (completeScore) {
        assert.ok(goal.scorer, `Scorer for match ${match.id}`);
        assert.ok(meta.players.some(p => p.id === goal.playerId));
        goals++;
      } else {
        assert.equal(goal.scorer, undefined);
      }
    }
    for (const card of insights.cards) {
      assert.ok(card.staff || meta.players.some(p => p.id === card.playerId && p.team_id === card.teamId));
      assert.equal(card.precision, 'reported_minute');
      cards++; staff += Boolean(card.staff); red += card.kind === 'red';
    }
    epvMatches += insights.analytics.hasEpv;
  }
  assert.deepEqual({ goals, cards, staff, red, epvMatches }, { goals: 63, cards: 79, staff: 2, red: 0, epvMatches: 20 });
});
