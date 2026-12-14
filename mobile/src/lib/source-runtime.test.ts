import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createCipheriv, generateKeyPairSync, publicEncrypt, privateDecrypt, constants, webcrypto } from 'node:crypto';
import { SOURCE_RUNTIME_JS } from './source-runtime/generated';

test('isolated LX runtime preserves UTF-8 buffers, AES modes and binary RSA bytes', () => {
  const context = vm.createContext({ crypto: webcrypto, TextEncoder, TextDecoder, Uint8Array, ArrayBuffer, atob, btoa, setTimeout, clearTimeout, console, postMessage: () => {}, addEventListener: () => {} });
  vm.runInContext(SOURCE_RUNTIME_JS, context, { timeout: 2000 });
  vm.runInContext('__lxDispatch({kind:"init",payload:{info:{name:"test"},code:""}})', context);
  const api = context.lx.utils;
  for (const text of ['测试', 'a🎵b', 'hello']) assert.equal(api.buffer.bufToString(api.buffer.from(text)), text);
  const key = Buffer.from('0123456789abcdef'), iv = Buffer.from('abcdef0123456789'), input = Buffer.from([0, 255, 128, 65, 66]);
  for (const mode of ['aes-128-cbc', 'aes-128-ecb']) {
    const cipher = createCipheriv(mode, key, mode.endsWith('cbc') ? iv : null);
    const expected = Buffer.concat([cipher.update(input), cipher.final()]);
    assert.deepEqual(Buffer.from(api.crypto.aesEncrypt(input, mode, key, iv)), expected);
  }
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const encrypted = Buffer.from(api.crypto.rsaEncrypt(input, publicKey.export({ type: 'spki', format: 'pem' })));
  assert.equal(encrypted.length, 256);
  const block = privateDecrypt({ key: privateKey, padding: constants.RSA_NO_PADDING }, encrypted);
  const padded = Buffer.alloc(256); input.copy(padded, 256 - input.length);
  assert.deepEqual(block, padded);
  assert.deepEqual(encrypted, publicEncrypt({ key: publicKey, padding: constants.RSA_NO_PADDING }, padded));
  assert.equal(api.crypto.randomBytes(16).length, 16);
});

function sourceHarness() {
  const messages: { kind: string; id: string }[] = [];
  const context = vm.createContext({ crypto: webcrypto, TextEncoder, TextDecoder, Uint8Array, ArrayBuffer, atob, btoa,
    setTimeout, clearTimeout, console, postMessage: (m: typeof messages[number]) => messages.push(m), addEventListener: () => {} });
  vm.runInContext(SOURCE_RUNTIME_JS, context, { timeout: 2000 });
  context.__lxDispatch({ kind: 'init', payload: { info: {}, code: '' } });
  return { messages, request: (cb = () => {}) => context.lx.request('https://example.org/', cb),
    complete: (id: string) => context.__lxDispatch({ kind: 'http-result', id, payload: { body: 'ok' } }),
    reset: () => context.__lxDispatch({ kind: 'reset-http' }) };
}

test('a burst queues behind 12 active requests, and a cancelled lookup cannot leak worker slots', () => {
  const h = sourceHarness();
  let calls = 0;
  const cancels = Array.from({ length: 18 }, () => h.request(() => calls++));
  const sent = () => h.messages.filter(m => m.kind === 'http').map(m => m.id);
  assert.equal(sent().length, 12);
  cancels[12]();
  h.complete('1');
  assert.equal(sent().at(-1), '14');
  cancels[1]();
  assert.equal(sent().at(-1), '15');
  h.reset();
  h.complete('3');
  assert.equal(calls, 1);
  assert.equal(sent().length, 14);
  for (let i = 0; i < 12; i++) h.request();
  assert.equal(sent().length, 26);
  assert.equal(h.messages.some(m => ['fatal','overloaded'].includes(m.kind)), false);
});

test('excessive fan-out fails the lookup without disabling later songs', () => {
  const h = sourceHarness();
  for (let i = 0; i < 25; i++) h.request();
  assert.equal(h.messages.at(-1)?.kind, 'overloaded');
  h.reset();
  let played = false;
  h.request(() => { played = true; });
  h.complete(h.messages.at(-1)!.id);
  assert.ok(played);
  assert.equal(h.messages.some(m => m.kind === 'fatal'), false);
});

test('Android relays script timeouts without sending callback code and ignores late or duplicate ticks', () => {
  const messages: { kind: string; id: string; payload: unknown }[] = [];
  const context = vm.createContext({ crypto: webcrypto, TextEncoder, TextDecoder, Uint8Array, ArrayBuffer, atob, btoa,
    postMessage: (m: typeof messages[number]) => messages.push(m), addEventListener: () => {} });
  vm.runInContext(SOURCE_RUNTIME_JS, context, { timeout: 2000 });
  context.__lxDispatch({ kind: 'init', payload: { info: {}, hostTimeouts: true, code: '' } });
  const calls: string[] = [];
  const first = context.setTimeout((value: string) => calls.push(value), 1200, 'next');
  const second = context.setTimeout(() => calls.push('cancelled'), 50);
  context.clearTimeout(second);
  assert.equal(messages[1].kind, 'schedule');
  assert.equal(messages[1].payload, 1200);
  assert.equal(messages.at(-1)?.kind, 'unschedule');
  assert.doesNotMatch(JSON.stringify(messages), /cancelled|next/);
  for (const id of [second, first, first]) context.__lxDispatch({ kind: 'timeout', id: String(id) });
  assert.deepEqual(calls, ['next']);
});
