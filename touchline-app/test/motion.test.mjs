import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { F } from '../public/replay-core.js';
import { addEstimatedMotion, MOTION_RULES } from '../src/motion.mjs';
import { getMotionReplay } from '../src/motion-cache.mjs';

const framesFor = (count = 31, vx = 3, vy = 4, detected = 1) => Array.from({ length: count }, (_, i) => [i, 1, i / 10, null, null, null, 0, null, null, [7, vx * i / 10, vy * i / 10, detected]]);
const motion = frame => frame[F.MOTION].slice(0, 2);

test('motion estimates use metres and match seconds, preserve direction and leave original positions unchanged', () => {
  const frames = framesFor(), original = frames.map(frame => [...frame[F.PLAYERS]]);
  const result = addEstimatedMotion(frames);
  assert.deepEqual(motion(frames[15]), [3, 4]);
  assert.equal(Math.hypot(...motion(frames[15])) * 3.6, 18);
  assert.equal(result.estimates, frames.length - 6);
  assert.deepEqual(motion(frames[0]), [null, null]);
  assert.deepEqual(frames.map(frame => frame[F.PLAYERS]), original);
  const stopped = framesFor(20, 0, 0, 0); addEstimatedMotion(stopped);
  assert.deepEqual(motion(stopped[10]), [0, 0]);
});

test('smoothing suppresses small tracking jitter without inventing motion for short segments', () => {
  const frames = framesFor(31, 0, 0);
  frames.forEach((frame, i) => { frame[F.PLAYERS][1] = i % 2 ? .05 : -.05; });
  addEstimatedMotion(frames);
  assert.ok(Math.hypot(...motion(frames[15])) < .1);
  const short = framesFor(6); addEstimatedMotion(short);
  assert.ok(short.every(frame => motion(frame).every(value => value === null)));
});

test('missing players, absent frames, periods, timestamps and detection transitions break the estimation window', () => {
  for (const change of [
    frames => { frames[15][F.PLAYERS] = []; },
    frames => { frames.splice(15, 1); },
    frames => { frames.slice(15).forEach(frame => { frame[F.PERIOD] = 2; }); },
    frames => { frames[15][F.CLOCK] = null; },
    frames => { frames[15][F.CLOCK] = frames[14][F.CLOCK]; },
    frames => { frames.slice(15).forEach(frame => { frame[F.PLAYERS][3] = 0; }); },
  ]) {
    const frames = framesFor(); change(frames); addEstimatedMotion(frames);
    const before = frames.find(frame => frame[F.FRAME] === 14);
    const after = frames.find(frame => frame[F.FRAME] === 16);
    assert.deepEqual(motion(before), [null, null]);
    assert.deepEqual(motion(after), [null, null]);
    assert.deepEqual(motion(frames[7]), [3, 4]);
  }
});

test('teleports, implausible speed, unreliable fits, duplicate IDs and invalid positions do not produce arrows', () => {
  const jump = framesFor(); jump[15][F.PLAYERS][1] += 20; addEstimatedMotion(jump);
  assert.deepEqual(motion(jump[15]), [null, null]);
  assert.deepEqual(motion(jump[14]), [null, null]);
  const fast = framesFor(20, 13, 0); addEstimatedMotion(fast);
  assert.ok(fast.every(frame => motion(frame)[0] === null));
  const jitter = framesFor(31, 0, 0); jitter.forEach((frame, i) => { frame[F.PLAYERS][1] = i % 2 ? .6 : -.6; }); addEstimatedMotion(jitter);
  assert.deepEqual(motion(jitter[15]), [null, null]);
  for (const bad of [NaN, Infinity, 10000]) {
    const frames = framesFor(); frames[15][F.PLAYERS][1] = bad; addEstimatedMotion(frames);
    assert.deepEqual(motion(frames[15]), [null, null]);
  }
  const duplicate = framesFor(); duplicate[15][F.PLAYERS].push(7, 0, 0, 1); addEstimatedMotion(duplicate);
  assert.ok(duplicate[15][F.MOTION].every(value => value === null));
});

test('player reordering keeps velocities aligned with each frame’s player tuples', () => {
  const frames = framesFor();
  frames.forEach((frame, i) => {
    const other = [8, -i / 10, 0, 0];
    frame[F.PLAYERS] = i % 2 ? [...other, ...frame[F.PLAYERS]] : [...frame[F.PLAYERS], ...other];
  });
  addEstimatedMotion(frames);
  assert.deepEqual(frames[15][F.MOTION], [-1, 0, 3, 4]);
  assert.deepEqual(frames[16][F.MOTION], [3, 4, -1, 0]);
});

test('disk cache coalesces requests, reuses derived data, and invalidates when tracking or metadata change', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'replay-motion-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const source = path.join(directory, '1_tracking_extrapolated.jsonl'), metadataFile = path.join(directory, '1_match.json'), cache = path.join(directory, 'cache');
  const records = framesFor(30).map(frame => ({ frame: frame[F.FRAME], period: 1, timestamp: `00:00:${frame[F.CLOCK].toFixed(2)}`, player_data: [{ player_id: 7, x: frame[F.PLAYERS][1], y: frame[F.PLAYERS][2], is_detected: true }] }));
  const raw = records.map(record => JSON.stringify(record)).join('\n');
  await writeFile(source, raw); await writeFile(metadataFile, JSON.stringify({ pitch_length: 105, pitch_width: 68 }));
  const [first, concurrent] = await Promise.all([getMotionReplay(source, metadataFile, cache), getMotionReplay(source, metadataFile, cache)]);
  assert.equal(first.filename, concurrent.filename);
  assert.ok(first.hit !== concurrent.hit);
  const again = await getMotionReplay(source, metadataFile, cache);
  assert.equal(again.hit, true);
  const batches = gunzipSync(await readFile(again.filename)).toString().trim().split('\n').map(JSON.parse);
  assert.deepEqual(motion(batches[0].frames[15]), [3, 4]);
  assert.equal(batches.at(-1).done, true);
  assert.equal(await readFile(source, 'utf8'), raw);
  records[10].player_data[0].x += 20;
  await writeFile(source, records.map(record => JSON.stringify(record)).join('\n'));
  const changed = await getMotionReplay(source, metadataFile, cache);
  assert.equal(changed.hit, false); assert.notEqual(changed.filename, first.filename);
  await writeFile(metadataFile, JSON.stringify({ pitch_length: 100, pitch_width: 65 }));
  const resized = await getMotionReplay(source, metadataFile, cache);
  assert.equal(resized.hit, false); assert.notEqual(resized.filename, changed.filename);
  assert.equal((await readdir(cache)).length, 1);
  assert.equal(MOTION_RULES.maxFitSpeed * 3.6, 45);
});
