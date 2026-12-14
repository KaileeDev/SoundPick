import { sourceDeadline } from './source-deadline';
import { utf8Bytes } from './model';
export type SourceHTTPOptions = { method?: string; headers?: Record<string, string>; body?: unknown; form?: Record<string, unknown>; formData?: Record<string, unknown>; timeout?: number };
export type SourceHTTPResult = { statusCode: number; headers: Record<string, string>; body: unknown };
const LIMIT = 2 * 1024 * 1024;
export function sourceURL(value: string): string {
  const u = new URL(value);
  if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password || value.length > 4096) throw new Error('音源请求地址无效');
  const host = u.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host === '0.0.0.0' || host.includes(':') || /^(127|10|169\.254|192\.168)\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host)) throw new Error('音源脚本不能访问设备本机或局域网地址');
  return u.toString();
}

// Only the local development preview uses this bridge. Installed apps fetch directly.
export async function sourceFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  sourceURL(url);
  if (process.env.EXPO_OS === 'web' && typeof window !== 'undefined' && ['localhost', '127.0.0.1'].includes(window.location?.hostname) && process.env.NODE_ENV !== 'production') {
    const response = await fetch('http://127.0.0.1:8788/request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url, method: init.method || 'GET', headers: Object.fromEntries(new Headers(init.headers).entries()), body: init.body }), signal: init.signal, credentials: 'omit' });
    if (!response.ok) { const result = await response.json().catch(() => ({})); throw new Error(String(result.error || '开发预览网络代理不可用，请运行 npm run dev。').slice(0, 200)); }
    const result = await response.json();
    return new Response([204, 205, 304].includes(result.statusCode) ? null : result.body, { status: result.statusCode, headers: result.headers });
  }
  return fetch(url, { ...init, credentials: 'omit', redirect: 'error' });
}

export async function sourceHTTP(url: string, options: SourceHTTPOptions, signal: AbortSignal): Promise<SourceHTTPResult> {
  const headers = new Headers();
  for (const [key, value] of Object.entries(options.headers || {})) {
    if (['host', 'connection', 'content-length', 'transfer-encoding', 'origin'].includes(key.toLowerCase())) continue;
    if (typeof value === 'string' && key.length < 128 && value.length < 8192) headers.set(key, value);
  }
  let body: BodyInit | undefined;
  if (options.form) { body = new URLSearchParams(Object.entries(options.form).map(([k, v]) => [k, String(v)])).toString(); headers.set('Content-Type', 'application/x-www-form-urlencoded'); }
  else if (options.formData) {
    const boundary = `----yinxinle${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
    const fields: string[] = [];
    for (const [key, value] of Object.entries(options.formData)) {
      if (value !== null && typeof value === 'object') throw new Error('音源 formData 暂不支持文件对象');
      fields.push(`--${boundary}\r\nContent-Disposition: form-data; name="${key.replace(/[\r\n"]/g, '_')}"\r\n\r\n${String(value)}\r\n`);
    }
    body = `${fields.join('')}--${boundary}--\r\n`;
    headers.set('Content-Type', `multipart/form-data; boundary=${boundary}`);
  } else if (options.body !== undefined) {
    if (typeof options.body === 'string') body = options.body;
    else { body = JSON.stringify(options.body); if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json'); }
  }
  if (typeof body === 'string' && utf8Bytes(body) > LIMIT) throw new Error('音源请求内容过大');
  const controller = new AbortController();
  const abort = () => controller.abort(); signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) controller.abort();
  const cancelTimer = sourceDeadline(abort, Math.min(20000, Math.max(1000, Number(options.timeout) || 15000)));
  try {
    const response = await sourceFetch(sourceURL(url), { method: options.method || (body ? 'POST' : 'GET'), headers, body, signal: controller.signal });
    if (Number(response.headers.get('content-length') || 0) > LIMIT) throw new Error('音源返回数据超过 2 MB');
    const text = await response.text();
    if (utf8Bytes(text) > LIMIT) throw new Error('音源返回数据超过 2 MB');
    let result: unknown = text;
    try { result = JSON.parse(text); } catch { /* LX also allows plain text responses. */ }
    return { statusCode: response.status, headers: Object.fromEntries(response.headers.entries()), body: result };
  } catch (error) {
    if (controller.signal.aborted && !signal.aborted) throw new Error('音源网络请求超时，请检查网络后重试。');
    throw error;
  } finally { cancelTimer(); signal.removeEventListener('abort', abort); }
}
