// Local browser preview bridge. Installed Android/iOS apps do not use this server.
import http from 'node:http';
import https from 'node:https';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { gunzipSync, inflateSync, brotliDecompressSync } from 'node:zlib';
const LIMIT = 2 * 1024 * 1024;
export const AUDIO_LIMIT = 50 * 1024 * 1024;
const ALLOWED_ORIGINS = new Set(['http://localhost:8081', 'http://127.0.0.1:8081']);
export function publicIPv4(ip) {
  if (isIP(ip) !== 4) return false;
  const [a, b, c] = ip.split('.').map(Number);
  const reserved24 = (a === 192 && b === 0 && (c === 0 || c === 2))
    || (a === 198 && b === 51 && c === 100)
    || (a === 203 && b === 0 && c === 113);
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || reserved24
    || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
    || (a === 198 && (b === 18 || b === 19)));
}
export async function publicTarget(value, resolver = lookup) {
  if (typeof value !== 'string' || value.length > 4096) throw new Error('请求地址无效');
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hostname.includes(':') || url.hostname.endsWith('.local') || url.hostname.endsWith('.localhost') || url.hostname === 'localhost') throw new Error('只允许公开 HTTP/HTTPS 地址');
  // Pin the validated IPv4 result into the socket lookup; DNS is never resolved twice.
  const addresses = isIP(url.hostname) ? [{ address: url.hostname }] : await resolver(url.hostname, { family: 4, all: true });
  if (!addresses.length || addresses.some(item => !publicIPv4(item.address))) throw new Error('音源不能访问设备本机、局域网或保留地址');
  return { url, address: addresses[0].address };
}
async function forward(input, signal) {
  const { url, address } = await publicTarget(input.url);
  const method = String(input.method || 'GET').toUpperCase();
  if (!['GET', 'POST', 'HEAD', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'].includes(method)) throw new Error('不支持的请求方法');
  const headers = {};
  for (const [name, value] of Object.entries(input.headers || {})) {
    if (/^(host|connection|content-length|transfer-encoding|upgrade|proxy-.*|set-cookie|origin|accept-encoding)$/i.test(name)) continue;
    if (typeof value !== 'string' || name.length > 128 || value.length > 8192) throw new Error('请求头无效');
    headers[name] = value;
  }
  headers['accept-encoding'] = 'identity';
  const body = typeof input.body === 'string' ? input.body : '';
  if (Buffer.byteLength(body) > LIMIT) throw new Error('请求内容超过 2 MB');
  return new Promise((resolveResult, reject) => {
    const request = (url.protocol === 'https:' ? https : http).request(url, {
      method, headers, signal,
      lookup: (_host, options, callback) => options.all ? callback(null, [{ address, family: 4 }]) : callback(null, address, 4),
    }, response => {
      const chunks = []; let size = 0;
      response.on('data', chunk => { size += chunk.length; if (size > LIMIT) response.destroy(new Error('响应超过 2 MB')); else chunks.push(chunk); });
      response.on('error', reject);
      response.on('end', () => {
        try {
          const statusCode = response.statusCode || 502;
          if (statusCode >= 300 && statusCode < 400) throw new Error('音源地址发生重定向，请使用最新音源');
          let bytes = Buffer.concat(chunks);
          const encoding = response.headers['content-encoding'];
          if (encoding === 'gzip') bytes = gunzipSync(bytes, { maxOutputLength: LIMIT });
          else if (encoding === 'deflate') bytes = inflateSync(bytes, { maxOutputLength: LIMIT });
          else if (encoding === 'br') bytes = brotliDecompressSync(bytes, { maxOutputLength: LIMIT });
          const safeHeaders = {};
          for (const [name, value] of Object.entries(response.headers)) {
            if (['set-cookie', 'content-encoding', 'content-length', 'connection', 'transfer-encoding'].includes(name)) continue;
            if (typeof value === 'string') safeHeaders[name] = value;
          }
          resolveResult({ statusCode, headers: safeHeaders, body: bytes.toString('utf8') });
        } catch (e) { reject(e); }
      });
    });
    request.on('error', reject); request.setTimeout(20000, () => request.destroy(new Error('音源网络请求超时')));
    request.end(body || undefined);
  });
}
export function audioResponseHeaders(headers) {
  const length = Number(headers['content-length'] || 0), type = String(headers['content-type'] || 'application/octet-stream');
  if (length > AUDIO_LIMIT) throw new Error('单首离线音频不能超过 50 MiB');
  if (/text\/|application\/(json|xml|pdf)/i.test(type)) throw new Error('请使用音频文件直链');
  return { 'Content-Type': type, ...(length > 0 ? { 'Content-Length': String(length) } : {}), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
}
async function forwardAudio(input, signal, output) {
  const { url, address } = await publicTarget(input.url);
  if (url.protocol !== 'https:') throw new Error('离线保存需要 HTTPS 音频文件直链');
  await new Promise((done, reject) => {
    const request = https.request(url, { method: 'GET', signal, headers: { 'Accept-Encoding': 'identity' }, lookup: (_host, options, callback) => options.all ? callback(null, [{ address, family: 4 }]) : callback(null, address, 4) }, response => {
      try {
        if ((response.statusCode || 502) < 200 || response.statusCode >= 300) throw new Error(`音频请求失败（HTTP ${response.statusCode}），请更新链接后重试`);
        output.writeHead(200, audioResponseHeaders(response.headers));
      } catch (error) { response.destroy(); reject(error); return; }
      let size = 0;
      response.on('data', chunk => {
        size += chunk.length;
        if (size > AUDIO_LIMIT) { response.destroy(new Error('音频超过 50 MiB')); return; }
        if (!output.write(chunk)) { response.pause(); output.once('drain', () => response.resume()); }
      });
      response.on('end', () => { output.end(); done(); }); response.on('error', reject);
    });
    request.setTimeout(30000, () => request.destroy(new Error('音频下载无响应，请重试'))); request.on('error', reject); request.end();
  });
}
export function createSourceProxy() {
  let pending = 0;
  return http.createServer(async (req, res) => {
    const send = (status, data) => { if (!res.destroyed) { if (res.headersSent) { res.destroy(); return; } res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(data)); } };
    if (!ALLOWED_ORIGINS.has(req.headers.origin)) { send(403, { error: '仅供本机开发预览使用' }); return; }
    res.setHeader('Access-Control-Allow-Origin', req.headers.origin); res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    if (req.method !== 'POST' || !['/request', '/audio'].includes(req.url)) { send(404, { error: 'Unknown endpoint' }); return; }
    if (!req.headers['content-type']?.startsWith('application/json')) { send(415, { error: 'JSON required' }); return; }
    if (pending >= 16) { send(429, { error: '请求过多，请稍后重试' }); return; }
    pending++;
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), req.url === '/audio' ? 120000 : 25000);
    res.on('close', () => controller.abort());
    try {
      const chunks = []; let length = 0;
      for await (const chunk of req) { length += chunk.length; if (length > LIMIT + 65536) throw new Error('请求内容过大'); chunks.push(chunk); }
      const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (req.url === '/audio') await forwardAudio(input, controller.signal, res);
      else send(200, await forward(input, controller.signal));
    } catch (e) { send(502, { error: e instanceof Error ? e.message : '音源请求失败' }); }
    finally { pending--; clearTimeout(timer); }
  });
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  createSourceProxy().listen(8788, '127.0.0.1', () => console.log('音源预览代理: http://127.0.0.1:8788 (仅本机)'));
}
