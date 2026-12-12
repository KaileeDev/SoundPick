import { type CatalogPage, type SourcePlatform, searchCatalogPage } from './catalog-search';

type Lookup = { controller: AbortController; result: Promise<CatalogPage>; users: number };
const pending = new WeakMap<typeof fetch, Map<string, Lookup>>();
const cancelled = () => Object.assign(new Error('歌曲查询已取消'), { name: 'AbortError' });

/** Artwork and playback sometimes request the same public metadata at once.
 * Each caller has its own deadline. Never retain results or share audio URLs. */
export function lookupRecordingPage(platform: SourcePlatform, query: string,
  { signal, fetchImpl = fetch }: { signal: AbortSignal; fetchImpl?: typeof fetch }): Promise<CatalogPage> {
  if (signal.aborted) return Promise.reject(cancelled());
  const key = platform + ':' + query.trim();
  const pool = pending.get(fetchImpl) ?? new Map<string, Lookup>();
  pending.set(fetchImpl, pool);
  let entry = pool.get(key);
  if (!entry) {
    const controller = new AbortController();
    const result = searchCatalogPage(platform, query, { fetchImpl, signal: controller.signal });
    entry = { controller, result, users: 0 };
    pool.set(key, entry);
    const clear = () => { if (pool.get(key) === entry) pool.delete(key); };
    void result.then(clear, clear);
  }
  const request = entry;
  request.users++;
  return new Promise<CatalogPage>((resolve, reject) => {
    const abort = () => {
      reject(cancelled());
      if (--request.users === 0 && pool.get(key) === request) {
        pool.delete(key);
        request.controller.abort();
      }
    };
    signal.addEventListener('abort', abort, { once: true });
    void request.result.then(
      page => { signal.removeEventListener('abort', abort); resolve(page); },
      error => { signal.removeEventListener('abort', abort); reject(error); },
    );
  });
}
