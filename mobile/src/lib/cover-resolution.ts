import { isNeteaseArtworkURL } from './netease-artwork';

/** Request the same provider image at display resolution; never substitute artwork. */
export function highResolutionCover(cover: string, displayPixels = 1000): string {
  if (!cover.startsWith('https://')) return cover;
  const target = displayPixels > 1000 ? 1500 : 1000;
  try {
    const url = new URL(cover);
    if (url.protocol !== 'https:' || url.username || url.password) return cover;
    if (isNeteaseArtworkURL(url)) {
      const dimensions = /^([1-9]\d{0,3})y([1-9]\d{0,3})$/.exec(url.searchParams.get('param') ?? '');
      if (dimensions && Math.max(Number(dimensions[1]), Number(dimensions[2])) < target) {
        url.searchParams.set('param', `${target}y${target}`);
        return url.href;
      }
      return cover;
    }
    const prefix = /^img[1-4]\.kuwo\.cn$/.test(url.hostname)
      ? /^\/star\/albumcover\/(\d{2,4})\//
      : ['imge.kugou.com', 'imgessl.kugou.com'].includes(url.hostname)
        ? /^\/stdmusic\/(\d{2,4})\// : undefined;
    const match = prefix?.exec(url.pathname);
    if (!match || Number(match[1]) >= target) return cover;
    url.pathname = url.pathname.replace(prefix!, match[0].replace(`${match[1]}/`, `${target}/`));
    return url.href;
  } catch { return cover; }
}

/** Player images start at display resolution. A lower tier is only for a failed decode. */
export function playerCoverChoices(cover: string, displayPixels: number): string[] {
  const best = highResolutionCover(cover, displayPixels);
  if (best === cover) return [cover];
  const standard = displayPixels > 1000 ? highResolutionCover(cover) : best;
  return [...new Set([best, standard, cover])];
}
