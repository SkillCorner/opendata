import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadConfig, parseEnv } from '../src/config.mjs';
import { createReplayServer } from '../src/server.mjs';

test('parseEnv ignores comments/blank lines and strips optional quotes', () => {
  assert.deepEqual(parseEnv('# comment\n\nDATA_DIR="../custom/data"\nPORT=\'4100\'\nRAW=plain\n'), {
    DATA_DIR: '../custom/data',
    PORT: '4100',
    RAW: 'plain',
  });
});

test('loadConfig defaults to ../data, reads .env, and lets process env override .env', async t => {
  const appRoot = await mkdtemp(path.join(tmpdir(), 'touchline-config-'));
  t.after(() => rm(appRoot, { recursive: true, force: true }));

  const fallback = loadConfig({ appRoot, env: {} });
  assert.equal(fallback.dataDir, path.resolve(appRoot, '../data'));
  assert.equal(fallback.port, 3000);

  await writeFile(path.join(appRoot, '.env'), 'DATA_DIR=./local-data\nPORT=3456\n');
  const fromFile = loadConfig({ appRoot, env: {} });
  assert.equal(fromFile.dataDir, path.join(appRoot, 'local-data'));
  assert.equal(fromFile.port, 3456);

  const overridden = loadConfig({ appRoot, env: { DATA_DIR: '/abs/skillcorner/data', PORT: '4000' } });
  assert.equal(overridden.dataDir, '/abs/skillcorner/data');
  assert.equal(overridden.port, 4000);
});

test('createReplayServer reports an actionable error when DATA_DIR is missing', async t => {
  const emptyDir = await mkdtemp(path.join(tmpdir(), 'touchline-missing-data-'));
  t.after(() => rm(emptyDir, { recursive: true, force: true }));
  await assert.rejects(
    () => createReplayServer({ dataDir: emptyDir }),
    /Set DATA_DIR in your environment or \.env/
  );
});
