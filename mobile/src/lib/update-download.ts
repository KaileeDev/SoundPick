import * as fs from 'expo-file-system/legacy';
import { toByteArray } from 'base64-js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { selectRelease } from './app-update';

export type Update = NonNullable<ReturnType<typeof selectRelease>>;

export async function downloadUpdate(update: Update, signal: AbortSignal, progress: (value: number) => void) {
  if (!fs.cacheDirectory) throw new Error('无法访问下载缓存。');
  const uri = fs.cacheDirectory + 'soundpick-' + update.name;
  const check = () => { if (signal.aborted) throw new Error('已取消'); };
  check();
  await fs.deleteAsync(uri, { idempotent: true });
  check();
  const task = fs.createDownloadResumable(update.url, uri, {}, info => {
    if (info.totalBytesWritten > update.size) stop();
    else progress(Math.min(99, Math.floor(info.totalBytesWritten * 100 / update.size)));
  });
  const stop = () => { void task.cancelAsync().catch(() => undefined); };
  signal.addEventListener('abort', stop);
  const timeout = setTimeout(stop, 10 * 60 * 1000);
  try {
    const result = await task.downloadAsync();
    check();
    if (result?.status !== 200) throw new Error('下载失败，请检查网络后重试。');
    const file = await fs.getInfoAsync(uri);
    if (!file.exists || file.size !== update.size) throw new Error('安装包大小不符，已停止更新。');
    progress(100);
    const hash = sha256.create();
    const chunk = 384 * 1024;
    for (let position = 0; position < update.size; position += chunk) {
      check();
      const data = await fs.readAsStringAsync(uri, { encoding: fs.EncodingType.Base64, position, length: Math.min(chunk, update.size - position) });
      hash.update(toByteArray(data));
    }
    check();
    if (bytesToHex(hash.digest()) !== update.digest) throw new Error('安装包校验失败，已停止更新。');
    return uri;
  } catch (error) {
    await fs.deleteAsync(uri, { idempotent: true }).catch(() => undefined);
    throw error;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', stop);
  }
}
