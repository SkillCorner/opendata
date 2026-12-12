import test from 'node:test';
import assert from 'node:assert/strict';
import { adjacentEvent, eventLeadInFrame, compactFrame } from '../public/replay-core.js';

const tracking = (frame, period = 1, hasPlayers = true) => compactFrame({ frame, period,
  player_data: hasPlayers ? [{ player_id: 1, x: 0, y: 0, is_detected: false }] : [] });

const events = [
  { frame: 300, kind: 'red' },
  { frame: 100, kind: 'goal' },
  { frame: 200, kind: 'yellow' },
  { frame: 200, kind: 'yellow' },
];

test('event lead-in starts ten seconds early, clamped to the current half', () => {
  const frames = [[10, 1], [200, 1], [300, 1], [400, 1], [1000, 2], [1050, 2], [1200, 2], [1300, 2]].map(([frame, period]) => tracking(frame, period));
  assert.equal(eventLeadInFrame(frames, 400), 300);
  assert.equal(eventLeadInFrame(frames, 50), 10);
  assert.equal(eventLeadInFrame(frames, 1050), 1000);
  assert.equal(eventLeadInFrame(frames, 1300), 1200);
});

test('lead-in skips absent frames and timestamped records without player positions', () => {
  const frames = [tracking(10), tracking(99), tracking(100, 1, false), tracking(101, 1, false), tracking(150), tracking(200)];
  assert.equal(eventLeadInFrame(frames, 200), 150);
  assert.equal(eventLeadInFrame(frames, 210), 150);
});

test('lead-in can resume after an event and reports when no later tracking exists', () => {
  const frames = [tracking(10), tracking(100, 1, false), tracking(200, 1, false), tracking(250)];
  assert.equal(eventLeadInFrame(frames, 200), 250);
  assert.equal(eventLeadInFrame(frames.slice(0, -1), 200), null);
  assert.equal(eventLeadInFrame([], 200), null);
});

test('event navigation seeks the nearest event and skips simultaneous events at the current frame', () => {
  assert.equal(adjacentEvent(events, 199.5, 1).frame, 200);
  assert.equal(adjacentEvent(events, 200.5, -1).frame, 200);
  assert.equal(adjacentEvent(events, 200, -1).frame, 100);
  assert.equal(adjacentEvent(events, 200, 1).frame, 300);
});

test('event navigation stops at boundaries and handles empty selections', () => {
  assert.equal(adjacentEvent(events, 100, -1), null);
  assert.equal(adjacentEvent(events, 300, 1), null);
  assert.equal(adjacentEvent([], 150, 1), null);
  assert.equal(adjacentEvent([], 150, -1), null);
});

test('navigation accepts a filtered selection and future event types without special cases', () => {
  const selected = events.filter(event => event.kind !== 'yellow');
  assert.equal(adjacentEvent(selected, 150, 1).frame, 300);
  assert.equal(adjacentEvent(selected, 250, -1).frame, 100);
  selected.push({ frame: 250, kind: 'shot' });
  assert.equal(adjacentEvent(selected, 150, 1).kind, 'shot');
});
