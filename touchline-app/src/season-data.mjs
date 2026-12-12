import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { csvRecords } from './score-timeline.mjs';
export const SEASON_METRICS = [
  ['physical', 'count_match', 'Match count', 'Source coverage'],
  ['physical', 'psv99', 'PSV99 · km/h', 'Supplied 99th-percentile peak-speed measure'],
  ['physical', 'total_distance_full_all', 'Distance · m', 'Supplied physical aggregate'],
  ['physical', 'hsr_distance_full_all', 'High-speed running distance · m', 'Supplied physical aggregate'],
  ['physical', 'sprint_distance_full_all', 'Sprint distance · m', 'Supplied physical aggregate'],
  ['physical', 'sprint_count_full_all', 'Sprint count', 'Supplied physical aggregate'],
  ['physical', 'highaccel_count_full_all', 'High accelerations', 'Supplied physical aggregate'],
  ['physical', 'highdecel_count_full_all', 'High decelerations', 'Supplied physical aggregate'],
  ['passing', 'performance_included_count', 'Included performances', 'Source coverage'],
  ['passing', 'pass_pct_completed', 'Pass completion · %', 'Known pass outcomes'],
  ['passing', 'pass_count_attempted_p30tip', 'Pass attempts', 'Per 30 minutes in possession'],
  ['passing', 'pass_count_linebreak_completed_p30tip', 'Completed line-breaking passes', 'Per 30 minutes in possession'],
  ['passing', 'pass_count_dangerous_completed_p30tip', 'Completed dangerous passes', 'Per 30 minutes in possession'],
  ['passing', 'pass_avgdistance', 'Average pass distance · m', 'Source average'],
  ['obr', 'performance_included_count', 'Included performances', 'Source coverage'],
  ['obr', 'offballrun_count_p30tip', 'Off-ball runs', 'Per 30 minutes in possession'],
  ['obr', 'behindrun_count_p30tip', 'Runs in behind', 'Per 30 minutes in possession'],
  ['obr', 'overlaprun_count_p30tip', 'Overlaps', 'Per 30 minutes in possession'],
  ['obr', 'underlaprun_count_p30tip', 'Underlaps', 'Per 30 minutes in possession'],
  ['obr', 'offballrun_count_dangerous_p30tip', 'Dangerous runs', 'Per 30 minutes in possession'],
].map(([source, field, label, note]) => ({ source, field, label, note, key: `${source}:${field}` }));
const cache = new Map();
export function selectSeasonPlayers(datasets, metadata) {
  const squad = new Map(metadata.players.map(player => [`${player.team_id}:${player.id}`, player]));
  const entries = new Map();
  for (const [source, rows] of Object.entries(datasets)) for (const row of rows) {
    const player = squad.get(`${row.team_id}:${row.player_id}`);
    if (!player) continue;
    // Position groups are separate source aggregates, never add/average them together.
    const key = `${row.team_id}:${row.player_id}:${row.position_group}`;
    if (!entries.has(key)) entries.set(key, { key, playerId: player.id, teamId: player.team_id, name: `${player.first_name} ${player.last_name}`, position: row.position_group, values: {} });
    const entry = entries.get(key);
    for (const metric of SEASON_METRICS.filter(metric => metric.source === source)) {
      const raw = row[metric.field];
      entry.values[metric.key] = raw !== undefined && raw.trim() !== '' && Number.isFinite(Number(raw)) ? Number(raw) : null;
    }
  }
  return { metrics: SEASON_METRICS, players: [...entries.values()].sort((a, b) => a.name.localeCompare(b.name) || a.position.localeCompare(b.position)) };
}
export async function loadSeasonComparison(data, metadata) {
  if (!cache.has(data)) cache.set(data, Promise.all(['physical', 'passing', 'obr'].map(async source => [source, [...csvRecords(await readFile(path.join(data, 'aggregates', `aus1league_${source}aggregates_20242025.csv`), 'utf8'))]])).then(Object.fromEntries).catch(error => { cache.delete(data); throw error; }));
  return selectSeasonPlayers(await cache.get(data), metadata);
}
