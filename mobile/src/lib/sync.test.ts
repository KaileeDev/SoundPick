/// <reference types="node" />
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { migratePlaylist } from './playlist-sync';
import { mergeRecords, SyncRecord, utf8Bytes } from './model';
import { automaticSyncEnabled, exchange, SyncConfig, syncBatches, SyncSession, validateSyncURL } from './sync';
import { createSyncServer } from '../../../server/index.mjs';
const KEY = 'integration-test-only-secret-key';
const playlist = (id = 'road', updatedAt = 100): SyncRecord => migratePlaylist({ id: `playlist:${id}`, kind: 'playlist', updatedAt, deleted: false, data: { id, name: '在路上', description: '', cover: 'coast', trackIds: [] } });
async function fixture(t: test.TestContext) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'yinxinle-client-'));
  const server = await createSyncServer({ accessKey: KEY, dataDir });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await rm(dataDir, { recursive: true, force: true }); });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const config: SyncConfig = { url: `http://127.0.0.1:${address.port}`, key: KEY, enabled: true, autoSync: false };
  return { config };
}
test('manual exchange works with automatic sync disabled and two devices converge', async t => {
  const { config } = await fixture(t);
  assert.equal(automaticSyncEnabled(config), false);
  const first = playlist('road', 100), second = playlist('night', 101);
  await exchange(config, 'iphone', [first]); await exchange(config, 'android', [second]);
  assert.deepEqual(await exchange(config, 'iphone', []), mergeRecords([first, second]));
  assert.deepEqual(await exchange(config, 'android', []), mergeRecords([first, second]));
});
test('real client/server exchange preserves deletions against stale uploads', async t => {
  const { config } = await fixture(t), old = playlist();
  await exchange(config, 'iphone', [old]);
  const removed = { ...old, updatedAt: 101, deleted: true, data: {} };
  await exchange(config, 'android', [removed]);
  assert.deepEqual(await exchange(config, 'iphone', [old]), [removed]);
});
test('libraries over 2 MiB split into bounded requests and converge', async t => {
  const { config } = await fixture(t);
  const records = Array.from({ length: 140 }, (_, i) => { const r = playlist(`list-${i}`); const data = { ...r.data, description: '音'.repeat(6000) }; delete (data as Record<string, unknown>).sync; return migratePlaylist({ ...r, data }); });
  const batches = syncBatches('tablet', records);
  assert.ok(batches.length > 1);
  assert.ok(batches.every(batch => utf8Bytes(JSON.stringify({ deviceId: 'tablet', records: batch })) <= 2 * 1024 * 1024));
  assert.deepEqual(await exchange(config, 'tablet', records), mergeRecords(records));
});
test('invalidation aborts old request and blocks its success/error/finally', () => {
  const session = new SyncSession(), old = session.begin()!;
  assert.equal(session.begin(), null); assert.equal(session.isCurrent(old), true);
  session.invalidate(); assert.equal(old.controller.signal.aborted, true); assert.equal(session.isCurrent(old), false);
  const replacement = session.begin()!; session.finish(old);
  assert.equal(session.isCurrent(replacement), true); assert.equal(session.begin(), null);
  session.finish(replacement); assert.ok(session.begin());
});
test('disconnect cannot apply an old response even when the network still completes', async t => {
  const { config } = await fixture(t), session = new SyncSession(), old = session.begin()!;
  const pending = exchange(config, 'iphone', [playlist()]); session.invalidate();
  await pending;
  assert.equal(session.isCurrent(old), false);
});
test('exchange supports abort and reports authentication failures', async t => {
  const { config } = await fixture(t), controller = new AbortController(); controller.abort();
  await assert.rejects(exchange(config, 'iphone', [], controller.signal), /同步已取消/);
  await assert.rejects(exchange({ ...config, key: `${KEY}wrong` }, 'iphone', []), /密钥不正确/);
});
test('URL validation permits HTTPS/local networks and rejects credentials/public HTTP', () => {
  for (const url of ['https://music.example.com', 'https://music.example.com/prefix/', 'http://localhost:8787', 'http://10.0.2.2:8787', 'http://192.168.1.20:8787', 'http://[::1]:8787']) assert.ok(validateSyncURL(url));
  for (const url of ['http://public.example.com', 'ftp://localhost', 'https://name:password@music.example.com', 'https://music.example.com?key=secret', 'https://music.example.com#fragment']) assert.throws(() => validateSyncURL(url));
  assert.equal(automaticSyncEnabled({ url: '', key: '', enabled: true }), true);
  assert.equal(automaticSyncEnabled({ url: '', key: '', enabled: false, autoSync: true }), false);
});
