import test from 'node:test';
import assert from 'node:assert/strict';
import { checkRelease, packages, selectRelease, startupRelease } from './app-update';

function release(tag_name: string, name = packages.android) {
  return { tag_name, draft: false, prerelease: false, assets: [{ name, state: 'uploaded', size: 100, digest: 'sha256:' + 'a'.repeat(64) }] };
}

test('updates compare numeric versions and pin the repository and platform', () => {
  const data = [release('v0.10.0'), release('v0.9.9'), release('v1.0.0', packages.mac)];
  assert.deepEqual(selectRelease(data, '0.6.1', 'android'), {
    version: '0.10.0', name: packages.android, size: 100, digest: 'a'.repeat(64),
    url: 'https://github.com/KaileeDev/SoundPick/releases/download/v0.10.0/' + packages.android,
  });
  assert.equal(selectRelease(data, '0.10.0', 'android'), null);
  assert.equal(selectRelease(data, '0.6.1', 'mac')?.version, '1.0.0');
  assert.equal(selectRelease([release('1.0.0', packages.legacy)], '0.6.1', 'ios'), null);
});
test('drafts, previews, empty packages and invalid tags never prompt', () => {
  assert.equal(selectRelease([null, { ...release('1.0.0'), draft: true },
    { ...release('2.0.0'), prerelease: true }, release('3.0.0-beta'), release('4.0.0/other'),
    { ...release('5.0.0'), assets: [] }], '0.6.1', 'android'), null);
});
test('unavailable GitHub does not interrupt startup', async t => {
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('offline'); });
  assert.equal(await checkRelease('0.6.1', 'android', new AbortController().signal), null);
});
test('requires a bounded package with SHA-256 and ignores external URLs', () => {
  const entry = release('v0.6.3');
  const asset = entry.assets[0];
  for (const change of [{ size: -1 }, { size: 999999999 }, { digest: '' }, { digest: 'md5:abc' }]) {
    assert.equal(selectRelease([{ ...entry, assets: [{ ...asset, ...change }] }], '0.6.2', 'android'), null);
  }
  const data = [{ ...entry, assets: [{ ...asset, browser_download_url: 'https://example.org' }] }];
  assert.equal(selectRelease(data, '0.6.2', 'android')?.url, 'https://github.com/KaileeDev/SoundPick/releases/download/v0.6.3/' + packages.android);
  assert.equal(selectRelease(data, '0.6.3', 'android'), null);
});

const flush = () => new Promise<void>(resolve => setImmediate(resolve));
const ready = () => new Response(JSON.stringify([release('v0.6.8')]));

test('cold start waits for active, retains a background response and never prompts twice', async t => {
  const run = t.mock.method(globalThis, 'fetch', async () => ready());
  const shown: string[] = [];
  const check = startupRelease('0.6.7', 'android', row => shown.push(row.version));
  t.after(() => check.dispose());
  check.visibility(false);
  assert.equal(run.mock.callCount(), 0);
  check.visibility(true);
  check.visibility(true);
  check.visibility(false);
  await flush();
  assert.equal(shown.length, 0);
  check.visibility(true);
  check.visibility(false);
  check.visibility(true);
  assert.deepEqual(shown, ['0.6.8']);
  assert.equal(run.mock.callCount(), 1);
});

test('offline and transient server errors retry only in foreground with bounded delays', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    if (++calls === 1) throw Error('not connected');
    return calls === 2 ? new Response(null, { status: 503 }) : ready();
  });
  const shown: string[] = [];
  const check = startupRelease('0.6.7', 'android', row => shown.push(row.version));
  t.after(() => check.dispose());
  check.visibility(true);
  await flush();
  t.mock.timers.tick(1999);
  assert.equal(calls, 1);
  check.visibility(false);
  t.mock.timers.tick(15000);
  assert.equal(calls, 1);
  check.visibility(true);
  await flush();
  assert.equal(calls, 2);
  t.mock.timers.tick(7999);
  assert.equal(calls, 2);
  t.mock.timers.tick(1);
  await flush();
  assert.deepEqual(shown, ['0.6.8']);
  assert.equal(calls, 3);
});

test('expired requests cannot win a retry and unmount aborts the current check', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  const attempts: {signal: AbortSignal; resolve: (value: Response) => void}[] = [];
  t.mock.method(globalThis, 'fetch', (_url: string, init: {signal: AbortSignal}) =>
    new Promise<Response>(resolve => attempts.push({ signal: init.signal, resolve })));
  const shown: string[] = [];
  const check = startupRelease('0.6.7', 'android', row => shown.push(row.version));
  check.visibility(true);
  t.mock.timers.tick(10000);
  assert.equal(attempts[0].signal.aborted, true);
  t.mock.timers.tick(2000);
  attempts[0].resolve(ready());
  await flush();
  check.dispose();
  assert.equal(attempts[1].signal.aborted, true);
  attempts[1].resolve(ready());
  t.mock.timers.tick(60000);
  await flush();
  assert.equal(attempts.length, 2);
  assert.deepEqual(shown, []);
});

test('permanent errors, rate limits and valid current manifests stop immediately, offline stops after three checks', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  for (const code of [200, 403, 429, 503, 0]) {
    let calls = 0;
    const fetcher = t.mock.method(globalThis, 'fetch', async () => {
      calls++;
      if (!code) throw Error('offline');
      return new Response('[]', { status: code, headers: code === 503 ? { 'retry-after': '120' } : {} });
    });
    const check = startupRelease('0.6.7', 'android', () => assert.fail('unexpected prompt'));
    check.visibility(true);
    for (let i = 0; i < 5; i++) { await flush(); t.mock.timers.tick(30000); }
    check.visibility(false);
    check.visibility(true);
    check.dispose();
    fetcher.mock.restore();
    assert.equal(calls, code ? 1 : 3);
  }
});
