import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_DATA_DIR = '../data';
export const DEFAULT_PORT = 3000;

export function parseEnv(text) {
  const values = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    values[key] = value;
  }
  return values;
}

export function loadConfig({ appRoot = APP_ROOT, env = process.env, envFile } = {}) {
  let fileValues = {};
  const targetEnvFile = envFile ?? path.join(appRoot, '.env');
  try {
    fileValues = parseEnv(readFileSync(targetEnvFile, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const merged = { ...fileValues };
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined) merged[key] = value;
  }
  const rawDataDir = merged.DATA_DIR?.trim() || DEFAULT_DATA_DIR;
  const parsedPort = merged.PORT !== undefined && String(merged.PORT).trim() !== '' ? Number(merged.PORT) : DEFAULT_PORT;
  return {
    appRoot,
    dataDir: path.resolve(appRoot, rawDataDir),
    cacheDir: path.join(appRoot, '.cache', 'motion'),
    port: Number.isFinite(parsedPort) ? parsedPort : DEFAULT_PORT,
  };
}
