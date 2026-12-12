import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { publicTarget, publicIPv4, createSourceProxy, audioResponseHeaders, AUDIO_LIMIT } from './source-proxy.mjs';
test('preview proxy refuses all private/reserved addresses, including encoded loopback and DNS rebinding targets', async () => {
  for (const ip of ['127.0.0.1', '0.0.0.0', '10.1.2.3', '169.254.169.254', '172.31.1.1', '192.168.0.1', '100.64.0.1', '198.18.0.1', '::1']) assert.equal(publicIPv4(ip), false);
  for (const url of ['http://127.1', 'http://0x7f000001', 'http://[::1]', 'file:///etc/passwd', 'http://user:pass@example.com']) await assert.rejects(publicTarget(url));
  await assert.rejects(publicTarget('https://example.com', async () => [{ address: '8.8.8.8' }, { address: '127.0.0.1' }]));
  const result = await publicTarget('https://example.com', async () => [{ address: '8.8.8.8' }]);
  assert.equal(result.address, '8.8.8.8');
});
test('preview proxy distinguishes reserved /24 blocks from neighboring public addresses', () => {
  for (const ip of ['192.0.0.1', '192.0.2.1', '198.51.100.1', '203.0.113.1']) {
    assert.equal(publicIPv4(ip), false, ip);
  }
  for (const ip of ['192.0.3.1', '198.51.99.1', '203.0.114.1']) {
    assert.equal(publicIPv4(ip), true, ip);
  }
});
test('binary audio bridge rejects non-audio headers and oversized files while preserving bounded binary content', () => {
  for (const type of ['text/html', 'application/json', 'application/pdf']) assert.throws(() => audioResponseHeaders({ 'content-type': type }));
  assert.throws(() => audioResponseHeaders({ 'content-length': String(AUDIO_LIMIT + 1) }));
  assert.equal(audioResponseHeaders({ 'content-type': 'audio/flac', 'content-length': '120' })['Content-Length'], '120');
});
test('preview proxy requires an exact localhost origin and rejects private targets without forwarding', async () => {
  const server = createSourceProxy(); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/request`;
  try {
    for (const origin of ['', 'https://evil.example', 'http://localhost:9999']) {
      const response = await fetch(url, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: '{}' });
      assert.equal(response.status, 403);
    }
    const response = await fetch(url, { method: 'POST', headers: { Origin: 'http://localhost:8081', 'Content-Type': 'application/json' }, body: JSON.stringify({ url: 'http://127.0.0.1:8787/v1/sync' }) });
    assert.equal(response.status, 502); assert.match((await response.json()).error, /局域网|本机/);
    assert.equal(response.headers.get('access-control-allow-origin'), 'http://localhost:8081');
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});
