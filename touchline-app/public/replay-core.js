// Compact frame: [source frame, period, match clock seconds, ball x/y/z,
// ball detected, possessing player, possession group, flat player tuples].
// Derived motion (when present): flat [vx, vy] in m/s, aligned to player tuples; null means unreliable.
// Player tuple: [player id, x, y, detected]. Coordinates stay in pitch metres.
export const F = Object.freeze({ FRAME: 0, PERIOD: 1, CLOCK: 2, BX: 3, BY: 4, BZ: 5, BD: 6, OWNER: 7, GROUP: 8, PLAYERS: 9, MOTION: 10 });

export function parseClock(timestamp) {
  if (typeof timestamp !== 'string') return null;
  const parts = timestamp.split(':').map(Number);
  if (parts.some(p => !Number.isFinite(p))) return null;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return null;
}

export function compactFrame(record) {
  if (!record.period || !Number.isFinite(record.frame)) return null;
  const ball = record.ball_data || {};
  const players = [];
  for (const p of record.player_data || []) {
    if (Number.isFinite(p.x) && Number.isFinite(p.y)) players.push(p.player_id, p.x, p.y, p.is_detected ? 1 : 0);
  }
  return [record.frame, record.period, parseClock(record.timestamp), ball.x ?? null, ball.y ?? null,
    ball.z ?? null, ball.is_detected ? 1 : 0, record.possession?.player_id ?? null,
    record.possession?.group ?? null, players];
}

export function frameIndexAt(frames, frameNumber) {
  let lo = 0, hi = frames.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (frames[mid][F.FRAME] <= frameNumber) lo = mid + 1;
    else hi = mid - 1;
  }
  return Math.max(0, hi);
}

export function formatClock(seconds, tenths = false) {
  if (!Number.isFinite(seconds)) return '—';
  const ticks = Math.max(0, Math.round(seconds * 10));
  const mins = Math.floor(ticks / 600);
  const secs = String(Math.floor(ticks / 10) % 60).padStart(2, '0');
  return `${String(mins).padStart(2, '0')}:${secs}${tenths ? `.${ticks % 10}` : ''}`;
}

export function interpolationAmount(a, b, sourceFrame) {
  if (!b || a[F.PERIOD] !== b[F.PERIOD]) return 0;
  const gap = b[F.FRAME] - a[F.FRAME];
  return gap > 0 && gap <= 2 ? Math.max(0, Math.min(1, (sourceFrame - a[F.FRAME]) / gap)) : 0;
}

export function scoreAt(timeline, frame) {
  let result = { home: 0, away: 0 };
  for (const score of timeline) {
    if (score.frame > frame) break;
    result = score;
  }
  return result;
}

export function kitColors(kit, fallback) {
  const valid = value => /^#[\da-f]{6}$/i.test(value || '');
  const jersey = valid(kit?.jersey_color) ? kit.jersey_color : fallback;
  const rgb = [1, 3, 5].map(i => parseInt(jersey.slice(i, i + 2), 16) / 255)
    .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  const light = .2126 * rgb[0] + .7152 * rgb[1] + .0722 * rgb[2] > .179;
  return { jersey, number: valid(kit?.number_color) ? kit.number_color : light ? '#151b17' : '#ffffff',
    outline: light ? '#14251b' : '#dce6da' };
}

export function goalMarkers(timeline, frames) {
  if (!frames.length) return [];
  const start = frames[0][F.FRAME], end = frames.at(-1)[F.FRAME];
  return timeline.filter(goal => goal.team && goal.frame >= start && goal.frame <= end).map(goal => {
    const sample = frames[frameIndexAt(frames, goal.frame)];
    return { ...goal, clock: sample[F.CLOCK], position: end > start ? (goal.frame - start) / (end - start) : 0 };
  });
}

// Navigation only needs a frame: callers decide which event types are enabled.
export function adjacentEvent(events, frame, direction) {
  let nearest = null;
  for (const event of events) {
    if (!Number.isFinite(event.frame) || (event.frame - frame) * direction <= 0) continue;
    if (!nearest || (event.frame - nearest.frame) * direction < 0) nearest = event;
  }
  return nearest;
}

export function eventLeadInFrame(frames, eventFrame) {
  if (!frames.length) return null;
  const period = frames[frameIndexAt(frames, eventFrame)][F.PERIOD];
  const start = frames.find(frame => frame[F.PERIOD] === period)[F.FRAME];
  // Source tracking is 10 fps. Avoid seeking into the half-time gap.
  const target = Math.max(start, eventFrame - 100);
  // Timestamped records can have no usable player positions. Find the first
  // actual tracking sample at/after the lead-in, even if it follows the event.
  for (let i = frameIndexAt(frames, target); i < frames.length; i++) {
    const sample = frames[i];
    if (sample[F.FRAME] >= target && sample[F.PLAYERS]?.length) return sample[F.FRAME];
  }
  return null;
}

export function cardMarkers(cards, frames) {
  if (!frames.length) return [];
  const start = frames[0][F.FRAME], end = frames.at(-1)[F.FRAME];
  return cards.flatMap(card => {
    const parts = card.minute.split('+').map(Number);
    const target = parts.reduce((a, b) => a + b, 0) * 60;
    let best = null, distance = Infinity;
    for (const sample of frames) {
      if (sample[F.PERIOD] !== card.period || sample[F.CLOCK] === null) continue;
      const delta = Math.abs(sample[F.CLOCK] - target);
      if (delta < distance) { best = sample; distance = delta; }
    }
    return best ? [{ ...card, frame: best[F.FRAME], position: end > start ? (best[F.FRAME] - start) / (end - start) : 0,
      timeLabel: `${card.minute}′`, timingNote: ['45', '90'].includes(card.minute) ? 'Reported minute; added-time offset unspecified' : 'Reported minute; approximate replay position' }] : [];
  });
}
