import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAnalytics } from '../src/insights.mjs';
import { selectSeasonPlayers } from '../src/season-data.mjs';
import { INDICATORS } from '../public/indicators.js';
const metadata = { home_team: { id: 1 }, away_team: { id: 2 }, match_periods: [{ period: 1, start_frame: 0, end_frame: 600 }, { period: 2, start_frame: 1000, end_frame: 1600 }] };
const event = (id, type, extra = {}) => ({ event_id: id, frame_start: '10', frame_end: '20', period: '1', team_id: '1', player_id: '10', event_type: type, ...extra });

test('indicator catalog has unique keys and explicit definitions', () => {
  assert.equal(new Set(INDICATORS.map(m => m.key)).size, INDICATORS.length);
  assert.ok(INDICATORS.every(m => m.label && m.group && m.description && m.unit));
});

test('passing indicators separate attempts from options, ignore duplicate events, and preserve negative values', () => {
  const pass = event('1', 'player_possession', { end_type: 'pass', pass_outcome: 'successful', pass_distance: '10', pass_epv_total: '-0.1', possession_epv_total: '0', furthest_line_break: 'last' });
  const result = buildAnalytics([pass, pass,
    event('2', 'player_possession', { end_type: 'pass', pass_outcome: 'unsuccessful', pass_distance: '30', pass_epv_total: '0.04' }),
    event('3', 'passing_option', { xpass_completion: '0.8', xthreat: '0.2', dangerous: 'False' }),
    event('4', 'passing_option', { xpass_completion: '1', xthreat: '0.3', dangerous: 'True' }),
  ], [], metadata);
  const b = result.bins[0];
  assert.deepEqual(b.passes, [2, 0]);
  assert.deepEqual(b.completedPasses, [1, 0]);
  assert.deepEqual(b.passCompletion, [50, null]);
  assert.deepEqual(b.passDistance, [20, null]);
  assert.deepEqual(b.xpass, [90, null]);
  assert.deepEqual(b.lineBreaks, [1, 0]);
  assert.deepEqual(b.dangerousOptions, [1, 0]);
  assert.ok(Math.abs(b.passEpv[0] + .06) < 1e-10);
  assert.deepEqual(b.epv, [0, null]);
  assert.deepEqual(result.bins[1].passCompletion, [null, null]);
  assert.deepEqual(result.bins[1].passes, [0, 0]);
});

test('run subtypes, pressure, defending team attribution, and missing coverage remain distinct', () => {
  const { bins, availability } = buildAnalytics([
    event('1', 'off_ball_run', { event_subtype: 'overlap', distance_covered: '12', received: 'False', separation_gain: '-2' }),
    event('2', 'off_ball_run', { event_subtype: 'behind', distance_covered: '20', received: 'True' }),
    event('3', 'player_possession', { overall_pressure_start_id: '5' }),
    event('4', 'player_possession', { overall_pressure_start_id: '1' }),
    event('5', 'on_ball_engagement', { team_id: '2', event_subtype: 'counter_press', force_backward: 'True' }),
  ], [], metadata);
  assert.deepEqual(bins[0].runs, [2, 0]);
  assert.deepEqual(bins[0].run_overlap, [1, 0]);
  assert.deepEqual(bins[0].run_underlap, [0, 0]);
  assert.deepEqual(bins[0].receivedRuns, [1, 0]);
  assert.deepEqual(bins[0].runDistance, [16, null]);
  assert.deepEqual(bins[0].separation, [-2, null]);
  assert.deepEqual(bins[0].pressureStart, [3, null]);
  assert.deepEqual(bins[0].forceBackward, [0, 1]);
  assert.deepEqual(bins[0].engagement_counter_press, [0, 1]);
  assert.equal(availability.pressureEnd, false);
  assert.deepEqual(bins[0].pressureEnd, [null, null]);
});

test('team shape is sampled at boundaries, maps defending side correctly, and does not fill gaps', () => {
  const phase = { frame_start: '50', frame_end: '600', period: '1', team_in_possession_id: '2',
    team_in_possession_width_start: '40', team_in_possession_width_end: '50',
    team_out_of_possession_width_start: '30', team_out_of_possession_width_end: '35' };
  const { bins, availability } = buildAnalytics([], [phase], metadata);
  assert.deepEqual(bins[0].width, [30, 40]);
  assert.deepEqual(bins[1].width, [35, 50]);
  assert.deepEqual(bins[2].width, [null, null]);
  assert.equal(availability.length, false);
  assert.ok(bins.every(bin => bin.end <= 600 || bin.start >= 1000));
});

test('season comparisons keep team and position groups separate and retain missing measurements', () => {
  const rows = [
    { player_id: '10', team_id: '1', position_group: 'Full Back', count_match: '12', sprint_count_full_all: '0' },
    { player_id: '10', team_id: '1', position_group: 'Midfield', count_match: '3', sprint_count_full_all: '' },
    { player_id: '10', team_id: '9', position_group: 'Full Back', count_match: '5' },
  ];
  const data = selectSeasonPlayers({ physical: rows }, { ...metadata, players: [{ id: 10, team_id: 1, first_name: 'Test', last_name: 'Player' }] });
  assert.equal(data.players.length, 2);
  const fullBack = data.players.find(p => p.position === 'Full Back');
  assert.equal(fullBack.values['physical:count_match'], 12);
  assert.equal(fullBack.values['physical:sprint_count_full_all'], 0);
  assert.equal(data.players.find(p => p.position === 'Midfield').values['physical:sprint_count_full_all'], null);
});
