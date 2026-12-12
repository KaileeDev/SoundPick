import assert from 'node:assert/strict';
import test from 'node:test';
import { lookupRecordingPage } from './recording-lookup';

function transport() {
  const calls: { signal: AbortSignal; release: () => void }[] = [];
  const fetchImpl = ((_url: RequestInfo | URL, init: RequestInit) => new Promise<Response>((resolve, reject) => {
    const signal = init.signal!;
    signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    calls.push({ signal, release: () => resolve(new Response('{"status":1,"data":{"total":0,"lists":[]}}')) });
  })) as typeof fetch;
  const lookup = (controller: AbortController, query = '歌名 歌手') =>
    lookupRecordingPage('kg', query, { fetchImpl, signal: controller.signal });
  return { calls, lookup };
}

test('an artwork deadline leaves the identical playback lookup alive without retaining a stale page', async () => {
  const { calls, lookup } = transport();
  const art = new AbortController(), song = new AbortController();
  const cover = lookup(art), track = lookup(song);
  assert.equal(calls.length, 1);
  art.abort();
  await assert.rejects(cover, { name: 'AbortError' });
  assert.equal(calls[0].signal.aborted, false);
  calls[0].release();
  assert.equal((await track).total, 0);
  const retry = lookup(song);
  assert.equal(calls.length, 2);
  calls[1].release();
  await retry;
});

test('only the last cancellation aborts a shared request, with other queries and transports isolated', async () => {
  const { calls, lookup } = transport(), other = transport();
  const a = new AbortController(), b = new AbortController(), c = new AbortController();
  const first = lookup(a), second = lookup(b), different = lookup(c, '不同的歌'), isolated = other.lookup(c);
  assert.equal(calls.length, 2);
  assert.equal(other.calls.length, 1);
  b.abort();
  assert.equal(calls[0].signal.aborted, false);
  a.abort();
  assert.equal(calls[0].signal.aborted, true);
  await Promise.all([first, second].map(p => assert.rejects(p, { name: 'AbortError' })));
  await assert.rejects(lookup(a), { name: 'AbortError' });
  assert.equal(calls.length, 2);
  calls[1].release(); other.calls[0].release();
  await Promise.all([different, isolated]);
});
