import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { migratePlaylist } from '../mobile/src/lib/playlist-sync.ts';
import { canonicalJson, chooseRecord, createSyncServer } from './index.mjs';

const KEY = 'test-only-key-never-use-in-production';
const record = (id, overrides = {}) => migratePlaylist({
  id, kind: 'playlist', updatedAt: Date.now() - 1000, deleted: false,
  data: { name: '我的歌单', trackIds: [] }, ...overrides,
});

async function fixture(t, options = {}) {
  const dataDir = options.dataDir ?? await mkdtemp(path.join(os.tmpdir(), 'yinxinyue-sync-'));
  const server = await createSyncServer({ accessKey: KEY, dataDir, ...options });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = `http://127.0.0.1:${server.address().port}`;
  const close = async () => {
    if (!server.listening) return;
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  };
  t.after(async () => { await close(); if (!options.dataDir) await rm(dataDir, { recursive: true, force: true }); });
  const sync = async (records = [], options = {}) => {
    const res = await fetch(`${address}/v2/sync`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', ...options.headers },
      body: JSON.stringify({ deviceId: 'test-device', records, ...options.body }),
    });
    return { status: res.status, body: await res.json(), headers: res.headers };
  };
  return { server, dataDir, address, sync, close };
}

test('service refuses missing, short, or whitespace-padded keys', async () => {
  for (const accessKey of [undefined, '', 'too-short', ` ${KEY}`, `${KEY} `]) {
    await assert.rejects(createSyncServer({ accessKey, dataDir: '/unused' }), /SYNC_ACCESS_KEY/);
  }
});

test('health endpoint exposes only protocol and readiness', async t => {
  const { address } = await fixture(t);
  const response = await fetch(`${address}/health`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, protocol: 2 });
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('authentication rejects missing and wrong credentials', async t => {
  const { sync } = await fixture(t);
  for (const authorization of ['', 'Basic test', 'Bearer incorrect', `Bearer ${KEY}x`]) {
    const result = await sync([], { headers: { Authorization: authorization } });
    assert.equal(result.status, 401);
    assert.equal(result.body.error, 'UNAUTHORIZED');
  }
  assert.equal((await sync()).status, 200);
});

test('two devices converge and stale writes cannot overwrite newer edits', async t => {
  const { sync } = await fixture(t);
  const first = record('playlist-one');
  assert.equal((await sync([first])).status, 200);
  const newer = record(first.id, { updatedAt: first.updatedAt + 1, data: { name: '更新后的歌单', trackIds: [] } });
  await sync([newer], { body: { deviceId: 'second-device' } });
  const stale = await sync([first]);
  assert.deepEqual(stale.body.records, [newer]);
  assert.equal(stale.body.protocol, 2);
  assert.ok(Number.isSafeInteger(stale.body.syncedAt));
  assert.deepEqual((await sync()).body.records, [newer]);
});

test('deletion tombstones survive reconnect from an offline device', async t => {
  const { sync } = await fixture(t);
  const first = record('playlist-removed');
  const deleted = { ...first, deleted: true, data: {}, updatedAt: first.updatedAt + 1 };
  await sync([first]);
  await sync([deleted]);
  assert.deepEqual((await sync([first])).body.records, [deleted]);
});

test('same-timestamp conflicts are deterministic; deletion takes precedence', () => {
  const first = record('tie', { updatedAt: 100, data: { name: 'a', trackIds: [] } });
  const second = { ...first, data: { trackIds: [], name: 'z' } };
  assert.deepEqual(chooseRecord(first, second), chooseRecord(second, first));
  const deleted = { ...first, deleted: true, data: {} };
  assert.deepEqual(chooseRecord(first, deleted), deleted);
  assert.deepEqual(chooseRecord(deleted, first), deleted);
  assert.equal(canonicalJson({ b: [2, 1], a: { d: 4, c: 3 } }), canonicalJson({ a: { c: 3, d: 4 }, b: [2, 1] }));
});

test('concurrent writers preserve independent records and persist every accepted write', async t => {
  const { sync, dataDir } = await fixture(t);
  const writes = await Promise.all(Array.from({ length: 20 }, (_, index) => sync([record(`playlist-${index}`)])));
  assert.ok(writes.every(result => result.status === 200));
  const final = await sync();
  assert.equal(final.body.records.length, 20);
  const saved = JSON.parse(await readFile(path.join(dataDir, 'library.json'), 'utf8'));
  assert.deepEqual(saved.records, final.body.records);
});

test('state survives a service restart', async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'yinxinyue-restart-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const first = await fixture(t, { dataDir });
  const incoming = record('persisted');
  await first.sync([incoming]);
  await first.close();
  const second = await fixture(t, { dataDir });
  assert.deepEqual((await second.sync()).body.records, [incoming]);
});

test('corrupt saved state is preserved and fails startup', async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'yinxinyue-corrupt-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  await writeFile(path.join(dataDir, 'library.json'), 'corrupt data');
  await assert.rejects(createSyncServer({ accessKey: KEY, dataDir }), /Cannot load saved library/);
  assert.equal(await readFile(path.join(dataDir, 'library.json'), 'utf8'), 'corrupt data');
});

test('migration verifies that an existing backup contains the exact v1 library being upgraded', async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'yinxinyue-v1-backup-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const playlist = { id: 'playlist:morning', kind: 'playlist', updatedAt: 100, deleted: false, data: { id: 'morning', name: '早安', trackIds: [] } };
  const original = JSON.stringify({ protocol: 1, records: [playlist] }, null, 2);
  const other = JSON.stringify({ protocol: 1, records: [] });
  const file = path.join(dataDir, 'library.json');
  const backup = path.join(dataDir, 'library-v1-backup.json');
  await writeFile(file, original);
  await writeFile(backup, other);
  await assert.rejects(createSyncServer({ accessKey: KEY, dataDir }), error => /backup differs/.test(error.cause?.message));
  assert.equal(await readFile(file, 'utf8'), original);
  assert.equal(await readFile(backup, 'utf8'), other);

  await writeFile(backup, original);
  const { sync } = await fixture(t, { dataDir });
  assert.deepEqual((await sync()).body.records, [migratePlaylist(playlist)]);
  assert.equal(await readFile(backup, 'utf8'), original);
  assert.equal(JSON.parse(await readFile(file, 'utf8')).protocol, 2);
});

test('migration preserves the v1 file when its expanded playlist exceeds v2 limits', async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'yinxinyue-migration-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const trackIds = Array.from({ length: 10000 }, (_, i) => `song-${i}`);
  const playlist = { id: 'playlist:long', kind: 'playlist', updatedAt: 100, deleted: false, data: { name: '长歌单', trackIds } };
  const original = JSON.stringify({ protocol: 1, records: [playlist] });
  const file = path.join(dataDir, 'library.json');
  await writeFile(file, original);
  await assert.rejects(createSyncServer({ accessKey: KEY, dataDir }), /Cannot load saved library/);
  assert.equal(await readFile(file, 'utf8'), original);
});

test('migration checks total library size after expanding individually valid playlists', async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'yinxinyue-library-limit-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const trackIds = Array.from({ length: 1000 }, (_, i) => `song-${i}`);
  const records = Array.from({ length: 128 }, (_, i) => ({
    id: `playlist:${i}`, kind: 'playlist', updatedAt: 100, deleted: false,
    data: { id: String(i), name: '通勤', trackIds },
  }));
  const original = JSON.stringify({ protocol: 1, records });
  const file = path.join(dataDir, 'library.json');
  await writeFile(file, original);
  await assert.rejects(createSyncServer({ accessKey: KEY, dataDir }), error => error.cause?.code === 'LIBRARY_TOO_LARGE');
  assert.equal(await readFile(file, 'utf8'), original);
});

test('a v2 playlist missing its merge history is rejected on startup', async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'yinxinyue-lost-history-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const playlist = record('playlist:road');
  delete playlist.data.sync;
  const original = JSON.stringify({ protocol: 2, records: [playlist] });
  const file = path.join(dataDir, 'library.json');
  await writeFile(file, original);
  await assert.rejects(createSyncServer({ accessKey: KEY, dataDir }), /Cannot load saved library/);
  assert.equal(await readFile(file, 'utf8'), original);
});

test('invalid request shapes and future timestamps are rejected without partial writes', async t => {
  const { sync } = await fixture(t);
  const invalidRecords = [
    null,
    record('../unsafe'),
    record('x', { kind: 'unknown' }),
    record('x', { updatedAt: Date.now() + 6 * 60 * 1000 }),
    record('x', { updatedAt: 1.5 }),
    record('x', { deleted: 'false' }),
    { ...record('x'), data: [] },
    record('x', { extraField: true }),
    record('x', { data: JSON.parse('{"__proto__":{"polluted":true}}') }),
    record('x', { data: { name: 'x'.repeat(20_000) } }),
  ];
  for (const invalidRecord of invalidRecords) {
    const result = await sync([record('valid-in-same-request'), invalidRecord]);
    assert.equal(result.status, 400, JSON.stringify(invalidRecord).slice(0, 100));
  }
  assert.equal((await sync([], { body: { deviceId: '' } })).status, 400);
  assert.equal((await sync([], { body: { unknown: true } })).status, 400);
  assert.deepEqual((await sync()).body.records, []);
  assert.equal({}.polluted, undefined);
});

test('a record id cannot change kind and a failed transaction does not block the queue', async t => {
  const { sync } = await fixture(t);
  const original = record('stable-id');
  await sync([original]);
  assert.equal((await sync([record('stable-id', { kind: 'track' })])).status, 400);
  assert.equal((await sync([record('another-id')])).status, 200);
  assert.equal((await sync()).body.records.length, 2);
});

test('default CORS permits local development, denies unrelated sites, and supports preflight', async t => {
  const { address, sync } = await fixture(t);
  const local = await sync([], { headers: { Origin: 'http://localhost:8081' } });
  assert.equal(local.status, 200);
  assert.equal(local.headers.get('access-control-allow-origin'), 'http://localhost:8081');
  const denied = await sync([], { headers: { Origin: 'https://untrusted.example' } });
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get('access-control-allow-origin'), null);
  const preflight = await fetch(`${address}/v2/sync`, {
    method: 'OPTIONS', headers: { Origin: 'http://localhost:8081', 'Access-Control-Request-Method': 'POST' },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-headers'), 'Authorization, Content-Type');
});

test('configured CORS origins are exact and native clients still work', async t => {
  const { sync } = await fixture(t, { allowedOrigins: ['https://music.example.com'] });
  assert.equal((await sync([], { headers: { Origin: 'https://music.example.com' } })).status, 200);
  assert.equal((await sync([], { headers: { Origin: 'https://music.example.com.attacker.test' } })).status, 403);
  assert.equal((await sync([], { headers: { Origin: 'http://localhost:8081' } })).status, 403);
  assert.equal((await sync()).status, 200);
});

test('malformed JSON, non-JSON requests, unknown routes and oversized bodies fail cleanly', async t => {
  const { address, sync } = await fixture(t);
  const headers = { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };
  const badJson = await fetch(`${address}/v2/sync`, { method: 'POST', headers, body: '{bad' });
  assert.equal(badJson.status, 400);
  assert.equal((await badJson.json()).error, 'INVALID_JSON');
  const badType = await sync([], { headers: { 'Content-Type': 'text/plain' } });
  assert.equal(badType.status, 415);
  assert.equal((await fetch(`${address}/unknown`)).status, 404);
  const oversized = await fetch(`${address}/v2/sync`, {
    method: 'POST', headers, body: JSON.stringify({ payload: 'a'.repeat(2 * 1024 * 1024) }),
  });
  assert.equal(oversized.status, 413);
});
