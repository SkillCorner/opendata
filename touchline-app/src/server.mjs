import http from 'node:http';
import { createReadStream } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { createGunzip } from 'node:zlib';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { getMotionReplay } from './motion-cache.mjs';
import { MOTION_VERSION } from './motion.mjs';
import { loadInsights } from './insights.mjs';
import { loadSeasonComparison } from './season-data.mjs';
import { loadConfig } from './config.mjs';

const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/style.css', ['style.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/replay-core.js', ['replay-core.js', 'text/javascript']],
  ['/analytics.js', ['analytics.js', 'text/javascript']],
  ['/indicators.js', ['indicators.js', 'text/javascript']],
  ['/season.js', ['season.js', 'text/javascript']],
]);

export async function createReplayServer(options = {}) {
  const config = loadConfig();
  const root = options.appRoot ?? config.appRoot;
  const data = options.dataDir ? path.resolve(root, options.dataDir) : config.dataDir;
  const cacheDir = options.cacheDir ?? config.cacheDir;
  let matches;
  try {
    matches = JSON.parse(await readFile(path.join(data, 'matches.json'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new Error(`SkillCorner data directory not found at "${data}" (missing matches.json). Set DATA_DIR in your environment or .env (see .env.example).`);
    }
    throw error;
  }
  const ids = new Set(matches.map(m => String(m.id)));
  return http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'");
    try {
      const url = new URL(req.url, 'http://localhost');
      if (req.method !== 'GET') {
        res.writeHead(405, { Allow: 'GET' }).end('Method not allowed');
        return;
      }
      if (assets.has(url.pathname)) {
        const [file, type] = assets.get(url.pathname);
        const content = await readFile(path.join(root, 'public', file));
        res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(content);
        return;
      }
      if (url.pathname === '/api/matches') {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(matches));
        return;
      }
      const match = url.pathname.match(/^\/api\/matches\/(\d+)\/(metadata|tracking)$/);
      if (!match || !ids.has(match[1])) {
        res.writeHead(404).end('Not found');
        return;
      }
      const [, id, kind] = match;
      const file = path.join(data, 'matches', id, `${id}_${kind === 'metadata' ? 'match.json' : 'tracking_extrapolated.jsonl'}`);
      if (kind === 'metadata') {
        const metadata = JSON.parse(await readFile(file, 'utf8'));
        const insights = await loadInsights(path.dirname(file), id, metadata);
        metadata.replay_score = insights.score;
        metadata.replay_cards = insights.cards;
        metadata.replay_source = insights.source;
        metadata.replay_analytics = insights.analytics;
        metadata.replay_season = await loadSeasonComparison(data, metadata);
        metadata.replay_motion = { version: MOTION_VERSION };
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(metadata));
        return;
      }
      const metadataFile = path.join(path.dirname(file), `${id}_match.json`);
      const cached = await getMotionReplay(file, metadataFile, cacheDir);
      if (res.destroyed) return;
      const input = createReadStream(cached.filename), decoded = createGunzip();
      input.on('error', error => decoded.destroy(error)); input.pipe(decoded);
      const transfer = new AbortController();
      const stop = () => { transfer.abort(); input.destroy(); decoded.destroy(); };
      res.on('close', stop);
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'X-Replay-Cache': cached.hit ? 'hit' : 'miss' });
      try {
        for await (const chunk of decoded) {
          if (!res.write(chunk)) await once(res, 'drain', { signal: transfer.signal });
        }
        if (!res.destroyed) res.end();
      } catch (error) {
        // Aborting a transfer does not invalidate a good cache. Corrupt caches rebuild on retry.
        if (!transfer.signal.aborted) await rm(cached.filename, { force: true });
        throw error;
      } finally {
        res.off('close', stop); stop();
      }
    } catch (error) {
      if (!res.destroyed) {
        console.error(error.message);
        if (res.headersSent) res.end(JSON.stringify({ error: 'Could not read tracking data. Reload the match to retry.' }) + '\n');
        else res.writeHead(500).end('Could not read the local data files.');
      }
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { port } = loadConfig();
  const server = await createReplayServer();
  server.on('error', error => { console.error(`Cannot start Touchline app: ${error.message}`); process.exitCode = 1; });
  server.listen(port, '127.0.0.1', () => console.log(`Touchline: http://127.0.0.1:${server.address().port}`));
}
