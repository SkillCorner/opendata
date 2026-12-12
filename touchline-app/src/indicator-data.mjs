import { INDICATORS } from '../public/indicators.js';
const number = value => value !== null && value !== undefined && String(value).trim() !== '' && Number.isFinite(Number(value)) ? Number(value) : null;
const metrics = INDICATORS.filter(metric => metric.type);
export const INDICATOR_FIELDS = [...new Set(metrics.flatMap(m => [m.field, m.where?.[0]]).filter(Boolean))];

export function addIndicators(bins, events, phases, metadata) {
  const specs = INDICATORS.filter(m => m.type || m.shape);
  const available = new Set();
  const scratch = bins.map(() => Object.fromEntries(specs.map(m => [m.key, [[], []]])));
  const byPeriod = new Map();
  for (let i = 0; i < bins.length; i++) {
    if (!byPeriod.has(bins[i].period)) byPeriod.set(bins[i].period, []);
    byPeriod.get(bins[i].period).push(i);
  }
  const binAt = (frame, period) => {
    const indices = byPeriod.get(Number(period));
    if (!indices?.length || !Number.isFinite(frame)) return -1;
    const offset = Math.floor((frame - bins[indices[0]].start) / 300);
    const index = indices[offset];
    return index !== undefined && frame < bins[index].end ? index : -1;
  };
  const seen = new Set();
  for (const event of events) {
    const side = Number(event.team_id) === metadata.home_team.id ? 0 : Number(event.team_id) === metadata.away_team.id ? 1 : -1;
    if (side < 0) continue;
    const key = event.event_id ? `id:${event.event_id}` : `${event.event_type}:${event.team_id}:${event.player_id}:${event.frame_start}:${event.frame_end}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const index = binAt(number(event.frame_start), event.period);
    if (index < 0) continue;
    for (const metric of metrics) {
      if (event.event_type !== metric.type) continue;
      // An explicit false/non-matching value establishes coverage; absent fields do not.
      const whereValue = metric.where ? event[metric.where[0]] : null;
      if (metric.mode === 'count' && (!metric.where || (whereValue !== undefined && whereValue !== null && whereValue !== ''))) available.add(metric.key);
      if (metric.where && !metric.where[1].includes(whereValue)) continue;
      let value;
      if (metric.mode === 'count') value = 1;
      else if (metric.mode === 'successRate') value = ['successful', 'unsuccessful', 'offside'].includes(event[metric.field]) ? (event[metric.field] === 'successful' ? 100 : 0) : null;
      else value = number(event[metric.field]);
      if (value === null) continue;
      available.add(metric.key);
      scratch[index][metric.key][side].push(metric.mode === 'percentMean' ? value * 100 : value);
    }
  }
  for (const phase of phases) {
    const possessionSide = Number(phase.team_in_possession_id) === metadata.home_team.id ? 0 : Number(phase.team_in_possession_id) === metadata.away_team.id ? 1 : -1;
    if (possessionSide < 0) continue;
    for (const endpoint of ['start', 'end']) {
      const frame = number(phase[`frame_${endpoint}`]);
      // End-of-half samples belong to the final bin of that half.
      let index = binAt(frame, phase.period);
      const final = byPeriod.get(Number(phase.period))?.at(-1);
      if (index < 0 && final !== undefined && frame === bins[final].end) index = final;
      if (index < 0) continue;
      for (const metric of specs.filter(m => m.shape)) {
        for (const [role, side] of [['in', possessionSide], ['out_of', 1 - possessionSide]]) {
          const value = number(phase[`team_${role}_possession_${metric.shape}_${endpoint}`]);
          if (value === null) continue;
          available.add(metric.key); scratch[index][metric.key][side].push(value);
        }
      }
    }
  }
  for (let i = 0; i < bins.length; i++) for (const metric of specs) {
    bins[i][metric.key] = scratch[i][metric.key].map(values => {
      if (!values.length) return metric.mode === 'count' && available.has(metric.key) ? 0 : null;
      if (metric.mode === 'max') return Math.max(...values);
      const sum = values.reduce((a, b) => a + b, 0);
      return ['count', 'sum'].includes(metric.mode) ? sum : sum / values.length;
    });
  }
  return Object.fromEntries(specs.map(m => [m.key, available.has(m.key)]));
}
