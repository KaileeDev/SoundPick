import { AUTOMATIC_PLATFORM_PRIORITY, CatalogPage, searchCatalogPage, SourcePlatform } from './catalog-search';
import { matchesArtist } from './music-profile';

type Options = { artist?: string; page?: number; platform?: SourcePlatform; signal?: AbortSignal; fetchImpl?: typeof fetch };
export type AvailableCatalogPage = CatalogPage & { platform: SourcePlatform };
const cancelled = () => Object.assign(new Error('资料加载已取消。'), { name: 'AbortError' });

/** Continue with the same provider once pagination starts. */
export async function searchAvailableCatalog(query: string, supported: readonly string[], options: Options = {}): Promise<AvailableCatalogPage> {
  const page = options.page ?? 1;
  if (options.signal?.aborted) throw cancelled();
  if (page > 1 && !options.platform) throw new Error('请重新加载第一页后继续浏览。');
  const platforms = options.platform ? [options.platform].filter(p => supported.includes(p)) : AUTOMATIC_PLATFORM_PRIORITY.filter(p => supported.includes(p));
  if (!platforms.length) throw new Error('当前音源没有可自动选用的平台，请启用支持酷我、酷狗或网易云的音源。');
  let firstResult: AvailableCatalogPage | undefined, lastError: unknown;
  for (const platform of platforms) {
    const controller = new AbortController(), abort = () => controller.abort();
    options.signal?.addEventListener('abort', abort, { once: true });
    if (options.signal?.aborted) { options.signal.removeEventListener('abort', abort); throw cancelled(); }
    const timer = setTimeout(abort, 6000);
    try {
      const result = await searchCatalogPage(platform, query, { page, fetchImpl: options.fetchImpl, signal: controller.signal });
      if (options.signal?.aborted) throw cancelled();
      const artist = options.artist;
      const tracks = artist ? result.tracks.filter(track => matchesArtist(track, artist)) : result.tracks;
      const available = { ...result, tracks, platform };
      if (options.platform || tracks.length) return available;
      firstResult ??= available;
    } catch (error) { if (options.signal?.aborted) throw cancelled(); lastError = error; }
    finally { clearTimeout(timer); options.signal?.removeEventListener('abort', abort); }
  }
  if (firstResult) return firstResult;
  throw lastError instanceof Error ? lastError : new Error('歌曲资料暂时无法加载，请稍后重试。');
}
