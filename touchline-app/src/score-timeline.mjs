import { readFile } from 'node:fs/promises';
import path from 'node:path';

// CSV reader supports quoted commas, escaped quotes, CRLF and embedded newlines.
export function* csvRecords(text) {
  let row = [], value = '', quoted = false, headers;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') { value += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && (c === ',' || c === '\n' || c === undefined)) {
      row.push(value.replace(/\r$/, '')); value = '';
      if (c !== ',') {
        if (!headers) headers = row;
        else if (row.length > 1) yield Object.fromEntries(headers.map((key, j) => [key, row[j] ?? '']));
        row = [];
      }
    } else value += c;
  }
}

export function buildScoreTimeline(events, phases, metadata) {
  const observations = [], markers = [];
  const phaseMap = new Map(phases.map(p => [String(p.index), p]));
  for (const row of events) {
    if (![String(metadata.home_team.id), String(metadata.away_team.id)].includes(String(row.team_id))) continue;
    const isHome = String(row.team_id) === String(metadata.home_team.id);
    const frame = Number(row.frame_start), period = Number(row.period);
    if (row.team_score !== '' && row.opponent_team_score !== '' && Number.isFinite(frame)) {
      const home = Number(isHome ? row.team_score : row.opponent_team_score);
      const away = Number(isHome ? row.opponent_team_score : row.team_score);
      if ([home, away].every(v => Number.isInteger(v) && v >= 0)) observations.push({ frame, period, home, away });
    }
    if (row.event_type === 'player_possession' && ['goal_for', 'goal_against'].includes(row.game_interruption_after)) {
      const phase = phaseMap.get(String(row.phase_index));
      const end = Number(row.frame_end);
      const phaseEnd = phase && Number(phase.frame_end);
      // The phase endpoint is a useful goal-sequence boundary, not an exact
      // measured goal-line crossing. Never infer goals from lead_to_goal alone.
      const usePhase = phase && Number(phase.period) === period && phaseEnd >= end;
      markers.push({ start: frame, frame: usePhase ? phaseEnd : end, period,
        timing: usePhase ? 'goal_phase' : 'goal_event' });
    }
  }
  observations.sort((a, b) => a.frame - b.frame);
  markers.sort((a, b) => a.start - b.start);
  const timeline = [{ frame: metadata.match_periods[0].start_frame, home: 0, away: 0, timing: 'kickoff' }];
  let previous = { frame: -1, home: 0, away: 0 };
  for (const observation of observations) {
    if (observation.home === previous.home && observation.away === previous.away) continue;
    const candidate = markers.filter(m => m.period === observation.period && m.start > previous.frame && m.start <= observation.frame).at(-1);
    const oneGoal = observation.home + observation.away === previous.home + previous.away + 1
      && observation.home >= previous.home && observation.away >= previous.away;
    const marker = oneGoal ? candidate : null;
    timeline.push({ frame: marker?.frame ?? observation.frame, home: observation.home, away: observation.away,
      period: observation.period, team: oneGoal ? (observation.home > previous.home ? 'home' : 'away') : null,
      timing: marker?.timing ?? 'score_observation', observedFrame: observation.frame });
    previous = observation;
  }
  timeline.sort((a, b) => a.frame - b.frame);
  const final = timeline.at(-1);
  return { timeline, matchesFinalScore: final.home === metadata.home_team_score && final.away === metadata.away_team_score };
}

export async function loadScoreTimeline(directory, id, metadata) {
  const [events, phases] = await Promise.all([
    readFile(path.join(directory, `${id}_dynamic_events.csv`), 'utf8'),
    readFile(path.join(directory, `${id}_phases_of_play.csv`), 'utf8'),
  ]);
  return buildScoreTimeline(csvRecords(events), [...csvRecords(phases)], metadata);
}
