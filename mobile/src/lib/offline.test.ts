import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { DownloadDependencies, DownloadQueue, decodeDownloadJobs } from './download-queue';
import { audioSignature, decodeAudioEntries, ownedAudioUri, MAX_AUDIO_BYTES } from './offline-state';
import { downloadableURL, receiveAudio } from './audio-transfer';
import { Track } from './model';

const track = (id: string): Track => ({ id, title: id, artist: '', album: '', duration: 48, cover: 'coast', source: 'url', url: `https://audio.example.test/${id}.wav` });
const until = async (predicate: () => boolean) => { const deadline = Date.now() + 2000; while (!predicate()) { if (Date.now() > deadline) throw new Error('state did not settle'); await new Promise(r => setTimeout(r, 2)); } };
const storage = () => { const values = new Map<string, string>(); return { values, getItem: async (key: string) => values.get(key) || null, setItem: async (key: string, value: string) => { values.set(key, value); } }; };
test('file manifests retain kind and sizes, reject corruption, and deletion paths stay inside owned directories', () => {
  const entry = { id: 'local-a', kind: 'import', name: 'a.wav', bytes: 32, addedAt: 1, mime: 'audio/wav' };
  assert.deepEqual(decodeAudioEntries(JSON.stringify({ version: 1, entries: [entry] }))['local-a'], entry);
  for (const raw of ['null', '{broken', JSON.stringify({ version: 2, entries: [] }), JSON.stringify({ version: 1, entries: [{ ...entry, bytes: -1 }] })]) assert.throws(() => decodeAudioEntries(raw));
  const roots = ['file:///private/app/Documents/music', 'file:///private/app/Documents/offline'];
  assert.equal(ownedAudioUri('file:///private/app/Documents/music/local-a.wav', roots), true);
  for (const uri of ['file:///Users/person/Music/a.wav', 'file:///private/app/Documents/music/../original.wav', 'file:///private/app/Documents/music/%2e%2e%2foriginal.wav', 'file:///private/app/Documents/music-other/a.wav', 'https://example.com/a.wav']) assert.equal(ownedAudioUri(uri, roots), false);
});
test('audio signatures reject web pages and download URLs reject credentials and local targets', () => {
  assert.equal(audioSignature(new TextEncoder().encode('<html>not audio</html>')), null);
  for (const value of ['http://example.com/a.mp3', 'https://u:p@example.com/a.mp3', 'https://127.1/a.mp3', 'file:///a.wav']) assert.throws(() => downloadableURL(value));
  assert.equal(downloadableURL('https://example.com/a.wav'), 'https://example.com/a.wav');
});
test('streaming transfer checks real bytes, caps unknown-size streams, rejects truncated/text/HTTP responses, and supports abort', async () => {
  const wav = new Uint8Array(await readFile(new URL('../../assets/audio/coast.wav', import.meta.url)));
  const controller = new AbortController(), progress: number[] = [];
  const fetchBytes = async () => new Response(wav, { headers: { 'Content-Type': 'audio/wav', 'Content-Length': String(wav.length) } });
  const received = await receiveAudio('https://example.com/a.wav', { signal: controller.signal, fetchImpl: fetchBytes as typeof fetch, onProgress: n => progress.push(n) });
  assert.deepEqual(received.bytes, wav); assert.equal(progress.at(-1), wav.length);
  for (const response of [new Response('missing', { status: 404 }), new Response('html', { headers: { 'Content-Type': 'text/html' } }), new Response(wav, { headers: { 'Content-Length': String(wav.length + 2) } }), new Response(wav, { headers: { 'Content-Length': String(MAX_AUDIO_BYTES + 1) } })]) await assert.rejects(receiveAudio('https://example.com/a.wav', { signal: controller.signal, fetchImpl: (async () => response) as typeof fetch }));
  const chunk = new Uint8Array(1024 * 1024);
  await assert.rejects(receiveAudio('https://example.com/a.wav', { signal: controller.signal, fetchImpl: (async () => new Response(new ReadableStream({ pull(c) { c.enqueue(chunk); } }))) as typeof fetch }), /50 MiB/);
  controller.abort(); await assert.rejects(receiveAudio('https://example.com/a.wav', { signal: controller.signal, fetchImpl: fetchBytes as typeof fetch }), /暂停/);
});
test('queue restoration pauses incomplete jobs and never saves expiring resolved URLs in job metadata', () => {
  const job = { id: 'a', track: track('a'), state: 'downloading', received: 20, total: 100, error: '', addedAt: 1 };
  assert.equal(decodeDownloadJobs(JSON.stringify({ version: 1, jobs: [job] }))[0].state, 'paused');
  assert.equal(decodeDownloadJobs(JSON.stringify({ version: 1, jobs: [job] }))[0].received, 0);
  assert.throws(() => decodeDownloadJobs(JSON.stringify({ version: 1, jobs: [job, job] })));
  assert.throws(() => decodeDownloadJobs(JSON.stringify({ version: 1, jobs: [{ ...job, track: { ...track('a'), url: 'javascript:alert(1)' } }] })));
});
function dependencies(overrides: Partial<DownloadDependencies> = {}) {
  const db = storage(), saved: string[] = [], order: string[] = [];
  const deps: DownloadDependencies = { storage: db, resolve: async t => ({ url: t.url! }), transfer: async (url, _signal, progress) => { order.push(url); progress(12, 24); return { bytes: new Uint8Array(24), mime: 'audio/wav' }; }, save: async t => { saved.push(t.id); }, ...overrides };
  return { db, saved, order, queue: new DownloadQueue(deps) };
}
test('a failing job does not block later jobs; explicit retry works without duplicate queue items', async () => {
  let fail = true;
  const fixture = dependencies({ transfer: async url => { if (url.includes('/a.wav') && fail) throw new Error('offline https://audio.example.test/a.wav?token=transient key=secret'); return { bytes: new Uint8Array(24), mime: 'audio/wav' }; } });
  await fixture.queue.init(); fixture.queue.enqueue(track('a')); fixture.queue.enqueue(track('a')); fixture.queue.enqueue(track('b'));
  await until(() => fixture.queue.getSnapshot().jobs[1]?.state === 'completed');
  assert.deepEqual(fixture.saved, ['b']); assert.equal(fixture.queue.getSnapshot().jobs.length, 2);
  assert.doesNotMatch(fixture.queue.getSnapshot().jobs[0].error, /transient|secret/);
  fail = false; fixture.queue.retry('a'); await until(() => fixture.queue.getSnapshot().jobs[0].state === 'completed');
  assert.deepEqual(fixture.saved, ['b', 'a']); fixture.queue.dispose();
});
test('pause/removal aborts an unresolved job and its late success cannot save files or block the next job', async () => {
  let release: ((r: { url: string }) => void) | undefined;
  const fixture = dependencies({ resolve: t => t.id === 'a' ? new Promise(resolve => { release = resolve; }) : Promise.resolve({ url: t.url! }) });
  await fixture.queue.init(); fixture.queue.enqueue(track('a')); await until(() => !!release); fixture.queue.enqueue(track('b')); fixture.queue.pause('a');
  await until(() => fixture.queue.getSnapshot().jobs[1].state === 'completed'); release!({ url: track('a').url! });
  await new Promise(r => setTimeout(r, 5)); assert.deepEqual(fixture.saved, ['b']); assert.equal(fixture.queue.getSnapshot().jobs[0].state, 'paused');
  fixture.queue.remove('a'); assert.equal(fixture.queue.getSnapshot().jobs.length, 1); fixture.queue.dispose();
});
test('clearing an offline copy invalidates completed status, and reopening never auto-starts transfers', async () => {
  const fixture = dependencies(); await fixture.queue.init(); fixture.queue.enqueue(track('a')); await until(() => fixture.saved.length === 1);
  await until(() => fixture.queue.getSnapshot().jobs[0].state === 'completed'); fixture.queue.invalidate(['a']);
  assert.equal(fixture.queue.getSnapshot().jobs[0].state, 'paused');
  await new Promise(r => setTimeout(r, 5)); fixture.queue.dispose();
  let resolved = 0;
  const reopened = new DownloadQueue({ storage: fixture.db, resolve: async t => { resolved++; return { url: t.url! }; }, transfer: async () => ({ bytes: new Uint8Array(1), mime: '' }), save: async () => {} });
  await reopened.init(); assert.equal(reopened.getSnapshot().jobs[0].state, 'paused'); assert.equal(resolved, 0); reopened.dispose();
});
test('a failed queue reread preserves existing jobs and forbids overwriting durable state', async () => {
  const db = storage(); let rejectRead = false;
  const queue = new DownloadQueue({ storage: { ...db, getItem: async key => { if (rejectRead) throw new Error('temporary read failure'); return db.getItem(key); } }, resolve: async t => ({ url: t.url! }), transfer: async () => ({ bytes: new Uint8Array(24), mime: 'audio/wav' }), save: async () => {} });
  await queue.init(); queue.enqueue(track('a')); await until(() => queue.getSnapshot().jobs[0]?.state === 'completed');
  await new Promise(r => setTimeout(r, 5)); const before = db.values.get('yinxinle.downloads.v1'); rejectRead = true;
  await queue.init(); assert.equal(queue.getSnapshot().jobs[0].id, 'a'); assert.match(queue.getSnapshot().error, /read failure/); assert.throws(() => queue.enqueue(track('b')), /尚未就绪/);
  assert.equal(db.values.get('yinxinle.downloads.v1'), before); rejectRead = false; await queue.init(); assert.equal(queue.getSnapshot().jobs[0].id, 'a'); queue.dispose();
});
