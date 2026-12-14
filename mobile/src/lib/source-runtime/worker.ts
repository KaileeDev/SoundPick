// Bundled into an isolated frame/WebView. This module never runs in the app JS context.
import CryptoJS from 'crypto-js';
import { JSEncrypt } from 'jsencrypt';

type Message = { kind: string; id?: string; payload?: any; error?: string };
const root = globalThis as any;
const sendNative = root.ReactNativeWebView?.postMessage.bind(root.ReactNativeWebView);
const sendParent = root.parent?.postMessage.bind(root.parent);
const sendWorker = !root.document ? root.postMessage.bind(root) : undefined;
const post = (message: Message) => {
  const serialized = JSON.stringify(message);
  if (serialized.length > 3 * 1024 * 1024) throw new Error('音源返回数据过大');
  if (sendNative) sendNative(serialized); else if (sendWorker) sendWorker(message); else sendParent(message, '*');
};
const httpCallbacks = new Map<string, (err: Error | null, response?: any, body?: any) => void>();
// Keep the native HTTP limit. A source can fan out during URL lookup, and
// cancellation can race late replies. Queue one extra batch inside the sandbox.
const waiting = new Map<string, Message>();
const limit = 12;
function drain() {
  while (waiting.size && httpCallbacks.size - waiting.size < limit) {
    const [id, request] = waiting.entries().next().value!;
    waiting.delete(id);
    try { post(request); }
    catch (error) { httpCallbacks.delete(id); throw error; }
  }
}
let handler: ((payload: any) => Promise<unknown>) | undefined;
let initialized = false, booted = false, updated = false, nextId = 0;
const encode = (value: string, format = 'utf8'): Uint8Array => {
  if (format === 'hex') {
    if (value.length % 2 || /[^0-9a-f]/i.test(value)) throw new Error('Invalid hex');
    return Uint8Array.from(value.match(/../g) || [], x => parseInt(x, 16));
  }
  if (format === 'base64') return Uint8Array.from(atob(value), x => x.charCodeAt(0));
  if (format === 'utf8' || format === 'utf-8') return new TextEncoder().encode(value);
  throw new Error(`Unsupported buffer encoding: ${format}`);
};
const bytes = (value: any, format?: string): Uint8Array => {
  if (typeof value === 'string') return encode(value, format);
  if (value instanceof Uint8Array || Array.isArray(value)) return new Uint8Array(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  throw new Error('Expected string, array or buffer');
};
const stringify = (value: any, format = 'utf8') => {
  const array = bytes(value);
  if (format === 'hex') return Array.from(array, x => x.toString(16).padStart(2, '0')).join('');
  if (format === 'base64') { let s = ''; for (const x of array) s += String.fromCharCode(x); return btoa(s); }
  if (format === 'utf8' || format === 'utf-8') return new TextDecoder().decode(array);
  throw new Error(`Unsupported buffer encoding: ${format}`);
};
const wordArray = (value: any) => CryptoJS.lib.WordArray.create(bytes(value) as any);
const fromWords = (value: CryptoJS.lib.WordArray) => encode(value.toString(CryptoJS.enc.Hex), 'hex');
const cryptoAPI = {
  md5: (value: string) => CryptoJS.MD5(value).toString(),
  randomBytes: (size: number) => {
    if (!Number.isInteger(size) || size < 0 || size > 65536) throw new Error('Invalid random size');
    return crypto.getRandomValues(new Uint8Array(size));
  },
  aesEncrypt: (input: any, mode: string, key: any, iv: any) => {
    if (!['aes-128-cbc', 'aes-128-ecb'].includes(mode) || bytes(key).length !== 16) throw new Error('音源使用了不支持的 AES 模式或密钥长度');
    const encrypted = CryptoJS.AES.encrypt(wordArray(input), wordArray(key), { mode: mode.endsWith('ecb') ? CryptoJS.mode.ECB : CryptoJS.mode.CBC, iv: wordArray(iv || []), padding: CryptoJS.pad.Pkcs7 });
    return fromWords(encrypted.ciphertext);
  },
  rsaEncrypt: (input: any, key: string) => {
    const rsa = new JSEncrypt(); rsa.setPublicKey(key);
    const data = bytes(input);
    const rsaKey = rsa.getKey();
    const BigInteger = (rsaKey as any).n?.constructor;
    if (!BigInteger) throw new Error('RSA 公钥无效');
    let blockSize = 0;
    // The official LX mobile bridge uses RSA/ECB/NoPadding, not JSEncrypt's
    // string/PKCS#1 default. Preserve binary bytes and left-pad to the modulus.
    // Protocol reference: lx-music-mobile android/.../script/user-api-preload.js
    const result = rsaKey.encrypt('', (_text, size) => {
      if (data.length > size) throw new Error('RSA 输入过长');
      blockSize = size;
      const integer = new BigInteger([0, ...data]);
      if (integer.compareTo((rsaKey as any).n) >= 0) throw new Error('RSA 输入超过模数');
      return integer;
    });
    if (!result) throw new Error('RSA 加密失败，请检查音源公钥');
    return encode(result.padStart(blockSize * 2, '0'), 'hex');
  },
};
// A hidden Android WebView can stop scheduling page timers even though
// evaluateJavascript still works. Only IDs and delays cross the sandbox.
const timers = new Map<string, () => void>();
function installHostTimeouts() {
  const clear = root.clearTimeout?.bind(root);
  let nextTimer = 0;
  root.setTimeout = (fn: (...args: unknown[]) => void, ms = 0, ...args: unknown[]) => {
    if (typeof fn !== 'function') throw new TypeError('Expected a timer callback');
    if (timers.size >= 128) throw new Error('音源定时任务过多');
    const handle = --nextTimer;
    const id = String(handle);
    timers.set(id, () => fn(...args));
    post({ kind: 'schedule', id, payload: Math.max(1, Math.min(2147483647, Number(ms) || 0)) });
    return handle;
  };
  root.clearTimeout = (handle: number) => {
    const id = String(handle);
    if (timers.delete(id)) post({ kind: 'unschedule', id });
    else clear?.(handle);
  };
}

function initialize(payload: any) {
  if (booted) return;
  booted = true;
  if (payload.hostTimeouts) installHostTimeouts();
  const lx = {
    env: 'mobile', version: '1.2.0', currentScriptInfo: { ...payload.info, rawScript: payload.code },
    EVENT_NAMES: { inited: 'inited', request: 'request', updateAlert: 'updateAlert' },
    on: (event: string, callback: any) => { if (event !== 'request' || typeof callback !== 'function') throw new Error('不支持的音源事件'); handler = callback; },
    send: async (event: string, data: any) => {
      if (event === 'inited' && !initialized) {
        if (!handler) throw new Error('音源没有注册 request 处理函数');
        initialized = true; post({ kind: 'initialized', payload: data });
      } else if (event === 'updateAlert' && !updated) {
        updated = true; post({ kind: 'update', payload: { log: String(data?.log || '').slice(0, 1024) } });
      }
    },
    request: (url: string, options: any = {}, callback: any) => {
      if (typeof options === 'function') { callback = options; options = {}; }
      if (typeof callback !== 'function') throw new Error('lx.request requires a callback');
      if (waiting.size >= limit) {
        // This lookup failed. Do not turn backpressure into an uncaught
        // exception that destroys the source for every subsequent song.
        post({ kind: 'overloaded' });
        return () => {};
      }
      const id = String(++nextId);
      const request = { kind: 'http', id, payload: { url, options } };
      httpCallbacks.set(id, callback);
      waiting.set(id, request);
      drain();
      return () => {
        if (!httpCallbacks.delete(id)) return;
        if (!waiting.delete(id)) post({ kind: 'cancel-http', id });
        drain();
      };
    },
    utils: { buffer: { from: bytes, bufToString: stringify }, crypto: cryptoAPI },
  };
  Object.defineProperty(root, 'lx', { value: Object.freeze(lx), writable: false, configurable: false });
  try { Function(payload.code).call(root); } catch (e) { post({ kind: 'fatal', error: String(e instanceof Error ? e.message : e).slice(0, 400) }); }
}
root.__lxDispatch = async (message: Message) => {
  try {
    if (message.kind === 'ping' && !booted) post({ kind: 'boot' });
    if (message.kind === 'init') initialize(message.payload);
    if (message.kind === 'timeout' && message.id) {
      const run = timers.get(message.id);
      timers.delete(message.id);
      run?.();
    }
    if (message.kind === 'reset-http') {
      waiting.clear();
      httpCallbacks.clear();
    }
    if (message.kind === 'http-result' && message.id) {
      const cb = httpCallbacks.get(message.id); httpCallbacks.delete(message.id);
      if (cb) drain();
      if (cb) cb(message.error ? new Error(message.error) : null, message.payload, message.payload?.body);
    }
    if (message.kind === 'request' && message.id) {
      if (!initialized || !handler) throw new Error('音源尚未初始化');
      try { post({ kind: 'result', id: message.id, payload: await handler(message.payload) }); }
      catch (e) { post({ kind: 'result', id: message.id, error: String(e instanceof Error ? e.message : e).slice(0, 400) }); }
    }
  } catch (e) { post({ kind: 'fatal', error: String(e instanceof Error ? e.message : e).slice(0, 400) }); }
};
root.addEventListener('message', (event: MessageEvent) => { if ((!root.document || event.source === root.parent) && event.data?.kind) void root.__lxDispatch(event.data); });
root.addEventListener('error', (event: ErrorEvent) => post({ kind: 'fatal', error: event.message.slice(0, 400) }));
root.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => post({ kind: 'fatal', error: String(event.reason?.message || event.reason).slice(0, 400) }));
post({ kind: 'boot' });
