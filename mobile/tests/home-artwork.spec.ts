import { expect, Page, test } from '@playwright/test';
import path from 'node:path';

const qqAlbum = 'https://y.gtimg.cn/music/photo_new/T002R500x500M000RIGHTALBUM.jpg';
const vae = 'https://y.gtimg.cn/music/photo_new/T001R500x500M000VAEARTIST.jpg';
const he = 'https://y.gtimg.cn/music/photo_new/T001R500x500M000HEARTIST.jpg';
const kgAlbum = 'https://imge.kugou.com/stdmusic/400/20240101/cloud.jpg';
const broken = 'https://y.gtimg.cn/music/photo_new/T002R500x500M000BROKENALBUM.jpg';
async function seed(page: Page, provided = false) {
  await page.setViewportSize({ width: 430, height: 932 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(provided => {
    const tracks = [['逍遥叹', '许嵩'], ['颜', '何曼婷&许嵩&乔洋'], ['阴天', '许嵩']].map(([title, artist], i) => ({ id: `missing-${i}`, title, artist, album: '', duration: 240, source: 'custom', platform: 'kw', cover: provided ? 'https://y.gtimg.cn/music/photo_new/T002R500x500M000BROKENALBUM.jpg' : 'coast', musicInfo: { songmid: String(i + 1) } }));
    localStorage.setItem('soundpick.music-profile.v1', JSON.stringify({ name: '听众', avatar: '', artists: [], mix: tracks, generatedAt: 1 }));
    localStorage.setItem('yinxinle.library.v1', JSON.stringify({ version: 2, history: [], records: tracks.map(data => ({ id: `track:${data.id}`, kind: 'track', data, updatedAt: 1, deleted: false })) }));
    const NativeAudio = window.Audio; (window as any).__coverAudios = [];
    window.Audio = class extends NativeAudio { constructor(src?: string) { super(src); (window as any).__coverAudios.push(this); } };
  }, provided);
  await page.route(/^https:\/\/(?:y\.gtimg\.cn|imge\.kugou\.com)\//, route => route.request().url() === broken ? route.fulfill({ status: 404 }) : route.fulfill({ path: path.resolve('assets/covers/coast.jpg'), contentType: 'image/jpeg' }));
}
const qq = (rows: unknown[]) => ({ code: 0, data: { song: { list: rows } } });
const singer = (name: string, mid: string) => ({ singer: [{ name, mid }] });
const wrap = (route: any, body: unknown, statusCode = 200) => route.fulfill({ json: { statusCode, headers: {}, body: JSON.stringify(body) } });

test('recommendations recover real round images, using singer portraits only when matching album art is absent', async ({ page }) => {
  await seed(page);
  await page.route('http://127.0.0.1:8788/request', route => {
    const url = new URL(route.request().postDataJSON().url), query = url.searchParams.get('w') || url.searchParams.get('keyword') || '';
    if (url.hostname === 'c.y.qq.com') {
      const rows = query === '许嵩' ? [singer('许嵩', 'VAEARTIST')] : query === '何曼婷' ? [singer('何曼婷', 'HEARTIST')] : [{ songname: '逍遥叹', albummid: 'WRONGALBUM', singer: [{ name: '胡歌' }] }];
      return wrap(route, qq(rows));
    }
    if (url.hostname === 'songsearch.kugou.com') return wrap(route, { status: 1, data: { total: query.startsWith('阴天') ? 1 : 0, lists: query.startsWith('阴天') ? [{ Audioid: 3, FileHash: '0'.repeat(32), OriSongName: '阴天', SingerName: '许嵩', Image: kgAlbum }] : [] } });
    return wrap(route, { code: 200, playlists: [], total: 0 });
  });
  await page.goto('/');
  const before = await page.evaluate(() => localStorage.getItem('yinxinle.library.v1'));
  for (const [title, url] of [['逍遥叹', vae], ['颜', he], ['阴天', kgAlbum]]) {
    const row = page.getByRole('button', { name: `开始收听 ${title}`, exact: true });
    await expect(row.locator(`img[src="${url}"]`)).toBeVisible();
    expect(await row.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    expect((await row.locator('img').boundingBox())!).toMatchObject({ width: 48, height: 48 });
  }
  await expect(page.getByLabel('逍遥叹，歌手头像', { exact: true })).toHaveCSS('border-radius', '24px');
  await expect(page.locator('img[src*="WRONGALBUM"]')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('yinxinle.library.v1'))).toBe(before);
  expect(await page.evaluate(() => (window as any).__coverAudios.every((a: HTMLAudioElement) => a.paused))).toBe(true);
});

test('network recovery retries empty artwork caches without reloading or playing', async ({ page }) => {
  await seed(page);
  let online = false, attempted = 0;
  await page.route('http://127.0.0.1:8788/request', route => {
    const url = new URL(route.request().postDataJSON().url);
    if (['c.y.qq.com', 'songsearch.kugou.com'].includes(url.hostname)) attempted++;
    if (!online) return wrap(route, {}, 503);
    const query = url.searchParams.get('w') || '';
    return wrap(route, qq([{ songname: query.split(' ')[0], albummid: 'RIGHTALBUM', singer: [{ name: query.includes('何曼婷') ? '何曼婷' : '许嵩' }] }]));
  });
  await page.goto('/');
  await expect.poll(() => attempted).toBeGreaterThanOrEqual(8);
  await expect(page.getByLabel('逍遥叹，暂无封面', { exact: true })).toBeVisible();
  online = true;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.getByRole('button', { name: '开始收听 逍遥叹', exact: true }).locator(`img[src="${qqAlbum}"]`)).toBeVisible();
  expect(await page.evaluate(() => (window as any).__coverAudios.every((a: HTMLAudioElement) => a.paused))).toBe(true);
});

test('an expired provided cover triggers metadata recovery instead of remaining a disc icon', async ({ page }) => {
  await seed(page, true);
  await page.route('http://127.0.0.1:8788/request', route => wrap(route, qq([{ songname: '逍遥叹', albummid: 'RIGHTALBUM', singer: [{ name: '许嵩' }] }])));
  await page.goto('/');
  const row = page.getByRole('button', { name: '开始收听 逍遥叹', exact: true });
  await expect(row.locator(`img[src="${qqAlbum}"]`)).toBeVisible();
  await expect(row.locator(`img[src="${broken}"]`)).toHaveCount(0);
});

test('home artist shortcuts use verified artist photos even when song search is offline', async ({ page }) => {
  await page.setViewportSize({ width: 430, height: 932 });
  await page.addInitScript(() => {
    const artists = ['北方', '南方'].map((name, index) => ({ id: 'portrait-' + index, name, image: '', addedAt: 1 }));
    localStorage.setItem('soundpick.music-profile.v1', JSON.stringify({ name: '听众', avatar: '', artists, mix: [], generatedAt: 1 }));
  });
  const root = 'https://p2.music.126.net/photo==/';
  await page.route('http://127.0.0.1:8788/request', route => {
    const url = new URL(route.request().postDataJSON().url);
    if (url.hostname !== 'music.163.com' || url.searchParams.get('type') !== '100') return wrap(route, {}, 503);
    const name = url.searchParams.get('s');
    return wrap(route, { code: 200, result: { artists: [
      { name: '无关艺术家', img1v1Url: root + '999.jpg' },
      { name, img1v1Url: root + (name === '北方' ? '123' : '456') + '.jpg' },
    ] } });
  });
  await page.route('https://p2.music.126.net/**', route => route.fulfill({ path: path.resolve('assets/covers/forest.jpg'), contentType: 'image/jpeg' }));
  await page.goto('/');
  for (const [name, id] of [['北方', '123'], ['南方', '456']]) {
    const shortcut = page.getByRole('button', { name: '打开 ' + name, exact: true });
    const portrait = shortcut.locator('img');
    await expect(portrait).toHaveAttribute('src', root + id + '.jpg?param=400y400');
    await expect.poll(() => portrait.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  }
  await expect(page.locator('img[src*="999.jpg"]')).toHaveCount(0);
});
