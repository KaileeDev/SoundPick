import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { addTrackToPlaylist, isRecord, Library, mergeRecords, migrateLibrary, selectLibrary, writeRecord } from './model';
import { chooseRecord, validPlaylistState } from './playlist-sync';
import { LIBRARY_KEY, loadLibrary, MIGRATION_BACKUP_KEY } from './library-storage';
import { createPairingCode, exchange, parsePairingCode, pendingRecords, recordDigest } from './sync';
import { createSyncServer } from '../../../server/index.mjs';
const base = (): Library => migrateLibrary({ version: 1, history: ['a'], records: [{ id: 'playlist:road', kind: 'playlist', updatedAt: 100, deleted: false, data: { id: 'road', name: '通勤', description: '', cover: 'coast', trackIds: ['a', 'b', 'c'] } }] });
const ids = (library: Library) => selectLibrary(library.records).playlists[0].trackIds;
const edit = (library: Library, trackIds: string[], at: number, actor = 'phone') => writeRecord(library, 'playlist', 'road', { ...selectLibrary(library.records).playlists[0], trackIds }, false, at, actor);
const combine = (...libraries: Library[]): Library => ({ version: 2, history: [], records: mergeRecords(...libraries.map(l => l.records)) });

test('offline additions in the same playlist survive either merge order and repeated merges', () => {
  const a = addTrackToPlaylist(base(), 'road', 'phone-song', 200, 'phone');
  const b = addTrackToPlaylist(base(), 'road', 'tablet-song', 200, 'tablet');
  const merged = combine(a, b);
  assert.deepEqual(new Set(ids(merged)), new Set(['a', 'b', 'c', 'phone-song', 'tablet-song']));
  assert.deepEqual(merged.records, combine(b, a).records);
  assert.deepEqual(merged.records, combine(merged, a, b).records);
});
test('inserting between concurrently appended tracks preserves the requested order after sync', () => {
  const phone = addTrackToPlaylist(base(), 'road', 'left', 200, 'phone');
  const tablet = addTrackToPlaylist(base(), 'road', 'right', 200, 'tablet');
  const shared = combine(phone, tablet);
  const desired = ['a', 'b', 'c', 'left', 'z-new', 'right'];
  const inserted = edit(shared, desired, 201);
  assert.deepEqual(ids(inserted), desired);
  assert.deepEqual(ids(combine(shared, inserted)), desired);
  assert.deepEqual(ids(combine(inserted, shared)), desired);
});
test('removal and sorting do not discard independent additions or metadata changes', () => {
  const removed = edit(base(), ['c', 'a'], 200, 'phone');
  const added = addTrackToPlaylist(base(), 'road', 'd', 201, 'tablet');
  const renamed = writeRecord(base(), 'playlist', 'road', { ...selectLibrary(base().records).playlists[0], name: '新的名字' }, false, 202, 'desktop');
  const merged = combine(removed, added, renamed);
  assert.deepEqual(ids(merged), ['c', 'a', 'd']);
  assert.equal(selectLibrary(merged.records).playlists[0].name, '新的名字');
  assert.deepEqual(merged.records, combine(renamed, combine(added, removed)).records);
});
test('simultaneous removal wins over re-add, explicit later re-add works, whole deletion does not resurrect', () => {
  const removed = edit(base(), ['a', 'c'], 200, 'z-device');
  const readded = addTrackToPlaylist(edit(base(), ['a', 'c'], 150), 'road', 'b', 200, 'a-device');
  assert.equal(ids(combine(removed, readded)).includes('b'), false);
  const restored = addTrackToPlaylist(combine(removed, readded), 'road', 'b', 201);
  assert.equal(ids(combine(restored, removed)).includes('b'), true);
  const deleted = writeRecord(base(), 'playlist', 'road', {}, true, 200);
  const staleEdit = edit(base(), ['a', 'b', 'c', 'offline-new'], 300);
  assert.equal(selectLibrary(combine(deleted, staleEdit).records).playlists.length, 0);
});
test('malformed merge clocks, duplicate entries and inconsistent derived order are rejected', () => {
  const original = base().records[0];
  const sync = structuredClone(original.data.sync) as { entries: { id: string; at: number }[] };
  sync.entries[0].at = 101;
  assert.equal(validPlaylistState(sync, 100), false);
  assert.equal(isRecord({ ...original, data: { ...original.data, sync } }), false);
  const duplicate = structuredClone(original.data.sync) as { entries: unknown[] }; duplicate.entries.push(duplicate.entries[0]);
  assert.equal(validPlaylistState(duplicate, 100), false);
  assert.equal(isRecord({ ...original, data: { ...original.data, trackIds: ['a'] } }), false);
});
test('migration saves exact v1 bytes before v2, preserves history and never overwrites its backup', async () => {
  const legacy = JSON.stringify({ ...base(), version: 1, records: base().records.map(r => { const data = { ...r.data }; delete data.sync; return { ...r, data }; }) });
  const memory = new Map([[LIBRARY_KEY, legacy]]), calls: string[] = [];
  const storage = { getItem: async (key: string) => memory.get(key) ?? null, setItem: async (key: string, value: string) => { calls.push(key); memory.set(key, value); } };
  const result = await loadLibrary(storage, base());
  assert.deepEqual(calls, [MIGRATION_BACKUP_KEY, LIBRARY_KEY]); assert.equal(result.backup, legacy); assert.deepEqual(result.library.history, ['a']);
  assert.equal(result.library.version, 2); assert.ok(result.library.records.every(isRecord));
  await loadLibrary(storage, base()); assert.equal(calls.length, 2);
  const failing = { ...storage, getItem: async (key: string) => key === LIBRARY_KEY ? legacy : null, setItem: async () => { throw new Error('disk full'); } };
  await assert.rejects(loadLibrary(failing, base()), /disk full/);
  const originalMemory = new Map([[LIBRARY_KEY, legacy]]);
  const failedUpgrade = { getItem: async (key: string) => originalMemory.get(key) ?? null, setItem: async (key: string, value: string) => { if (key === LIBRARY_KEY) throw new Error('write failed'); originalMemory.set(key, value); } };
  await assert.rejects(loadLibrary(failedUpgrade, base()), /write failed/);
  assert.equal(originalMemory.get(LIBRARY_KEY), legacy);
  assert.equal(originalMemory.get(MIGRATION_BACKUP_KEY), legacy);
  originalMemory.set(MIGRATION_BACKUP_KEY, 'corrupt backup');
  await assert.rejects(loadLibrary(failedUpgrade, base()));
  assert.equal(originalMemory.get(LIBRARY_KEY), legacy);
  const differentBackup = JSON.stringify({ ...JSON.parse(legacy), history: [] });
  memory.set(LIBRARY_KEY, legacy); memory.set(MIGRATION_BACKUP_KEY, differentBackup);
  await assert.rejects(loadLibrary(storage, base()), /不一致/);
  assert.equal(memory.get(LIBRARY_KEY), legacy);
  assert.equal(memory.get(MIGRATION_BACKUP_KEY), differentBackup);
});
test('a string v1 version is backed up before migration, while malformed versions leave storage untouched', async () => {
  const raw = JSON.stringify({ ...base(), version: '1' });
  const memory = new Map([[LIBRARY_KEY, raw]]);
  const storage = { getItem: async (key: string) => memory.get(key) ?? null, setItem: async (key: string, value: string) => { memory.set(key, value); } };
  await loadLibrary(storage, base());
  assert.equal(memory.get(MIGRATION_BACKUP_KEY), raw);
  assert.equal(JSON.parse(memory.get(LIBRARY_KEY)!).version, 2);
  for (const version of [true, [1]]) {
    const invalid = JSON.stringify({ ...base(), version });
    memory.set(LIBRARY_KEY, invalid);
    await assert.rejects(loadLibrary(storage, base()));
    assert.equal(memory.get(LIBRARY_KEY), invalid);
    assert.equal(memory.get(MIGRATION_BACKUP_KEY), raw);
  }
});
test('pairing preserves credentials privately, expires in UI and rejects unrelated or malformed input', () => {
  const config = { url: 'https://sync.example.com', key: 'test-only-private-key', enabled: true };
  const code = createPairingCode(config, 1000), parsed = parsePairingCode(code, 1001);
  assert.equal(parsed.url, config.url); assert.equal(parsed.key, config.key); assert.equal(parsed.sharePlayback, false);
  assert.throws(() => parsePairingCode(code, 601001), /过期/);
  assert.throws(() => parsePairingCode('https://example.com'), /无效/);
  assert.throws(() => createPairingCode({ ...config, key: 'short' }));
});
test('acknowledgement detects same-time merged state changes and never uploads another device checkpoint', () => {
  const record = base().records[0], ack = { [record.id]: recordDigest(record) };
  assert.equal(pendingRecords([record], ack, 'phone').length, 0);
  const changed = addTrackToPlaylist(base(), 'road', 'new', 200).records[0];
  assert.equal(pendingRecords([changed], ack, 'phone').length, 1);
  const state = writeRecord(base(), 'playback', 'tablet', { deviceId: 'tablet', trackId: 'a', position: 12 });
  assert.equal(pendingRecords(state.records, ack, 'phone').some(r => r.kind === 'playback'), false);
});
test('real HTTP: two offline devices add, remove, sort and reconnect in parallel without lost songs', async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'yinxinle-v2-'));
  const server = await createSyncServer({ accessKey: 'integration-test-secret', dataDir }); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await rm(dataDir, { recursive: true, force: true }); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const config = { url: `http://127.0.0.1:${address.port}`, key: 'integration-test-secret', enabled: true };
  await exchange(config, 'phone', base().records);
  const phone = addTrackToPlaylist(edit(base(), ['c', 'a'], 200, 'phone'), 'road', 'phone-new', 201, 'phone');
  const tablet = addTrackToPlaylist(base(), 'road', 'tablet-new', 200, 'tablet');
  await Promise.all([exchange(config, 'phone', phone.records), exchange(config, 'tablet', tablet.records)]);
  const a = await exchange(config, 'phone', phone.records), b = await exchange(config, 'tablet', tablet.records);
  assert.deepEqual(a, b); assert.deepEqual(new Set(selectLibrary(a).playlists[0].trackIds), new Set(['a', 'c', 'phone-new', 'tablet-new']));
  assert.deepEqual(a, combine(phone, tablet).records);
  const old = await fetch(`${config.url}/v1/sync`, { method: 'POST', headers: { Authorization: `Bearer ${config.key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceId: 'old', records: [] }) });
  assert.equal(old.status, 426);
  const forged = await fetch(`${config.url}/v2/sync`, { method: 'POST', headers: { Authorization: `Bearer ${config.key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceId: 'phone', records: [{ id: 'playback:tablet', kind: 'playback', updatedAt: 100, deleted: false, data: { deviceId: 'tablet', trackId: 'a', position: 1 } }] }) });
  assert.equal(forged.status, 400);
});
test('server migrates v1 store before accepting v2 writes and retains original recovery bytes', async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'yinxinle-v2-migrate-'));
  const original = JSON.stringify({ protocol: 1, records: base().records.map(r => { const data = { ...r.data }; delete data.sync; return { ...r, data }; }) });
  await writeFile(path.join(dataDir, 'library.json'), original);
  const server = await createSyncServer({ accessKey: 'integration-test-secret', dataDir });
  t.after(async () => { server.close(); await rm(dataDir, { recursive: true, force: true }); });
  assert.equal(await readFile(path.join(dataDir, 'library-v1-backup.json'), 'utf8'), original);
  const saved = JSON.parse(await readFile(path.join(dataDir, 'library.json'), 'utf8'));
  assert.equal(saved.protocol, 2); assert.ok(saved.records.every(isRecord));
  assert.equal(chooseRecord(saved.records[0], saved.records[0]).data.sync.version, 2);
});

test('server refuses a corrupt pre-existing migration backup without replacing its v1 library', async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'yinxinle-v2-backup-failure-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const original = JSON.stringify({ protocol: 1, records: base().records });
  await writeFile(path.join(dataDir, 'library.json'), original);
  await writeFile(path.join(dataDir, 'library-v1-backup.json'), 'incomplete backup');
  await assert.rejects(createSyncServer({ accessKey: 'integration-test-secret', dataDir }), /Cannot load saved library/);
  assert.equal(await readFile(path.join(dataDir, 'library.json'), 'utf8'), original);
});

test('three-way concurrent field and membership merges converge under all delivery permutations', () => {
  for (let iteration = 0; iteration < 30; iteration++) {
    const first = addTrackToPlaylist(base(), 'road', `song-${iteration}`, 200, 'phone');
    const second = edit(base(), ['c', 'b'], 200, 'tablet');
    const third = writeRecord(base(), 'playlist', 'road', { ...selectLibrary(base().records).playlists[0], name: `名字${iteration}`, description: '新简介' }, false, 200, 'desktop');
    const expected = combine(first, second, third).records;
    for (const order of [[first, third, second], [second, first, third], [second, third, first], [third, first, second], [third, second, first]]) {
      assert.deepEqual(combine(...order).records, expected);
      assert.deepEqual(combine(order[0], combine(order[1], order[2])).records, expected);
    }
  }
});

test('1000-song legacy library upgrades and exchanges without dropping tracks', async t => {
  const trackIds = Array.from({ length: 1000 }, (_, i) => `song-${i}`);
  const legacyRecord = { ...base().records[0], data: { id: 'road', name: '一千首', description: '', cover: 'coast', trackIds } };
  assert.ok(Buffer.byteLength(JSON.stringify(legacyRecord)) < 32 * 1024);
  const legacy = JSON.stringify({ version: 1, records: [legacyRecord], history: [] });
  const memory = new Map([[LIBRARY_KEY, legacy]]);
  const migrated = await loadLibrary({ getItem: async key => memory.get(key) ?? null, setItem: async (key, value) => { memory.set(key, value); } }, base());
  assert.equal(ids(migrated.library).length, 1000); assert.equal(memory.get(MIGRATION_BACKUP_KEY), legacy);
  assert.ok(Buffer.byteLength(JSON.stringify(migrated.library.records[0])) > 32 * 1024);
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'yinxinle-v2-large-'));
  const server = await createSyncServer({ accessKey: 'integration-test-secret', dataDir }); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await rm(dataDir, { recursive: true, force: true }); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const remote = await exchange({ url: `http://127.0.0.1:${address.port}`, key: 'integration-test-secret', enabled: true }, 'phone', migrated.library.records);
  assert.deepEqual(selectLibrary(remote).playlists[0].trackIds, trackIds);
});
test('over-limit merged playlist is rejected atomically by client and server', async t => {
  const build = (prefix: string): Library => migrateLibrary({ version: 1, history: [], records: [{ ...base().records[0], data: { id: 'road', name: '大歌单', description: '', cover: 'coast', trackIds: Array.from({ length: 3000 }, (_, i) => `${prefix}-${'x'.repeat(90)}-${i}`) } }] });
  const a = build('phone'), b = build('tablet');
  assert.ok(a.records.every(record => isRecord(record))); assert.ok(b.records.every(record => isRecord(record)));
  assert.throws(() => combine(a, b), /超出容量/);
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'yinxinle-v2-overflow-'));
  const server = await createSyncServer({ accessKey: 'integration-test-secret', dataDir }); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await rm(dataDir, { recursive: true, force: true }); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const config = { url: `http://127.0.0.1:${address.port}`, key: 'integration-test-secret', enabled: true };
  await exchange(config, 'phone', a.records);
  const before = await readFile(path.join(dataDir, 'library.json'), 'utf8');
  await assert.rejects(exchange(config, 'tablet', b.records), /同步服务返回错误/);
  assert.equal(await readFile(path.join(dataDir, 'library.json'), 'utf8'), before);
  assert.deepEqual(await exchange(config, 'phone', []), a.records);
});
