import http from 'node:http';
import { canonicalJson, chooseRecord, migratePlaylist, playlistIds, validPlaylistState } from '../mobile/src/lib/playlist-sync.ts';
export { canonicalJson, chooseRecord } from '../mobile/src/lib/playlist-sync.ts';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { link, mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PROTOCOL = 2;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_RECORD_BYTES = 32 * 1024;
const MAX_RECORDS = 10_000;
const MAX_STORE_BYTES = 16 * 1024 * 1024;
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;
const RECORD_KEYS = ['data', 'deleted', 'id', 'kind', 'updatedAt'];
const RECORD_KINDS = new Set(['playlist', 'track', 'favorite', 'playback']);
const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function invalid(message) {
  throw new HttpError(400, 'INVALID_REQUEST', message);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateJson(value, depth = 0) {
  if (depth > 10) invalid('Record data is nested too deeply.');
  if (value === null || typeof value === 'boolean') return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  if (typeof value === 'string' && value.length <= 16_384) return;
  if (Array.isArray(value)) {
    if (value.length > MAX_RECORDS) invalid('Record array is too large.');
    for (const item of value) validateJson(item, depth + 1);
    return;
  }
  if (isObject(value)) {
    if (Object.keys(value).length > 128) invalid('Record object has too many fields.');
    for (const [key, item] of Object.entries(value)) {
      if (BAD_KEYS.has(key) || key.length > 128) invalid('Invalid data field.');
      validateJson(item, depth + 1);
    }
    return;
  }
  invalid('Record data must contain valid, bounded JSON values.');
}

export function validateRecord(record, now = Date.now(), protocol = PROTOCOL) {
  if (!isObject(record)) invalid('Every record must be an object.');
  if (Object.keys(record).sort().join(',') !== RECORD_KEYS.join(',')) {
    invalid('Record fields must be id, kind, updatedAt, deleted and data.');
  }
  if (typeof record.id !== 'string' || !ID_PATTERN.test(record.id)) invalid('Invalid record id.');
  if (!RECORD_KINDS.has(record.kind)) invalid('Invalid record kind.');
  if (!Number.isSafeInteger(record.updatedAt) || record.updatedAt < 0) invalid('Invalid updatedAt.');
  if (record.updatedAt > now + FUTURE_TOLERANCE_MS) invalid('updatedAt is more than five minutes in the future. Check the device clock.');
  if (typeof record.deleted !== 'boolean') invalid('deleted must be a boolean.');
  if (!isObject(record.data)) invalid('data must be an object.');
  validateJson(record.data);
  if (Buffer.byteLength(JSON.stringify(record)) > (record.kind === 'playlist' ? 1024 * 1024 : MAX_RECORD_BYTES)) invalid('Record exceeds its storage limit.');
  if (!record.deleted && record.kind === 'playlist' && (protocol === PROTOCOL || record.data.sync !== undefined)) {
    if (record.data.sync === undefined) invalid('Protocol v2 requires playlist merge state. Upgrade the client.');
    if (!validPlaylistState(record.data.sync, record.updatedAt) || ['name', 'description', 'cover'].some(key => record.data[key] !== record.data.sync.fields[key].value) || canonicalJson(playlistIds(record.data.sync)) !== canonicalJson(record.data.trackIds)) invalid('Invalid playlist merge state.');
  }
  if (!record.deleted && record.kind === 'playback') {
    const d = record.data;
    if (typeof d.deviceId !== 'string' || record.id !== `playback:${d.deviceId}` || typeof d.trackId !== 'string' || !ID_PATTERN.test(d.trackId) || !Number.isFinite(d.position) || d.position < 0 || d.position > 86400 || (d.queueIds !== undefined && (!Array.isArray(d.queueIds) || d.queueIds.length > 1000 || !d.queueIds.every(id => typeof id === 'string' && ID_PATTERN.test(id)))) || (d.mode !== undefined && !['order', 'repeat', 'shuffle'].includes(d.mode))) invalid('Invalid playback checkpoint.');
  }
}

async function readBody(req) {
  if (Number(req.headers['content-length']) > MAX_BODY_BYTES) {
    throw new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Request exceeds 2 MiB.');
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let exceeded = false;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        exceeded = true;
        chunks.length = 0;
        reject(new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Request exceeds 2 MiB.'));
      } else if (!exceeded) chunks.push(chunk);
    });
    req.on('end', () => {
      if (exceeded) return;
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, 'INVALID_JSON', 'Request body must be valid JSON.'));
      }
    });
    req.on('error', reject);
    req.on('aborted', () => reject(new HttpError(400, 'REQUEST_ABORTED', 'Request was interrupted.')));
  });
}

function validatePayload(payload) {
  if (!isObject(payload) || Object.keys(payload).sort().join(',') !== 'deviceId,records') {
    invalid('Request fields must be deviceId and records.');
  }
  if (typeof payload.deviceId !== 'string' || !ID_PATTERN.test(payload.deviceId)) invalid('Invalid deviceId.');
  if (!Array.isArray(payload.records) || payload.records.length > MAX_RECORDS) invalid('records must be an array of at most 10,000 records.');
  const now = Date.now();
  for (const record of payload.records) {
    validateRecord(record, now);
    if (record.kind === 'playback' && record.id !== `playback:${payload.deviceId}`) invalid('A device may only publish its own playback checkpoint.');
  }
}

function originAllowed(origin, allowedOrigins) {
  if (!origin) return true; // Native clients do not send browser Origin headers.
  if (allowedOrigins !== undefined) return allowedOrigins.has(origin);
  try {
    const url = new URL(origin);
    return ['http:', 'https:'].includes(url.protocol)
      && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      && url.origin === origin;
  } catch {
    return false;
  }
}

function sendJson(res, status, body) {
  if (res.destroyed) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function serializeLibrary(records) {
  const serialized = JSON.stringify({ protocol: PROTOCOL, records });
  if (Buffer.byteLength(serialized) > MAX_STORE_BYTES) throw new HttpError(413, 'LIBRARY_TOO_LARGE', 'Library exceeds 16 MiB.');
  return serialized;
}

async function atomicWrite(filePath, contents, { exclusive = false } = {}) {
  const temporary = `${filePath}.${randomUUID()}.tmp`;
  let handle;
  try {
    handle = await open(temporary, 'wx', 0o600);
    await handle.writeFile(contents, 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    if (exclusive) await link(temporary, filePath);
    else await rename(temporary, filePath);
    // Persist the directory entry too, so a power loss after acknowledgement is safer.
    const directory = await open(path.dirname(filePath), 'r');
    try { await directory.sync(); } finally { await directory.close(); }
  } finally {
    if (handle) await handle.close();
    await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}

/** One service instance = one private music library. Do not share a data directory between processes. */
export async function createSyncServer({ accessKey, dataDir, allowedOrigins } = {}) {
  if (typeof accessKey !== 'string' || accessKey.length < 16 || accessKey.length > 1024 || accessKey.trim() !== accessKey) {
    throw new Error('SYNC_ACCESS_KEY must contain 16–1024 characters with no surrounding whitespace.');
  }
  if (!dataDir) throw new Error('A sync data directory is required.');
  const keyDigest = createHash('sha256').update(accessKey).digest();
  const allowed = allowedOrigins === undefined ? undefined : new Set(allowedOrigins);
  const resolvedDir = path.resolve(dataDir);
  await mkdir(resolvedDir, { recursive: true, mode: 0o700 });
  const statePath = path.join(resolvedDir, 'library.json');
  let records = new Map();
  try {
    const raw = await readFile(statePath);
    if (raw.length > MAX_STORE_BYTES) throw new Error('Saved library exceeds the storage limit.');
    const saved = JSON.parse(raw.toString('utf8'));
    if (![1, PROTOCOL].includes(saved.protocol) || !Array.isArray(saved.records) || saved.records.length > MAX_RECORDS) throw new Error('Unsupported saved library.');
    for (const record of saved.records) {
      validateRecord(record, Number.MAX_SAFE_INTEGER, saved.protocol);
      if (records.has(record.id)) throw new Error('Saved library contains duplicate records.');
      const next = saved.protocol === 1 ? migratePlaylist(record) : record;
      if (next !== record) validateRecord(next, Number.MAX_SAFE_INTEGER);
      records.set(record.id, next);
    }
    if (saved.protocol === 1) {
      // Keep the exact old bytes before changing the live store. Never replace an earlier backup.
      const backupPath = path.join(resolvedDir, 'library-v1-backup.json');
      try {
        await atomicWrite(backupPath, raw, { exclusive: true });
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        const backup = await readFile(backupPath);
        if (!backup.equals(raw)) {
          throw new Error('Existing migration backup differs from library.json. Preserve both files before retrying.');
        }
      }
      await atomicWrite(statePath, serializeLibrary([...records.values()]));
    }
  } catch (error) {
    if (error.code !== 'ENOENT' || error.syscall !== 'open' || error.path !== statePath) {
      throw new Error('Cannot load saved library; preserve and inspect library.json before restarting.', { cause: error });
    }
  }

  // The queue covers read → merge → fsync → publish, not only the disk write.
  let transaction = Promise.resolve();
  async function sync(incoming) {
    const operation = transaction.then(async () => {
      const merged = new Map(records);
      for (const record of incoming) {
        const current = merged.get(record.id);
        if (current && current.kind !== record.kind) invalid('A record id cannot change its kind.');
        const chosen = chooseRecord(current, record);
        validateRecord(chosen);
        merged.set(record.id, chosen);
      }
      if (merged.size > MAX_RECORDS) throw new HttpError(413, 'LIBRARY_TOO_LARGE', 'Library exceeds 10,000 records, including deletions.');
      const list = [...merged.values()].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
      const serialized = serializeLibrary(list);
      if (incoming.length) await atomicWrite(statePath, serialized);
      records = merged;
      return { protocol: PROTOCOL, records: list, syncedAt: Date.now() };
    });
    transaction = operation.catch(() => undefined);
    return operation;
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Vary', 'Origin');
    try {
      const origin = req.headers.origin;
      if (!originAllowed(origin, allowed)) throw new HttpError(403, 'ORIGIN_NOT_ALLOWED', 'This browser origin is not allowed.');
      if (origin) res.setHeader('Access-Control-Allow-Origin', origin);
      if (req.method === 'OPTIONS') {
        if (req.url !== '/v2/sync' && req.url !== '/v1/sync') throw new HttpError(404, 'NOT_FOUND', 'Unknown endpoint.');
        res.writeHead(204, {
          'Access-Control-Allow-Methods': 'POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Authorization, Content-Type',
          'Access-Control-Max-Age': '600',
        });
        res.end();
        return;
      }
      if (req.method === 'GET' && req.url === '/health') {
        sendJson(res, 200, { ok: true, protocol: PROTOCOL });
        return;
      }
      if (req.url === '/v1/sync') throw new HttpError(426, 'UPGRADE_REQUIRED', 'Upgrade all clients to sync protocol v2 before syncing.');
      if (req.method !== 'POST' || req.url !== '/v2/sync') throw new HttpError(404, 'NOT_FOUND', 'Unknown endpoint.');
      const authorization = req.headers.authorization ?? '';
      const candidate = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
      const candidateDigest = createHash('sha256').update(candidate).digest();
      if (!timingSafeEqual(candidateDigest, keyDigest)) {
        res.setHeader('WWW-Authenticate', 'Bearer');
        throw new HttpError(401, 'UNAUTHORIZED', 'The sync access key is missing or incorrect.');
      }
      if ((req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase() !== 'application/json') {
        throw new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Use Content-Type: application/json.');
      }
      const payload = await readBody(req);
      validatePayload(payload);
      sendJson(res, 200, await sync(payload.records));
    } catch (error) {
      if (!(error instanceof HttpError)) console.error('Sync request failed:', error.code ?? 'INTERNAL_ERROR');
      sendJson(res, error instanceof HttpError ? error.status : 500, {
        error: error instanceof HttpError ? error.code : 'INTERNAL_ERROR',
        message: error instanceof HttpError ? error.message : 'Sync could not be saved. Retry later.',
      });
    }
  });
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 5_000;
  return server;
}

async function main() {
  const port = Number(process.env.PORT ?? 8787);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be between 1 and 65535.');
  const server = await createSyncServer({
    accessKey: process.env.SYNC_ACCESS_KEY,
    dataDir: process.env.SYNC_DATA_DIR ?? path.join(path.dirname(fileURLToPath(import.meta.url)), 'data'),
    allowedOrigins: process.env.SYNC_ALLOWED_ORIGINS === undefined ? undefined
      : process.env.SYNC_ALLOWED_ORIGINS.split(',').map(origin => origin.trim()).filter(Boolean),
  });
  const host = process.env.HOST ?? '0.0.0.0';
  server.listen(port, host, () => console.log(`音心乐同步服务已启动，端口 ${port}，协议 v${PROTOCOL}。`));
  server.on('error', error => { console.error('Sync server error:', error.code ?? error.message); process.exitCode = 1; });
  const shutdown = () => {
    server.close(() => process.exit(0));
    server.closeIdleConnections();
    setTimeout(() => process.exit(1), 20_000).unref();
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
