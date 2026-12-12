import { EventEmitter } from 'expo-modules-core';
import { toByteArray } from 'base64-js';
import native from './native';

const emitter = new EventEmitter(native);
export async function receiveLegacyAudio(url: string, options: { signal: AbortSignal; onProgress?: (received: number, total: number) => void }) {
  const id = `${Date.now()}-${Math.random()}`;
  const listener = emitter.addListener('downloadProgress', (event: { id: string; received: number; total: number }) => {
    if (event.id === id && !options.signal.aborted) options.onProgress?.(event.received, event.total);
  });
  const cancel = () => native.cancelDownload(id);
  options.signal.addEventListener('abort', cancel, { once: true });
  try {
    if (options.signal.aborted) throw new Error('下载已暂停。');
    const result = await native.receiveAudio(id, url);
    if (options.signal.aborted) throw new Error('下载已暂停。');
    const bytes = toByteArray(result.base64);
    if (!bytes.length || bytes.length > 50 * 1024 * 1024 || bytes.length !== result.bytes) throw new Error('音频文件未完整下载。');
    options.onProgress?.(bytes.length, bytes.length);
    return { bytes, mime: result.mime as string };
  } catch (error) {
    if (options.signal.aborted) throw new Error('下载已暂停。');
    throw error;
  } finally { listener.remove(); options.signal.removeEventListener('abort', cancel); }
}
