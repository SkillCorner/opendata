import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, stat, rename, rm, readdir } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { createHash, randomUUID } from 'node:crypto';
import { createGzip } from 'node:zlib';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { compactFrame } from '../public/replay-core.js';
import { addEstimatedMotion, MOTION_VERSION } from './motion.mjs';

const pending = new Map();
let buildQueue = Promise.resolve();
async function fingerprint(source, metadataFile) {
  const files = await Promise.all([stat(source, { bigint: true }), stat(metadataFile, { bigint: true })]);
  return createHash('sha256').update(JSON.stringify({ version: MOTION_VERSION,
    files: files.map(file => [String(file.size), String(file.mtimeNs), String(file.ctimeNs)]) })).digest('hex').slice(0, 24);
}
export async function getMotionReplay(source, metadataFile, cacheDirectory) {
  const signature = await fingerprint(source, metadataFile);
  const id = path.basename(source).split('_')[0];
  const filename = path.join(cacheDirectory, `${id}-v${MOTION_VERSION}-${signature}.ndjson.gz`);
  try { if ((await stat(filename)).size > 0) return { filename, hit: true }; } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (pending.has(filename)) { await pending.get(filename); return { filename, hit: true }; }
  const build = buildQueue.catch(() => {}).then(async () => {
    await mkdir(cacheDirectory, { recursive: true });
    const metadata = JSON.parse(await readFile(metadataFile, 'utf8'));
    const input = createReadStream(source, { encoding: 'utf8' });
    const lines = createInterface({ input, crlfDelay: Infinity });
    const frames = [];
    try {
      for await (const line of lines) {
        if (!line.trim()) continue;
        const frame = compactFrame(JSON.parse(line)); if (frame) frames.push(frame);
      }
    } finally { lines.close(); input.destroy(); }
    const motion = addEstimatedMotion(frames, metadata);
    if (signature !== await fingerprint(source, metadataFile)) throw new Error('Tracking changed during speed calculation. Retry the match.');
    const temporary = `${filename}.${randomUUID()}.tmp`;
    async function* batches() {
      for (let i = 0; i < frames.length; i += 500) {
        yield JSON.stringify({ frames: frames.slice(i, i + 500), progress: Math.min(1, (i + 500) / frames.length), ...(i === 0 ? { motion } : {}) }) + '\n';
      }
      yield JSON.stringify({ frames: [], progress: 1, done: true, count: frames.length, motion }) + '\n';
    }
    try {
      await pipeline(Readable.from(batches()), createGzip({ level: 1 }), createWriteStream(temporary, { flags: 'wx' }));
      await rename(temporary, filename);
    } finally { await rm(temporary, { force: true }); }
    // Only prune our own stale derived files for this match. Originals are untouched.
    for (const file of await readdir(cacheDirectory)) {
      if (file !== path.basename(filename) && new RegExp(`^${id}-v\\d+-[a-f0-9]{24}\\.ndjson\\.gz$`).test(file)) await rm(path.join(cacheDirectory, file), { force: true });
    }
  });
  pending.set(filename, build); buildQueue = build;
  try { await build; return { filename, hit: false }; } finally { pending.delete(filename); }
}
