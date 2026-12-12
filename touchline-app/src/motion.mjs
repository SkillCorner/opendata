import { F } from '../public/replay-core.js';

// Heuristics for a cautious visualization, not validated performance measurements.
// Bump the version whenever the estimator or compact motion layout changes.
export const MOTION_VERSION = 1;
export const MOTION_RULES = Object.freeze({ fps: 10, halfWindow: 5, minEachSide: 3,
  maxStepSpeed: 15, maxFitSpeed: 12.5, maxResidual: .35, pitchMargin: 10 });

export function addEstimatedMotion(frames, metadata = {}) {
  const stats = { version: MOTION_VERSION, units: 'm/s', windowSeconds: 1, samples: 0, estimates: 0 };
  const tracks = new Map();
  const maxX = (metadata.pitch_length || 105) / 2 + MOTION_RULES.pitchMargin;
  const maxY = (metadata.pitch_width || 68) / 2 + MOTION_RULES.pitchMargin;
  function finish(track) {
    const samples = track.samples;
    for (let center = MOTION_RULES.minEachSide; center < samples.length - MOTION_RULES.minEachSide; center++) {
      const lo = Math.max(0, center - MOTION_RULES.halfWindow), hi = Math.min(samples.length - 1, center + MOTION_RULES.halfWindow);
      const origin = samples[center], n = hi - lo + 1;
      let sumT = 0, sumTT = 0, sumX = 0, sumY = 0, sumTX = 0, sumTY = 0;
      for (let j = lo; j <= hi; j++) {
        const sample = samples[j], t = sample.time - origin.time;
        sumT += t; sumTT += t * t; sumX += sample.x; sumY += sample.y;
        sumTX += t * sample.x; sumTY += t * sample.y;
      }
      const denominator = sumTT - sumT * sumT / n;
      if (!(denominator > 0)) continue;
      const vx = (sumTX - sumT * sumX / n) / denominator, vy = (sumTY - sumT * sumY / n) / denominator;
      if (!Number.isFinite(vx) || !Number.isFinite(vy) || Math.hypot(vx, vy) > MOTION_RULES.maxFitSpeed) continue;
      const x0 = (sumX - vx * sumT) / n, y0 = (sumY - vy * sumT) / n;
      let squaredError = 0;
      for (let j = lo; j <= hi; j++) {
        const sample = samples[j], t = sample.time - origin.time;
        squaredError += (sample.x - x0 - vx * t) ** 2 + (sample.y - y0 - vy * t) ** 2;
      }
      if (Math.sqrt(squaredError / n) > MOTION_RULES.maxResidual) continue;
      // Two values per player, aligned with the frame's four-value player tuples.
      frames[origin.index][F.MOTION][origin.offset / 2] = Math.round(vx * 1000) / 1000;
      frames[origin.index][F.MOTION][origin.offset / 2 + 1] = Math.round(vy * 1000) / 1000;
      stats.estimates++;
    }
  }
  for (let index = 0; index < frames.length; index++) {
    const frame = frames[index], list = frame[F.PLAYERS];
    frame[F.MOTION] = Array(list.length / 2).fill(null);
    const ids = new Set(), duplicates = new Set();
    for (let offset = 0; offset < list.length; offset += 4) {
      if (ids.has(list[offset])) duplicates.add(list[offset]);
      ids.add(list[offset]);
    }
    for (const [id, track] of tracks) if (!ids.has(id)) { finish(track); tracks.delete(id); }
    for (let offset = 0; offset < list.length; offset += 4) {
      stats.samples++;
      const id = list[offset], x = list[offset + 1], y = list[offset + 2], detected = list[offset + 3];
      let track = tracks.get(id);
      const valid = !duplicates.has(id) && Number.isFinite(id) && Number.isFinite(x) && Number.isFinite(y)
        && Math.abs(x) <= maxX && Math.abs(y) <= maxY && Number.isFinite(frame[F.CLOCK]) && Number.isFinite(frame[F.FRAME]);
      if (!valid) { if (track) finish(track); tracks.delete(id); continue; }
      const last = track?.samples.at(-1), dt = last ? frame[F.CLOCK] - last.time : 0;
      const continuous = last && track.period === frame[F.PERIOD] && track.detected === detected
        && frame[F.FRAME] - last.frame === 1 && Math.abs(dt - .1) < .015
        && Math.hypot(x - last.x, y - last.y) / dt <= MOTION_RULES.maxStepSpeed;
      if (!continuous) {
        if (track) finish(track);
        track = { period: frame[F.PERIOD], detected, samples: [] }; tracks.set(id, track);
      }
      track.samples.push({ index, offset, x, y, time: frame[F.CLOCK], frame: frame[F.FRAME] });
    }
  }
  for (const track of tracks.values()) finish(track);
  return stats;
}
