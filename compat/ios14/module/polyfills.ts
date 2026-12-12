import 'core-js/actual/array/at';
import 'core-js/actual/object/has-own';
import 'react-native-url-polyfill/auto';
import { TextDecoder, TextEncoder } from 'text-encoding';
if (!globalThis.TextEncoder) Object.defineProperty(globalThis, 'TextEncoder', { value: TextEncoder });
let needsDecoder = !globalThis.TextDecoder;
try { needsDecoder ||= new globalThis.TextDecoder('utf-16le').decode(new Uint8Array([65, 0])) !== 'A'; } catch { needsDecoder = true; }
if (needsDecoder) Object.defineProperty(globalThis, 'TextDecoder', { value: TextDecoder, configurable: true });
