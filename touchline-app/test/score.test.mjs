import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { buildScoreTimeline, csvRecords, loadScoreTimeline } from '../src/score-timeline.mjs';
import { loadConfig } from '../src/config.mjs';
import { scoreAt, kitColors, goalMarkers } from '../public/replay-core.js';

test('CSV parsing preserves quoted names, commas, escaped quotes, and line breaks', () => {
  assert.deepEqual([...csvRecords('id,name\r\n1,"Smith, A"\r\n2,"A ""B""\nC"\r\n')], [
    { id: '1', name: 'Smith, A' }, { id: '2', name: 'A "B"\nC' },
  ]);
});

test('score changes align to goal sequences, not assist flags or restart times, and rewind correctly', () => {
  const metadata = { home_team: { id: 1 }, away_team: { id: 2 }, match_periods: [{ start_frame: 10 }], home_team_score: 1, away_team_score: 1 };
  const base = { period: '1', team_id: '1', team_score: '0', opponent_team_score: '0' };
  const events = [
    { ...base, frame_start: '10' },
    { ...base, frame_start: '80', lead_to_goal: 'True' },
    { ...base, frame_start: '100', frame_end: '105', event_type: 'player_possession', game_interruption_after: 'goal_for', phase_index: '1' },
    { ...base, frame_start: '800', team_score: '1' },
    // Some records already contain the new score on the scoring possession.
    { ...base, frame_start: '1000', frame_end: '1000', team_id: '2', team_score: '1', opponent_team_score: '1', event_type: 'player_possession', game_interruption_after: 'goal_for', phase_index: '2' },
  ];
  const phases = [{ index: '1', frame_end: '115', period: '1' }, { index: '2', frame_end: '1011', period: '1' }];
  const result = buildScoreTimeline(events, phases, metadata);
  assert.equal(result.matchesFinalScore, true);
  assert.equal(result.timeline.length, 3);
  assert.equal(scoreAt(result.timeline, 114).home, 0);
  assert.equal(scoreAt(result.timeline, 115).home, 1);
  assert.equal(scoreAt(result.timeline, 1005).away, 0);
  assert.equal(scoreAt(result.timeline, 1011).away, 1);
  assert.equal(scoreAt(result.timeline, 10).home, 0);
});

test('authoritative score determines the scoring side; missing goal markers use the recorded score time', () => {
  const metadata = { home_team: { id: 1 }, away_team: { id: 2 }, match_periods: [{ start_frame: 0 }], home_team_score: 2, away_team_score: 0 };
  const events = [
    { frame_start: '50', frame_end: '55', period: '1', team_id: '1', team_score: '0', opponent_team_score: '0', event_type: 'player_possession', game_interruption_after: 'goal_against' },
    { frame_start: '100', period: '1', team_id: '2', team_score: '0', opponent_team_score: '1' },
    { frame_start: '500', period: '1', team_id: '2', team_score: '0', opponent_team_score: '2' },
  ];
  const { timeline } = buildScoreTimeline(events, [], metadata);
  assert.equal(timeline[1].team, 'home');
  assert.equal(timeline[1].frame, 55);
  assert.equal(timeline[2].frame, 500);
  assert.equal(timeline[2].timing, 'score_observation');
});

test('match kit colors and numbers are preserved with contrasting outlines and missing-color fallbacks', () => {
  const dark = kitColors({ jersey_color: '#000000', number_color: '#ffffff' }, '#f2be7d');
  assert.equal(dark.jersey, '#000000');
  assert.equal(dark.number, '#ffffff');
  assert.equal(dark.outline, '#dce6da');
  assert.equal(kitColors(null, '#f2be7d').jersey, '#f2be7d');
  assert.equal(kitColors({ jersey_color: '#ffffff' }, '#f2be7d').number, '#151b17');
});

test('goal markers use source-frame positions and match clocks across half-time offsets', () => {
  const frames = [[100, 1, 0], [200, 1, 10], [1000, 2, 2700], [1100, 2, 2710]];
  const markers = goalMarkers([
    { frame: 100, home: 0, away: 0 },
    { frame: 200, home: 1, away: 0, team: 'home', timing: 'goal_phase' },
    { frame: 1000, home: 1, away: 1, team: 'away', timing: 'score_observation' },
  ], frames);
  assert.equal(markers.length, 2);
  assert.equal(markers[0].position, .1);
  assert.equal(markers[1].position, .9);
  assert.equal(markers[1].clock, 2700);
  assert.equal(markers[1].timing, 'score_observation');
  assert.deepEqual(goalMarkers([], []), []);
});

test('all 20 score timelines match final metadata (except known upstream v3 gap) and stay within tracking periods', async () => {
  const { dataDir } = loadConfig();
  const matches = JSON.parse(await readFile(path.join(dataDir, 'matches.json'), 'utf8'));
  let fallbackCount = 0;
  for (const match of matches) {
    const directory = path.join(dataDir, 'matches', String(match.id));
    const metadata = JSON.parse(await readFile(path.join(directory, `${match.id}_match.json`), 'utf8'));
    const result = await loadScoreTimeline(directory, match.id, metadata);
    // Upstream dynamic events v3 for 1899585 omits Auckland's 70' goal (ends at 1-1 vs 2-1 in metadata).
    assert.equal(result.matchesFinalScore, match.id !== 1899585, `Match ${match.id}`);
    const first = metadata.match_periods[0].start_frame, last = metadata.match_periods.at(-1).end_frame;
    assert.deepEqual([scoreAt(result.timeline, first).home, scoreAt(result.timeline, first).away], [0, 0]);
    for (const [i, score] of result.timeline.entries()) {
      assert.ok(score.frame >= first && score.frame <= last, `Goal within match ${match.id}`);
      if (i) assert.ok(score.frame > result.timeline[i - 1].frame);
      if (score.timing === 'score_observation') fallbackCount++;
    }
  }
  assert.equal(fallbackCount, 2);
});
