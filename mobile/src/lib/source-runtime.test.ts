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
