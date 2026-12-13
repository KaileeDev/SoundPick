import * as fs from 'expo-file-system/legacy';
import { File } from 'expo-file-system';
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
    return await verifyUpdate(uri, update, signal, progress);
  } catch (error) {
    await fs.deleteAsync(uri, { idempotent: true }).catch(() => undefined);
    throw error;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', stop);
  }
}

// Recheck on an installer retry too. A cached file can be evicted or changed.
export async function verifyUpdate(uri: string, update: Update, signal: AbortSignal, progress: (value: number) => void) {
  if (signal.aborted) throw new Error('已取消');
  const file = new File(uri);
  if (!file.exists || file.size !== update.size) throw new Error('安装包大小不符，已停止更新。');
  progress(100);
  // Native streaming keeps the package bytes out of the JavaScript runtime.
  const digest = await file.digest('SHA-256');
  if (signal.aborted) throw new Error('已取消');
  if (digest !== update.digest) throw new Error('安装包校验失败，已停止更新。');
  return uri;
}
