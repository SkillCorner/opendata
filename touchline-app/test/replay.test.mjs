import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createReplayServer } from '../src/server.mjs';
import { compactFrame, parseClock, frameIndexAt, interpolationAmount, formatClock, F } from '../public/replay-core.js';

test('tracking preserves valid zero coordinates, drops missing positions, and skips pre-match frames', () => {
  assert.equal(compactFrame({ frame: 0, period: null }), null);
  const frame = compactFrame({ frame: 10, period: 1, timestamp: '00:00:00.00', ball_data: { x: 0, y: 0 },
    player_data: [{ player_id: 1, x: 0, y: 0, is_detected: true }, { player_id: 2, x: null, y: 0 }] });
  assert.equal(frame[F.CLOCK], 0);
  assert.equal(frame[F.BX], 0);
  assert.equal(frame[F.BZ], null);
  assert.deepEqual(frame[F.PLAYERS], [1, 0, 0, 1]);
});

test('match clock handles stoppage time and missing timestamps', () => {
  assert.equal(parseClock('01:37:10.00'), 5830);
  assert.equal(parseClock(null), null);
  assert.equal(formatClock(5830), '97:10');
  assert.equal(formatClock(59.99, true), '01:00.0');
});

test('seeking respects source frames and interpolation stops at gaps and half-time', () => {
  const frames = [[10, 1], [11, 1], [20, 1], [21, 2]];
  assert.equal(frameIndexAt(frames, 0), 0);
  assert.equal(frameIndexAt(frames, 10.5), 0);
  assert.equal(frameIndexAt(frames, 19), 1);
  assert.equal(frameIndexAt(frames, 99), 3);
  assert.equal(interpolationAmount(frames[0], frames[1], 10.5), .5);
  assert.equal(interpolationAmount(frames[1], frames[2], 15), 0);
  assert.equal(interpolationAmount(frames[2], frames[3], 20.5), 0);
});

test('local server lists matches and streams an entire real match with both halves', async t => {
  const server = await createReplayServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const page = await fetch(base);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Touchline/);
  assert.match(html, /id="theme-toggle"/);
  const css = await (await fetch(`${base}/style.css`)).text();
  assert.match(css, /:root\[data-theme="light"\]/);
  const matches = await (await fetch(`${base}/api/matches`)).json();
  assert.equal(matches.length, 20);
  assert.equal((await fetch(`${base}/api/matches/999/metadata`)).status, 404);
  assert.equal((await fetch(`${base}/src/server.mjs`)).status, 404);
  assert.equal((await fetch(`${base}/.env`)).status, 404);
  const metadata = await (await fetch(`${base}/api/matches/1874553/metadata`)).json();
  assert.equal(metadata.id, 1874553);
  assert.equal(metadata.replay_score.matchesFinalScore, true);
  assert.equal(metadata.replay_score.timeline.at(-1).home, 2);
  assert.equal(metadata.replay_score.timeline.at(-1).away, 3);
  assert.equal(metadata.replay_score.timeline[4].scorer, 'Zach Clough');
  assert.equal(metadata.replay_cards.length, 2);
  assert.ok(metadata.replay_analytics.bins.length > 100);
  assert.equal(metadata.replay_analytics.version, 2);
  assert.equal(metadata.replay_motion.version, 1);
  assert.equal(metadata.replay_analytics.availability.passCompletion, true);
  assert.ok(metadata.replay_analytics.bins.some(bin => bin.width.some(Number.isFinite)));
  assert.ok(metadata.replay_season.players.length > 10);
  assert.ok(metadata.replay_season.players.every(player => metadata.players.some(p => p.id === player.playerId && p.team_id === player.teamId)));
  assert.equal((await fetch(`${base}/indicators.js`)).status, 200);
  assert.equal((await fetch(`${base}/season.js`)).status, 200);
  assert.equal((await fetch(`${base}/analytics.js`)).status, 200);
  const response = await fetch(`${base}/api/matches/1874553/tracking`);
  assert.equal(response.status, 200);
  const batches = (await response.text()).trim().split('\n').map(JSON.parse);
  const frames = batches.flatMap(batch => batch.frames);
  assert.equal(batches.at(-1).done, true);
  assert.equal(batches.at(-1).count, frames.length);
  assert.ok(batches.at(-1).motion.estimates > 0);
  assert.equal(batches.at(-1).motion.units, 'm/s');
  assert.ok(frames.some(frame => frame[F.MOTION].some(Number.isFinite)));
  assert.ok(frames.every(frame => frame[F.MOTION].length === frame[F.PLAYERS].length / 2));
  assert.ok(frames.length > 50000);
  assert.equal(frames[0][F.FRAME], metadata.match_periods[0].start_frame);
  assert.equal(frames.at(-1)[F.FRAME], metadata.match_periods.at(-1).end_frame);
  assert.deepEqual([...new Set(frames.map(f => f[F.PERIOD]))], [1, 2]);
  assert.ok(frames.every((f, i) => !i || f[F.FRAME] > frames[i - 1][F.FRAME]));
  assert.ok(frames.some(f => f[F.BX] !== null && f[F.PLAYERS].length === 88));

  const cached = await fetch(`${base}/api/matches/1874553/tracking`);
  assert.equal(cached.headers.get('X-Replay-Cache'), 'hit');
  await cached.body.cancel();

  // Switching matches must be able to cancel a transfer without blocking new requests.
  const cancelled = new AbortController();
  const partial = await fetch(`${base}/api/matches/1925299/tracking`, { signal: cancelled.signal });
  await partial.body.getReader().read();
  cancelled.abort();
  const nextMatch = await fetch(`${base}/api/matches/1925299/metadata`);
  assert.equal(nextMatch.status, 200);
  assert.equal((await nextMatch.json()).id, 1925299);
});
