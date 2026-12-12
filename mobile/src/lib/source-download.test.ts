import test from 'node:test';
import assert from 'node:assert/strict';
import { downloadSource, sourceUpdateURL } from './source-download';
import { decodeStoredSources } from './sources';
import { decodeChecks, safeSourceMessage } from './source-diagnostics';
test('URL source imports reject HTML and HTTP errors; source origin survives storage', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response('<!doctype html><html>login</html>');
    await assert.rejects(downloadSource('https://example.com/raw.js'), /网页/);
    globalThis.fetch = async () => new Response('blocked', { status: 403 });
    await assert.rejects(downloadSource('https://example.com/raw.js'), /403/);
    globalThis.fetch = async () => new Response('/*!\n * @name 下载验证\n */\nlx.send("inited", {});');
    const source = await downloadSource('https://example.com/raw.js');
    assert.equal(source.name, '下载验证');
    assert.equal(decodeStoredSources(JSON.stringify({ version: 1, scripts: [source] })).scripts[0].originURL, source.originURL);
    await assert.rejects(downloadSource('http://example.com/raw.js'), /HTTPS/);
    await assert.rejects(downloadSource('https://localhost/raw.js'), /局域网/);
  } finally { globalThis.fetch = original; }
});
test('diagnostics retain platform-stage results without query credentials', () => {
  const message = safeSourceMessage('HTTP https://example.com/path?token=secret token=private');
  assert.ok(!message.includes('secret')); assert.ok(!message.includes('private'));
  const checks = decodeChecks(JSON.stringify([{ sourceId:'abc', stage:'playback', ok:true, platform:'kw', at:123, message:'progress advanced' }, { stage:'other' }]));
  assert.equal(checks.length, 1); assert.equal(checks[0].platform, 'kw'); assert.deepEqual(decodeChecks('bad'), []);
});

test('saved Jiexiang release links follow the current publisher file without changing unrelated origins', () => {
  const raw = 'https://raw.githubusercontent.com/haonanren118/jiexiang-Music-Source/main/';
  const gitee = 'https://gitee.com/yygitee118/jiexiang-Music-Source/raw/main/';
  const current = encodeURIComponent('杰翔音乐源.js');
  const pinned = encodeURIComponent('杰翔音乐源-2.4.3.js');
  assert.equal(sourceUpdateURL(raw + pinned), raw + current);
  assert.equal(sourceUpdateURL(gitee + encodeURIComponent('历史版本') + '/' + pinned), gitee + current);
  assert.equal(sourceUpdateURL(raw + pinned + '?token=example'), raw + pinned + '?token=example');
  assert.equal(sourceUpdateURL('https://example.com/' + pinned), 'https://example.com/' + pinned);
  assert.equal(sourceUpdateURL(), '');
});
