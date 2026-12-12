import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSource, selectSourceQuality, validateDefinitions, decodeStoredSources, SOURCE_LIMIT } from './sources';
import { sourceURL, sourceFetch, sourceHTTP } from './source-http';
import { isRecord, parseBackup, Track, writeRecord } from './model';
const code = '/**\n * @name 测试音源\n * @version 1.0\n * @author 本地测试\n */\nconst 中文 = true;';
test('LX metadata accepts ordinary, documentation and preserved block comments', () => {
  for (const opener of ['/*', '/**', '/*!']) {
    const body = '\uFEFF\n' + code.replace('/**', opener);
    assert.equal(parseSource(body, 'source.js').name, '测试音源');
    assert.equal(parseSource(body, 'source.js').code, body);
  }
  assert.throws(() => parseSource('/* unrelated */\n' + code, 'source.js'), /@name/);
  assert.throws(() => parseSource('/* @name unfinished', 'source.js'));
});
test('LX import checks extension, UTF-8 metadata and byte limit and deduplicates by content', () => {
  const source = parseSource(code, 'demo.js');
  assert.equal(source.name, '测试音源'); assert.equal(source.version, '1.0');
  assert.equal(source.id, parseSource(code, 'copy.JS').id);
  for (const [body, file] of [[code, 'audio.mp3'], ['alert(1)', 'bad.js'], ['/** @name bad */\ufffd', 'bad.js'], [code + 'x'.repeat(SOURCE_LIMIT), 'large.js']]) assert.throws(() => parseSource(body, file));
  const decoded = decodeStoredSources(JSON.stringify({ version: 1, activeId: source.id, scripts: [source] }));
  assert.equal(decoded.activeId, source.id);
  assert.throws(() => decodeStoredSources(JSON.stringify({ version: 1, scripts: [{ ...source, code: code + 'x' }] })));
});
test('initialization only enables advertised supported music platforms and qualities', () => {
  const kw = { type: 'music', actions: ['musicUrl'], qualitys: ['320k', 'flac', 'fake'] };
  assert.deepEqual(validateDefinitions({ kw, bad: kw }).kw.qualitys, ['320k', 'flac']);
  assert.throws(() => validateDefinitions({ kw: { ...kw, actions: ['search'] } }));
  assert.throws(() => validateDefinitions({ kw: { ...kw, qualitys: ['fake'] } }));
  assert.throws(() => validateDefinitions({ local: { ...kw, qualitys: [] } }), /local/);
});
test('script network bridge rejects executable, credentialed and private address URLs', () => {
  for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'https://user:secret@example.com', 'http://localhost:8787', 'http://127.1', 'http://0x7f000001', 'http://10.0.0.1', 'http://172.16.1.2', 'http://192.168.1.2', 'http://[::1]']) assert.throws(() => sourceURL(url));
  assert.equal(sourceURL('https://example.com/music'), 'https://example.com/music');
});
test('localhost in native development does not send catalogue requests through the web preview proxy', async t => {
  const window = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const previousPlatform = process.env.EXPO_OS;
  const previousEnvironment = process.env.NODE_ENV;
  const endpoint = 'https://example.com/music';
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    requests.push(String(input));
    return Response.json({ statusCode: 200, body: '{}' });
  });
  try {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { hostname: 'localhost' } } });
    process.env.NODE_ENV = 'development';
    process.env.EXPO_OS = 'android';
    await sourceFetch(endpoint);
    process.env.EXPO_OS = 'web';
    await sourceFetch(endpoint);
    assert.deepEqual(requests, [endpoint, 'http://127.0.0.1:8788/request']);
  } finally {
    if (window) Object.defineProperty(globalThis, 'window', window);
    else Reflect.deleteProperty(globalThis, 'window');
    if (previousPlatform === undefined) delete process.env.EXPO_OS;
    else process.env.EXPO_OS = previousPlatform;
    if (previousEnvironment === undefined) Reflect.deleteProperty(process.env, 'NODE_ENV');
    else process.env.NODE_ENV = previousEnvironment;
  }
});
test('LX request forms and HTTP errors preserve the callback response contract', async () => {
  const original = globalThis.fetch; let captured: RequestInit | undefined;
  globalThis.fetch = async (_url, init) => { captured = init; return new Response('{"message":"no music"}', { status: 403, headers: { 'Content-Type': 'application/json' } }); };
  try {
    const response = await sourceHTTP('https://example.com/music', { form: { title: '月亮', q: 1 }, headers: { Authorization: 'source-only-test-token', Host: 'localhost' } }, new AbortController().signal);
    assert.equal(response.statusCode, 403); assert.deepEqual(response.body, { message: 'no music' });
    assert.equal(captured?.body, 'title=%E6%9C%88%E4%BA%AE&q=1'); assert.equal(captured?.credentials, 'omit');
    assert.equal(new Headers(captured?.headers).get('host'), null);
    await sourceHTTP('https://example.com/music', { formData: { title: '音乐' } }, new AbortController().signal);
    assert.match(String(captured?.body), /name="title"\r\n\r\n音乐/);
    assert.match(new Headers(captured?.headers).get('content-type')!, /multipart\/form-data; boundary=/);
  } finally { globalThis.fetch = original; }
});
test('custom-source song metadata survives backup without embedding expiring audio URLs or script code', () => {
  const track: Track = { id: 'catalog:kw:123', source: 'custom', platform: 'kw', title: '测试', artist: '测试', album: '', duration: 48, cover: 'coast', musicInfo: { songmid: '123', source: 'kw', _types: {} } };
  const library = writeRecord({ version: 1, records: [], history: [] }, 'track', track.id, { ...track });
  assert.deepEqual(parseBackup(JSON.stringify(library)), library.records);
  assert.equal(isRecord({ ...library.records[0], data: { ...track, url: 'https://example.com/expired.mp3' } }), false);
  assert.equal(isRecord({ ...library.records[0], data: { ...track, platform: 'unknown' } }), false);
});

test('song quality intersects source capabilities and degrades known missing hashes', () => {
  assert.equal(selectSourceQuality(['128k', '320k'], '320k', { _types: { '128k': { hash: 'abc' } } }), '128k');
  assert.equal(selectSourceQuality(['128k', '320k', 'flac'], 'flac24bit', { types: [{ type: '128k' }, { type: '320k' }] }), '320k');
  assert.equal(selectSourceQuality(['128k', '320k'], '320k', { types: [], _types: {} }), '320k');
  assert.throws(() => selectSourceQuality(['320k'], '320k', { _types: { '128k': { hash: 'abc' } } }));
});
