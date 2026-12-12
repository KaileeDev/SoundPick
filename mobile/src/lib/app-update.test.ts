import test from 'node:test';
import assert from 'node:assert/strict';
import { checkRelease, packages, selectRelease } from './app-update';

function release(tag_name: string, name = packages.android) {
  return { tag_name, draft: false, prerelease: false, assets: [{ name, state: 'uploaded', size: 100 }] };
}

test('updates compare numeric versions and pin the repository and platform', () => {
  const data = [release('v0.10.0'), release('v0.9.9'), release('v1.0.0', packages.mac)];
  assert.deepEqual(selectRelease(data, '0.6.1', 'android'), {
    version: '0.10.0', url: 'https://github.com/KaileeDev/SoundPick/releases/tag/v0.10.0',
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
