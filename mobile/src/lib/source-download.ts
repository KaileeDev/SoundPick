import { sourceFetch, sourceURL } from './source-http';
import { parseSource, SOURCE_LIMIT, SourceScript } from './sources';
import { utf8Bytes } from './model';

export function sourceUpdateURL(originURL = ''): string {
  try {
    const url = new URL(originURL);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.search || url.hash) return originURL;
    const path = decodeURIComponent(url.pathname);
    const versionedFile = /^(.*\/main)\/(?:历史版本\/)?杰翔音乐源-\d+\.\d+\.\d+\.js$/.exec(path);
    if (!versionedFile) return originURL;
    const directory = versionedFile[1].replace('/refs/heads/main', '/main');
    const trustedDirectories: Record<string, string> = {
      'raw.githubusercontent.com': '/haonanren118/jiexiang-Music-Source/main',
      'gitee.com': '/yygitee118/jiexiang-Music-Source/raw/main',
    };
    if (trustedDirectories[url.hostname] === directory) return new URL(`${directory}/杰翔音乐源.js`, url).href;
  } catch { /* The download form still allows an existing address to be corrected. */ }
  return originURL;
}

export async function downloadSource(value: string, signal?: AbortSignal): Promise<SourceScript> {
  const url = sourceURL(value.trim());
  if (!url.startsWith('https://')) throw new Error('音源下载和更新请使用 HTTPS 链接。');
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) controller.abort();
  const timer = setTimeout(abort, 20000);
  try {
    const response = await sourceFetch(url, { signal: controller.signal, headers: { 'Cache-Control': 'no-cache' } });
    if (!response.ok) throw new Error(`下载失败（HTTP ${response.status}），请检查音源链接。`);
    if (Number(response.headers.get('content-length')) > SOURCE_LIMIT) throw new Error('音源文件不能超过 2 MB。');
    const code = await response.text();
    if (utf8Bytes(code) > SOURCE_LIMIT) throw new Error('音源文件不能超过 2 MB。');
    if (/^\s*(?:<!doctype\s+html|<html)/i.test(code)) throw new Error('链接返回的是网页，请使用 .js 原始文件的下载链接。');
    return { ...parseSource(code, 'source.js'), originURL: url };
  } catch (error) {
    if (controller.signal.aborted) throw new Error('音源下载已取消或超时，请重试。');
    throw error;
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
}
