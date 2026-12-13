// Exercise the download and installer boundaries without invoking a system installer.
import { buildSync } from 'esbuild';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

function load(path, mocks) {
  const mod = { exports: {} };
  const { outputFiles } = buildSync({
    entryPoints: [fileURLToPath(new URL('../src/lib/' + path + '.ts', import.meta.url))],
    bundle: true, format: 'cjs', platform: 'node', write: false, external: Object.keys(mocks),
  });
  new Function('module', 'require', outputFiles[0].text)(mod, name => mocks[name]);
  return mod.exports;
}
const data = process.argv[2] ? readFileSync(process.argv[2]) : Buffer.alloc(820019, 23);
const item = { size: data.length, digest: createHash('sha256').update(data).digest('hex'), name: 'test.apk', url: 'https://example.org/test.apk' };
let removed = 0, cancelled = false, status = 200;
const files = {
  cacheDirectory: 'file:///cache/',
  async deleteAsync() { removed++; },
  createDownloadResumable(url, uri, options, progress) {
    return {
      async cancelAsync() { cancelled = true; },
      async downloadAsync() { progress({ totalBytesWritten: data.length }); return { status }; },
    };
  },
  async getContentUriAsync() { return 'content://test/verified.apk'; },
};
let digests = 0, present = true, duringDigest = () => {};
class File {
  constructor(uri) { assert.equal(uri, 'file:///cache/soundpick-test.apk'); }
  get exists() { return present; }
  get size() { return data.length; }
  async digest(algorithm) {
    assert.equal(algorithm, 'SHA-256');
    digests++;
    duringDigest();
    return createHash('sha256').update(data).digest('hex');
  }
}
const fs = { 'expo-file-system/legacy': files, 'expo-file-system': { File } };
const { downloadUpdate, verifyUpdate } = load('update-download', fs);
const controller = new AbortController();
const progress = [];
const run = (params, onProgress = () => {}) => downloadUpdate({ ...item, ...params }, controller.signal, onProgress);
const uri = await run({}, n => progress.push(n));
assert.deepEqual(progress, [99, 100]);
assert.equal(uri, 'file:///cache/soundpick-test.apk');
assert.equal(digests, 1);
const retry = () => verifyUpdate(uri, item, controller.signal, () => {});
await retry();
assert.equal(digests, 2);
present = false;
await assert.rejects(retry(), /大小不符/);
present = true;
assert.equal(digests, 2);
let intent;
await load('install-update.android', { ...fs, 'expo-intent-launcher': { startActivityAsync(...args) { intent = args; } } }).installUpdate(uri);
assert.deepEqual(intent, ['android.intent.action.VIEW', { data: 'content://test/verified.apk', flags: 1, type: 'application/vnd.android.package-archive' }]);
let shared;
await load('install-update', { 'expo-sharing': { isAvailableAsync: () => true, shareAsync: value => { shared = value; } } }).installUpdate(uri);
assert.equal(shared, uri);
await assert.rejects(run({digest: '0'.repeat(64)}), /校验失败/);
await assert.rejects(run({size: data.length + 1}), /大小不符/);
status = 404;
await assert.rejects(run({}), /下载失败/);
status = 200;
const abortDuringHash = new AbortController();
duringDigest = () => abortDuringHash.abort();
await assert.rejects(downloadUpdate(item, abortDuringHash.signal, () => {}), /已取消/);
duringDigest = () => { throw new Error('native read failed'); };
await assert.rejects(run({}), /native read failed/);
duringDigest = () => {};
await run({});
const count = digests;
cancelled = false;
await assert.rejects(run({}, () => controller.abort()), /已取消/);
assert.equal(digests, count);
assert.ok(cancelled);
assert.equal(removed, 14);
console.log('PASS download, integrity, installer, share, invalid digest, size, HTTP and cancellation');
