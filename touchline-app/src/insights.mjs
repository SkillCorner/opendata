import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { addIndicators, INDICATOR_FIELDS } from './indicator-data.mjs';
import { csvRecords, buildScoreTimeline } from './score-timeline.mjs';

const reports = JSON.parse(await readFile(new URL('../data/match-reports.json', import.meta.url), 'utf8'));
const fields = ['event_id', ...INDICATOR_FIELDS, 'frame_start', 'frame_end', 'period', 'team_id', 'team_score', 'opponent_team_score', 'event_type', 'event_subtype',
  'game_interruption_after', 'phase_index', 'end_type', 'player_name', 'player_id', 'possession_epv_total', 'xthreat'];

export function buildAnalytics(events, phases, metadata) {
  const bins = [];
  for (const period of metadata.match_periods) {
    for (let frame = period.start_frame; frame < period.end_frame; frame += 300) {
      bins.push({ start: frame, end: Math.min(frame + 300, period.end_frame), period: period.period,
        runs: [0, 0], engagements: [0, 0], shots: [0, 0], epv: [null, null], threat: [null, null] });
    }
  }
  const availability = addIndicators(bins, events, phases, metadata);
  return { version: 2, binSeconds: 30, bins, availability, hasEpv: bins.some(b => b.epv.some(v => v !== null)),
    phases: phases.map(p => ({ start: Number(p.frame_start), end: Number(p.frame_end), period: Number(p.period),
      team: Number(p.team_in_possession_id) === metadata.home_team.id ? 0 : 1,
      attack: p.team_in_possession_phase_type, defense: p.team_out_of_possession_phase_type })) };
}

export function enrichReport(score, metadata, report) {
  if (!report || report.homeTeamId !== metadata.home_team.id || report.awayTeamId !== metadata.away_team.id
    || report.date !== metadata.date_time.slice(0, 10)) return { score, cards: [], source: null };
  const goals = report.events.filter(e => ['Goal', 'Own Goal', 'Penalty'].includes(e.type));
  const changes = score.timeline.filter(e => e.team);
  if (goals.length === changes.length && goals.every((g, i) => {
    const scoringTeam = g.type === 'Own Goal' ? (g.teamId === metadata.home_team.id ? metadata.away_team.id : metadata.home_team.id) : g.teamId;
    return scoringTeam === metadata[`${changes[i].team}_team`].id;
  })) changes.forEach((goal, i) => Object.assign(goal, { scorer: goals[i].name, playerId: goals[i].playerId,
    ownGoal: goals[i].type === 'Own Goal', penalty: goals[i].type === 'Penalty', reportedMinute: goals[i].minute, sourceUrl: report.sourceUrl }));
  const cards = report.events.filter(e => e.type.includes('Card')).map(e => ({ ...e,
    kind: e.type === 'Yellow Card' ? 'yellow' : 'red', team: e.teamId === metadata.home_team.id ? 'home' : 'away',
    period: Number(e.minute.split('+')[0]) <= 45 ? 1 : 2, precision: 'reported_minute', sourceUrl: report.sourceUrl }));
  return { score, cards, source: { name: reports.provider, url: report.sourceUrl, license: reports.license, licenseUrl: reports.licenseUrl } };
}

export async function loadInsights(directory, id, metadata) {
  const [eventText, phaseText] = await Promise.all([
    readFile(path.join(directory, `${id}_dynamic_events.csv`), 'utf8'),
    readFile(path.join(directory, `${id}_phases_of_play.csv`), 'utf8'),
  ]);
  const events = Array.from(csvRecords(eventText), row => Object.fromEntries(fields.map(key => [key, row[key]])));
  const phases = [...csvRecords(phaseText)];
  const enriched = enrichReport(buildScoreTimeline(events, phases, metadata), metadata, reports.matches[id]);
  return { ...enriched, analytics: buildAnalytics(events, phases, metadata) };
}
