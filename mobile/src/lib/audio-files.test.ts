/// <reference types="node" />
import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import type { DocumentPickerAsset } from 'expo-document-picker';
import type { Track } from './model';
import type { AudioEntry, AudioInventoryEntry } from './offline-state';

const ENTRIES = 'yinxinle.audio-files.v1', LEGACY = 'yinxinle.files.v1';
const DOCUMENT = 'file:///app/Documents/', CACHE = 'file:///app/Cache/';
type AudioFiles = typeof import('./audio-files');
type Part = string | { uri: string };
type Mutation = { kind: 'put' | 'delete'; id: string; blob?: Blob };
type Request = { result?: unknown; error?: Error; onsuccess?: () => void; onerror?: () => void; onupgradeneeded?: () => void };
type ObjectStore = { get: (id: string) => Request; put: (blob: Blob, id: string) => void; delete: (id: string) => void; openCursor: () => Request };
type Transaction = { objectStore: () => ObjectStore; oncomplete?: () => void; onerror?: () => void; onabort?: () => void; error?: Error };
type Hooks = {
  beforeStorageWrite?: (key: string, value: string) => void | Promise<void>;
  afterStorageWrite?: (key: string, value: string) => void | Promise<void>;
  writeFile?: (uri: string, bytes: Uint8Array) => void | Promise<void>;
  moveFile?: (source: string, target: string) => void | Promise<void>;
  idbMutation?: (mutation: Mutation) => void;
};

// This only compiles the test subject in memory. No Expo/app bundle or output file is produced.
const compiled = build({
  entryPoints: [fileURLToPath(new URL('./audio-files.ts', import.meta.url))],
  bundle: true, platform: 'node', format: 'cjs', target: 'node22', write: false,
  external: ['react-native', 'expo-document-picker', 'expo-file-system', 'expo-image-manipulator', '@react-native-async-storage/async-storage'],
}).then(result => result.outputFiles[0].text);

function wav(seed = 0): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(48), view = new DataView(bytes.buffer);
  for (const [at, value] of [[0, 'RIFF'], [8, 'WAVE'], [12, 'fmt '], [36, 'data']] as const) bytes.set(new TextEncoder().encode(value), at);
  view.setUint32(4, 40, true); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, 48000, true); view.setUint32(28, 96000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); view.setUint32(40, 4, true);
  bytes[44] = seed; return bytes;
}
const track = (id = 'download-a'): Track => ({ id, title: '音频 A', artist: '测试', album: '', duration: 1, cover: 'coast', source: 'url', url: 'https://example.test/a.wav' });
const entry = (overrides: Partial<AudioEntry> = {}): AudioEntry => ({ id: 'download-a', kind: 'download', name: '音频 A', bytes: 48, addedAt: 10, mime: 'audio/wav', ...overrides });
const selected = (value: AudioEntry): AudioInventoryEntry => ({ ...value, exists: true, orphan: false });
const rawEntries = (...values: AudioEntry[]) => JSON.stringify({ version: 1, entries: values });
function deferred() { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; }

async function fixture(os: 'ios' | 'web' = 'ios') {
  const hooks: Hooks = {}, values = new Map<string, string>(), files = new Map<string, Uint8Array>(), blobs = new Map<string, Blob>();
  const directories = new Set([DOCUMENT, CACHE]), deleted: string[] = [], writes: string[] = [], failedDeletes = new Set<string>();
  let picked: { canceled: false; assets: DocumentPickerAsset[] } | { canceled: true; assets: null } = { canceled: false, assets: [] };
  let reads = 0;
  const join = (parts: Part[]) => parts.map((part, i) => { const uri = typeof part === 'string' ? part : part.uri; return i ? uri.replace(/^\/+/, '') : uri; }).reduce((result, part) => result ? `${result.replace(/\/+$/, '')}/${part}` : part, '');
  class File {
    uri: string;
    constructor(...parts: Part[]) { this.uri = join(parts); }
    get exists() { return files.has(this.uri); }
    get size() { return files.get(this.uri)?.length || 0; }
    get name() { return this.uri.split('/').at(-1) || ''; }
    async bytes() { reads++; const bytes = files.get(this.uri); if (!bytes) throw new Error('file missing'); return bytes.slice(); }
    async write(content: Uint8Array | ArrayBuffer | string) {
      const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content instanceof Uint8Array ? content : new Uint8Array(content);
      writes.push(this.uri);
      if (hooks.writeFile) await hooks.writeFile(this.uri, bytes);
      else files.set(this.uri, bytes.slice());
    }
    delete() { if (failedDeletes.has(this.uri)) throw new Error('file deletion failed'); deleted.push(this.uri); files.delete(this.uri); }
    create() { if (this.exists) throw new Error('file already exists'); files.set(this.uri, new Uint8Array()); }
    async move(destination: File | Directory) {
      const next = destination instanceof Directory ? join([destination, this.name]) : destination.uri;
      const bytes = files.get(this.uri); if (!bytes) throw new Error('file missing');
      if (files.has(next)) throw new Error('destination already exists');
      await hooks.moveFile?.(this.uri, next);
      files.set(next, bytes); files.delete(this.uri); this.uri = next;
    }
  }
  class Directory {
    uri: string;
    constructor(...parts: Part[]) { this.uri = join(parts); }
    get exists() { return directories.has(this.uri) || [...files.keys()].some(uri => uri.startsWith(this.uri.replace(/\/$/, '') + '/')); }
    create() { directories.add(this.uri); }
    list() { const root = this.uri.replace(/\/$/, '') + '/'; return [...files.keys()].filter(uri => uri.startsWith(root) && !uri.slice(root.length).includes('/')).map(uri => new File(uri)); }
  }
  const storage = {
    getItem: async (key: string) => values.get(key) ?? null,
    setItem: async (key: string, value: string) => { await hooks.beforeStorageWrite?.(key, value); values.set(key, value); await hooks.afterStorageWrite?.(key, value); },
  };
  function database() {
    return {
      close() {}, createObjectStore() {},
      transaction(_name: string, mode?: string) {
        const mutations: Mutation[] = [];
        const tx: Transaction = {
          objectStore: () => ({
            get(id) { const request: Request = {}; queueMicrotask(() => { request.result = blobs.get(id); request.onsuccess?.(); }); return request; },
            put(blob, id) { mutations.push({ kind: 'put', blob, id }); },
            delete(id) { mutations.push({ kind: 'delete', id }); },
            openCursor() {
              const request: Request = {}, rows = [...blobs]; let at = 0;
              const next = () => queueMicrotask(() => { const row = rows[at++]; request.result = row ? { key: row[0], value: row[1], continue: next } : null; request.onsuccess?.(); });
              next(); return request;
            },
          }),
        };
        queueMicrotask(() => {
          try {
            if (mode === 'readwrite') {
              for (const mutation of mutations) hooks.idbMutation?.(mutation);
              // IndexedDB applies a readwrite transaction atomically, including failure rollback.
              for (const mutation of mutations) { if (mutation.kind === 'put') blobs.set(mutation.id, mutation.blob!); else blobs.delete(mutation.id); }
            }
            tx.oncomplete?.();
          } catch { tx.error = new Error('IDB transaction failed'); tx.onerror?.(); }
        });
        return tx;
      },
    };
  }
  const indexedDB = { open() { const request: Request = { result: database() }; queueMicrotask(() => request.onsuccess?.()); return request; } };
  const modules: Record<string, unknown> = {
    'react-native': { Platform: { OS: os } },
    'expo-document-picker': { getDocumentAsync: async () => picked },
    'expo-file-system': { File, Directory, Paths: { document: new Directory(DOCUMENT), cache: new Directory(CACHE), availableDiskSpace: 1024 ** 3 } },
    'expo-image-manipulator': { ImageManipulator: { manipulate() { throw new Error('unexpected artwork operation'); } }, SaveFormat: { JPEG: 'jpeg' } },
    '@react-native-async-storage/async-storage': storage,
  };
  const module = { exports: {} };
  runInNewContext(await compiled, {
    module, exports: module.exports,
    require: (name: string) => { if (!(name in modules)) throw new Error(`unexpected module: ${name}`); return modules[name]; },
    indexedDB, navigator: {}, URL, Blob, Uint8Array, ArrayBuffer, DataView, TextEncoder, TextDecoder, AbortController, DOMException,
    setTimeout, clearTimeout, queueMicrotask,
  }, { filename: 'audio-files.test-subject.cjs' });
  const api = module.exports as AudioFiles;
  const pick = (assets: DocumentPickerAsset[]) => { picked = { canceled: false, assets }; };
  const asset = (name: string, bytes = wav(), uri = CACHE + name): DocumentPickerAsset => { files.set(uri, bytes.slice()); return { name, uri, size: bytes.length, mimeType: 'audio/wav', lastModified: 0 }; };
  const manifest = () => JSON.parse(values.get(ENTRIES) || '{"version":1,"entries":[]}') as { entries: AudioEntry[] };
  return { api, hooks, values, files, blobs, deleted, writes, failedDeletes, pick, asset, manifest, readCount: () => reads };
}

test('native partial write rejection removes temporary and final copies without touching originals', async () => {
  const f = await fixture(), original = 'file:///external/Music/original.wav'; f.files.set(original, wav(1));
  f.hooks.writeFile = (uri, bytes) => { f.files.set(uri, bytes.slice(0, 6)); throw new Error('disk full after partial write'); };
  await assert.rejects(f.api.saveDownloadedAudio(track(), wav(), 'audio/wav', {}, new AbortController().signal));
  assert.deepEqual([...f.files.keys()], [original]); assert.equal(f.manifest().entries.length, 0);
  assert.equal((await f.api.audioInventory([])).length, 0); assert.ok(f.writes.length);
});

test('an online song without a local copy does not wait for an unrelated file write', async () => {
  const f = await fixture(), started = deferred(), release = deferred();
  f.hooks.writeFile = async (uri, bytes) => { started.resolve(); await release.promise; f.files.set(uri, bytes.slice()); };
  const write = f.api.saveDownloadedAudio(track(), wav(), 'audio/wav', {}, new AbortController().signal);
  await started.promise;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([f.api.storedAudio('online-no-copy'), new Promise<string>(resolve => { timer = setTimeout(() => resolve('blocked'), 300); })]);
    assert.equal(result, null);
  } finally { clearTimeout(timer); release.resolve(); await write; }
  assert.ok(await f.api.storedAudio('download-a'), 'committed local copies remain readable');
});

test('the fast online path retains legacy browser audio without a manifest entry', async () => {
  const f = await fixture('web');
  f.blobs.set('legacy-song', new Blob([wav()], { type: 'audio/wav' }));
  const result = await f.api.storedAudio('legacy-song');
  assert.ok(result?.uri.startsWith('blob:'));
  URL.revokeObjectURL(result!.uri);
});

test('native manifest write failure removes this save attempt and preserves previous metadata/files', async () => {
  const f = await fixture(), old = entry({ id: 'old-a', uri: DOCUMENT + 'offline/old.wav' });
  f.values.set(ENTRIES, rawEntries(old)); f.files.set(old.uri!, wav(3));
  f.hooks.beforeStorageWrite = key => { if (key === ENTRIES) throw new Error('manifest quota'); };
  await assert.rejects(f.api.saveDownloadedAudio(track(), wav(), 'audio/wav', {}, new AbortController().signal));
  assert.deepEqual([...f.files.keys()], [old.uri]); assert.deepEqual(f.manifest().entries, [old]);
});

test('web replacement manifest failure restores the old Blob and exact previous entry', async () => {
  const f = await fixture('web'), old = entry({ bytes: 49, quality: 'old-quality' }), original = wav(7);
  f.values.set(ENTRIES, rawEntries(old)); f.blobs.set(old.id, new Blob([original], { type: 'audio/wav' }));
  f.hooks.beforeStorageWrite = key => { if (key === ENTRIES) throw new Error('manifest quota'); };
  await assert.rejects(f.api.saveDownloadedAudio(track(), wav(9), 'audio/wav', { quality: 'new-quality' }, new AbortController().signal));
  assert.ok(f.blobs.has(old.id)); assert.deepEqual(new Uint8Array(await f.blobs.get(old.id)!.arrayBuffer()), original);
  assert.deepEqual(f.manifest().entries, [old]);
});

test('cancellation during web manifest commit restores old Blob and entry without late saving', async () => {
  const f = await fixture('web'), old = entry({ bytes: 49, sourceName: 'old-source' }), original = wav(5), controller = new AbortController();
  f.values.set(ENTRIES, rawEntries(old)); f.blobs.set(old.id, new Blob([original]));
  f.hooks.afterStorageWrite = key => { if (key === ENTRIES && !controller.signal.aborted) controller.abort(); };
  await assert.rejects(f.api.saveDownloadedAudio(track(), wav(6), 'audio/wav', {}, controller.signal));
  assert.ok(f.blobs.has(old.id)); assert.deepEqual(new Uint8Array(await f.blobs.get(old.id)!.arrayBuffer()), original);
  assert.deepEqual(f.manifest().entries, [old]);
});

test('cancellation after the web Blob commit restores the original Blob and removes temporary keys', async () => {
  const f = await fixture('web'), old = entry({ bytes: 49 }), original = wav(2), controller = new AbortController();
  f.values.set(ENTRIES, rawEntries(old)); f.blobs.set(old.id, new Blob([original]));
  f.hooks.idbMutation = mutation => { if (mutation.kind === 'put' && mutation.id === old.id) controller.abort(); };
  await assert.rejects(f.api.saveDownloadedAudio(track(), wav(6), 'audio/wav', {}, controller.signal));
  assert.deepEqual([...f.blobs.keys()], [old.id]); assert.deepEqual(new Uint8Array(await f.blobs.get(old.id)!.arrayBuffer()), original);
  assert.deepEqual(f.manifest().entries, [old]);
});

test('web Blob commit failure after index persistence restores the old entry and Blob', async () => {
  const f = await fixture('web'), old = entry({ bytes: 49 }), original = wav(4);
  f.values.set(ENTRIES, rawEntries(old)); f.blobs.set(old.id, new Blob([original]));
  f.hooks.idbMutation = mutation => { if (mutation.kind === 'put' && mutation.id === old.id) throw new Error('IDB commit failed'); };
  await assert.rejects(f.api.saveDownloadedAudio(track(), wav(6), 'audio/wav', {}, new AbortController().signal));
  assert.deepEqual([...f.blobs.keys()], [old.id]); assert.deepEqual(new Uint8Array(await f.blobs.get(old.id)!.arrayBuffer()), original);
  assert.deepEqual(f.manifest().entries, [old]);
});

test('native final move failure after index persistence rolls back the manifest and temporary file', async () => {
  const f = await fixture(), old = entry({ id: 'old-a', uri: DOCUMENT + 'offline/old.wav' });
  f.values.set(ENTRIES, rawEntries(old)); f.files.set(old.uri!, wav(3));
  f.hooks.moveFile = () => { throw new Error('rename failed'); };
  await assert.rejects(f.api.saveDownloadedAudio(track(), wav(), 'audio/wav', {}, new AbortController().signal));
  assert.deepEqual([...f.files.keys()], [old.uri]); assert.deepEqual(f.manifest().entries, [old]);
});

test('cancellation while native writing is pending cannot leave a late saved file or manifest', async () => {
  const f = await fixture(), started = deferred(), release = deferred(), controller = new AbortController();
  f.hooks.writeFile = async (uri, bytes) => { f.files.set(uri, bytes.slice(0, 6)); started.resolve(); await release.promise; f.files.set(uri, bytes.slice()); };
  const pending = f.api.saveDownloadedAudio(track(), wav(), 'audio/wav', {}, controller.signal);
  await started.promise; controller.abort(); release.resolve(); await assert.rejects(pending);
  assert.equal(f.files.size, 0); assert.equal(f.manifest().entries.length, 0);
});

for (const os of ['ios', 'web'] as const) test(`${os} deletion manifest failure retains the full copy and original index`, async () => {
  const f = await fixture(os), old = entry(os === 'ios' ? { uri: DOCUMENT + 'offline/old.wav' } : {});
  f.values.set(ENTRIES, rawEntries(old)); if (os === 'ios') f.files.set(old.uri!, wav(8)); else f.blobs.set(old.id, new Blob([wav(8)]));
  f.hooks.beforeStorageWrite = key => { if (key === ENTRIES) throw new Error('manifest quota'); };
  const result = await f.api.removeAudioCopies([selected(old)]).catch(() => null);
  if (result) assert.equal(result.removed, 0);
  assert.deepEqual(f.manifest().entries, [old]);
  if (os === 'ios') assert.deepEqual(f.files.get(old.uri!), wav(8)); else { assert.ok(f.blobs.has(old.id)); assert.deepEqual(new Uint8Array(await f.blobs.get(old.id)!.arrayBuffer()), wav(8)); }
});

test('native legacy-index write failure retains files and rolls back the current manifest', async () => {
  const f = await fixture(), old = entry({ uri: DOCUMENT + 'offline/old.wav' });
  f.values.set(ENTRIES, rawEntries(old)); f.values.set(LEGACY, JSON.stringify({ [old.id]: old.uri })); f.files.set(old.uri!, wav(2));
  f.hooks.beforeStorageWrite = key => { if (key === LEGACY) throw new Error('legacy quota'); };
  const result = await f.api.removeAudioCopies([selected(old)]).catch(() => null);
  if (result) assert.equal(result.removed, 0);
  assert.deepEqual(f.files.get(old.uri!), wav(2)); assert.deepEqual(f.manifest().entries, [old]);
  assert.deepEqual(JSON.parse(f.values.get(LEGACY)!), { [old.id]: old.uri });
});

test('web failed Blob deletion restores its entry and does not claim successful removal', async () => {
  const f = await fixture('web'), old = entry(); f.values.set(ENTRIES, rawEntries(old)); f.blobs.set(old.id, new Blob([wav()]));
  f.hooks.idbMutation = mutation => { if (mutation.kind === 'delete') throw new Error('IDB delete failed'); };
  const result = await f.api.removeAudioCopies([selected(old)]).catch(() => null);
  if (result) { assert.equal(result.removed, 0); assert.equal(result.failed, 1); }
  assert.ok(f.blobs.has(old.id)); assert.deepEqual(f.manifest().entries, [old]);
});

test('native failed file deletion restores its index and preserves the copy', async () => {
  const f = await fixture(), old = entry({ uri: DOCUMENT + 'offline/old.wav' });
  f.values.set(ENTRIES, rawEntries(old)); f.files.set(old.uri!, wav()); f.failedDeletes.add(old.uri!);
  const result = await f.api.removeAudioCopies([selected(old)]).catch(() => null);
  if (result) { assert.equal(result.removed, 0); assert.equal(result.failed, 1); }
  assert.ok(f.files.has(old.uri!)); assert.deepEqual(f.manifest().entries, [old]);
});

test('cancel before the first imported asset cleans every picked cache copy and retains unrelated files', async () => {
  const f = await fixture(), controller = new AbortController(), unrelated = CACHE + 'unrelated.wav';
  f.files.set(unrelated, wav(9)); f.pick([f.asset('a.wav'), f.asset('b.wav', wav(2)), f.asset('c.wav', wav(3))]); controller.abort();
  const report = await f.api.importAudioBatch({ signal: controller.signal, knownTrack: () => undefined, onTrack: () => assert.fail('canceled import added a track'), onProgress() {} });
  assert.equal(report.canceled, true); assert.equal(report.completed, 0); assert.equal(f.readCount(), 0);
  assert.deepEqual([...f.files.keys()], [unrelated]);
});

test('cancel after an imported track cleans all unprocessed picker copies without deleting the imported result', async () => {
  const f = await fixture(), controller = new AbortController(), tracks: Track[] = [];
  f.pick([f.asset('a.wav', wav(1)), f.asset('b.wav', wav(2)), f.asset('c.wav', wav(3))]);
  const report = await f.api.importAudioBatch({ signal: controller.signal, knownTrack: () => undefined, onTrack: value => { tracks.push(value); controller.abort(); }, onProgress() {} });
  assert.equal(report.canceled, true); assert.equal(tracks.length, 1);
  assert.equal([...f.files.keys()].filter(uri => uri.startsWith(CACHE)).length, 0);
  assert.equal((await f.api.audioInventory(tracks)).filter(item => item.exists).length, 1);
});

test('rejecting over 500 picked assets cleans all picker copies without reading or importing them', async () => {
  const f = await fixture(), original = 'file:///external/Music/original.wav'; f.files.set(original, wav(8));
  f.pick(Array.from({ length: 501 }, (_, i) => f.asset(`batch-${i}.wav`)));
  await assert.rejects(f.api.importAudioBatch({ signal: new AbortController().signal, knownTrack: () => undefined, onTrack: () => assert.fail('over-limit import added a track'), onProgress() {} }), /500/);
  assert.equal(f.readCount(), 0); assert.deepEqual([...f.files.keys()], [original]); assert.equal(f.manifest().entries.length, 0);
});

test('import and removal manage the app copy while preserving the selected external original', async () => {
  const f = await fixture(), original = 'file:///external/Music/original.wav', tracks: Track[] = [];
  f.pick([f.asset('original.wav', wav(11), original)]);
  const report = await f.api.importAudioBatch({ signal: new AbortController().signal, knownTrack: () => undefined, onTrack: value => tracks.push(value), onProgress() {} });
  assert.equal(report.items[0].status, 'imported'); assert.equal(tracks.length, 1); assert.deepEqual(f.files.get(original), wav(11));
  const inventory = await f.api.audioInventory(tracks); assert.equal(inventory.length, 1); assert.notEqual(inventory[0].uri, original);
  const result = await f.api.removeAudioCopies(inventory); assert.equal(result.removed, 1);
  assert.deepEqual(f.files.get(original), wav(11)); assert.equal(f.deleted.includes(original), false);
});

test('deletion rejects external indexed URIs and shared app copies without removing either file', async () => {
  const f = await fixture(), original = 'file:///external/Music/original.wav', shared = DOCUMENT + 'music/shared.wav';
  const outside = entry({ id: 'local-outside', kind: 'import', uri: original }), first = entry({ id: 'local-first', kind: 'import', uri: shared }), second = entry({ id: 'local-second', kind: 'import', uri: shared });
  f.values.set(ENTRIES, rawEntries(outside, first, second)); f.files.set(original, wav(3)); f.files.set(shared, wav(4));
  const result = await f.api.removeAudioCopies([selected(outside), selected(first)]);
  assert.equal(result.removed, 0); assert.equal(result.failed, 2);
  assert.deepEqual(f.manifest().entries, [outside, first, second]); assert.ok(f.files.has(original)); assert.ok(f.files.has(shared));
  assert.equal(f.deleted.length, 0);
});
