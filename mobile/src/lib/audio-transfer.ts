import { MAX_AUDIO_BYTES, audioSignature } from './offline-state';
import { sourceURL } from './source-http';

export function downloadableURL(value: string): string {
  const url = sourceURL(value);
  if (new URL(url).protocol !== 'https:') throw new Error('离线保存需要 HTTPS 音频文件直链。');
  return url;
}
export async function receiveAudio(url: string, options: { signal: AbortSignal; fetchImpl?: typeof fetch; onProgress?: (received: number, total: number) => void; preview?: boolean; timeoutMs?: number }): Promise<{ bytes: Uint8Array; mime: string }> {
  const target = downloadableURL(url), controller = new AbortController();
  const abort = () => controller.abort(); options.signal.addEventListener('abort', abort, { once: true });
  if (options.signal.aborted) controller.abort();
  const timer = setTimeout(abort, options.timeoutMs ?? 120000);
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const request = options.fetchImpl || fetch;
    const response = await request(options.preview ? 'http://127.0.0.1:8788/audio' : target, options.preview ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: target }), signal: controller.signal, credentials: 'omit' } : { signal: controller.signal, credentials: 'omit', redirect: 'error' });
    if (!response.ok) throw new Error(`下载失败（HTTP ${response.status}），可重试。`);
    const total = Number(response.headers.get('content-length') || 0), mime = (response.headers.get('content-type') || 'application/octet-stream').split(';')[0];
    if (total > MAX_AUDIO_BYTES) throw new Error('单首离线音频不能超过 50 MiB。');
    if (/text\/|application\/(json|xml|pdf)/i.test(mime)) throw new Error('链接返回了网页或文本，请使用音频文件直链。');
    if (!response.body) throw new Error('下载响应没有音频内容。');
    reader = response.body.getReader(); const chunks: Uint8Array[] = []; let received = 0, reportedAt = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (controller.signal.aborted) throw new Error('下载已暂停。');
      if (done) break;
      received += value.byteLength;
      if (received > MAX_AUDIO_BYTES) throw new Error('单首离线音频不能超过 50 MiB。');
      chunks.push(value);
      if (Date.now() - reportedAt >= 100) { options.onProgress?.(received, total); reportedAt = Date.now(); }
    }
    if (!received || total > 0 && received !== total) throw new Error('音频文件未完整下载，请重试。');
    const bytes = new Uint8Array(received); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    if (!audioSignature(bytes)) throw new Error('文件不是可识别的音频，未保存离线副本。');
    options.onProgress?.(received, received); return { bytes, mime };
  } catch (error) {
    if (controller.signal.aborted) throw new Error(options.signal.aborted ? '下载已暂停。' : '下载超时，请检查网络后重试。');
    throw error;
  } finally { await reader?.cancel().catch(() => {}); clearTimeout(timer); options.signal.removeEventListener('abort', abort); }
}
