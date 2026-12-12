import { expect, Page, test } from '@playwright/test';
import path from 'node:path';

const names = ['全部', '华语', '粤语经典', '欧美', '轻音乐', '放松', '流行'];
const image = 'https://images.example.test/playlist.jpg';
const fixtureCard = (category: string, index: number) => ({ id: (names.indexOf(category) + 1) * 1000 + index + 1, name: `${category}歌单${index + 1}`, coverImgUrl: image, description: `来自${category}分类的真实格式资料`, creator: { nickname: '歌单作者' }, trackCount: 12, playCount: 10000 });
const wrap = (route: any, body: unknown, statusCode = 200) => route.fulfill({ json: { statusCode, headers: {}, body: JSON.stringify(body) } });
async function fixtures(page: Page, secondPageFails = false) {
  const requests: string[] = []; let failed = false;
  await page.route(image, route => route.fulfill({ path: path.resolve('assets/covers/coast.jpg'), contentType: 'image/jpeg' }));
  await page.route('https://audio.example.test/online.wav', route => route.fulfill({ path: path.resolve('assets/audio/coast.wav'), contentType: 'audio/wav' }));
  await page.route('http://127.0.0.1:8788/request', async route => {
    const url = new URL(route.request().postDataJSON().url); requests.push(url.href);
    if (url.pathname === '/api/search/get') {
      const category = url.searchParams.get('s')!, offset = Number(url.searchParams.get('offset') || 0);
      await wrap(route, { code: 200, result: { playlistCount: 40, hasMore: offset === 0, playlists: Array.from({ length: 20 }, (_, i) => fixtureCard(category, i + offset)) } }); return;
    }
    if (url.pathname === '/api/playlist/list' || url.pathname === '/api/personalized/playlist') {
      const category = url.searchParams.get('cat') || '全部', offset = Number(url.searchParams.get('offset') || 0);
      if (secondPageFails && offset > 0 && !failed) { failed = true; await wrap(route, {}, 503); return; }
      const playlists = Array.from({ length: 20 }, (_, i) => fixtureCard(category, i + offset));
      await wrap(route, { code: 200, cat: category, total: 40, more: offset === 0, playlists, result: playlists }); return;
    }
    if (url.pathname === '/api/v6/playlist/detail') {
      const id = Number(url.searchParams.get('id')), category = names[Math.floor(id / 1000) - 1] || '全部';
      await wrap(route, { code: 200, result: { id, name: `${category}歌单${id % 1000}`, coverImgUrl: image, trackCount: 3, tracks: Array.from({ length: 3 }, (_, i) => ({ id: id * 10 + i, name: `在线歌曲${i + 1}`, artists: [{ name: '测试歌手' }], album: { id: 88, name: '测试专辑', picUrl: image }, duration: 48000 })) } }); return;
    }
    await wrap(route, { code: 0, data: { song: { list: [] } } });
  });
  return requests;
}
test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 430, height: 932 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    const Original = window.Audio; (window as any).__onlineAudios = [];
    window.Audio = class extends Original { constructor(src?: string) { super(src); (window as any).__onlineAudios.push(this); } };
  });
});

test('Cantonese classics and Western categories request actual distinct feeds and open readable songs', async ({ page }) => {
  const requests = await fixtures(page);
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/playlists');
  for (const category of ['粤语经典', '欧美']) {
    await page.getByRole('button', { name: category, exact: true }).click();
    await expect.poll(() => new URL(page.url()).searchParams.get('category')).toBe(category);
    const card = page.getByRole('button', { name: `打开在线歌单 ${category}歌单1`, exact: true });
    await expect(card).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await card.click();
    await expect(page.getByRole('heading', { name: `${category}歌单1`, exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '播放在线歌单歌曲 在线歌曲1', exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: `${category}歌单1`, exact: true })).toBeVisible();
    await page.getByRole('button', { name: '返回在线歌单', exact: true }).click();
  }
  expect(requests.some(input => { const url = new URL(input); return url.pathname === '/api/search/get' && url.searchParams.get('s') === '粤语经典' && url.searchParams.get('type') === '1000'; })).toBe(true);
  expect(requests.some(input => { const url = new URL(input); return url.pathname === '/api/playlist/list' && url.searchParams.get('cat') === '欧美'; })).toBe(true);
  expect(requests.some(input => new URL(input).searchParams.get('cat') === '粤语经典')).toBe(false);
});

test('home loads real feed shapes without importing or playing; opening, partial collection and reload retain usable tracks', async ({ page }) => {
  const requests = await fixtures(page);
  await page.goto('/');
  const shelf = page.getByTestId('online-shelf-全部-hot');
  await shelf.scrollIntoViewIfNeeded();
  await expect(shelf.getByRole('button', { name: '打开在线歌单 全部歌单1', exact: true })).toBeVisible();
  expect(requests.some(url => url.includes('/api/playlist/list'))).toBe(true);
  expect(requests.some(url => url.includes('/api/v6/playlist/detail'))).toBe(false);
  const region = page.getByRole('region', { name: '热门歌单，左右滑动浏览更多歌单', exact: true });
  const bounds = (await region.boundingBox())!;
  await page.mouse.move(bounds.x + bounds.width - 30, bounds.y + 30); await page.mouse.down();
  await page.mouse.move(bounds.x + 30, bounds.y + 30, { steps: 12 }); await page.mouse.up();
  await expect.poll(() => region.evaluate(el => el.scrollLeft)).toBeGreaterThan(180);
  await expect(page).toHaveURL('/');
  await region.focus(); await region.press('ArrowLeft'); await region.press('ArrowLeft');
  await expect.poll(() => region.evaluate(el => el.scrollLeft)).toBe(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('yinxinle.library.v1') || '{}').records.some((r: any) => r.id.startsWith('playlist:online-')))).toBe(false);
  expect(await page.evaluate(() => (window as any).__onlineAudios.every((a: HTMLAudioElement) => a.paused))).toBe(true);
  const avatar = await page.getByRole('button', { name: '编辑个人资料和头像', exact: true }).boundingBox();
  expect(avatar!.y).toBeGreaterThanOrEqual(0); expect(avatar!.y).toBeLessThan(4);
  await shelf.getByRole('button', { name: '打开在线歌单 全部歌单1', exact: true }).click();
  await expect(page.getByRole('heading', { name: '全部歌单1', exact: true })).toBeVisible();
  await expect(page.getByText(/歌单 12 首，当前可读取 3 首/)).toBeVisible();
  await expect(page.getByRole('button', { name: '播放在线歌单歌曲 在线歌曲1', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '收藏当前可读取的 3 首歌曲', exact: true }).click();
  await expect(page.getByRole('button', { name: '已收藏这份歌单', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText(/当前可读取 3 首/)).toBeVisible();
  expect(await page.evaluate(() => (window as any).__onlineAudios.every((a: HTMLAudioElement) => a.paused))).toBe(true);
  await page.getByRole('tab', { name: '音乐库', exact: true }).click();
  await expect(page.getByRole('button', { name: '打开歌单 全部歌单1', exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: '打开歌单 全部歌单1', exact: true }).click();
  await expect(page.getByRole('button', { name: '播放 在线歌曲1', exact: true })).toBeVisible();
});

test('category and pagination requests stay distinct, preserve prior results on failure and retry the failed page', async ({ page }) => {
  const requests = await fixtures(page, true);
  await page.goto('/playlists?category=华语&order=hot');
  await expect(page.getByRole('button', { name: '打开在线歌单 华语歌单1', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '加载更多在线歌单', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('503');
  expect(await page.getByTestId('online-playlist-grid').getByRole('button', { name: /^打开在线歌单 华语歌单/ }).count()).toBeGreaterThan(0);
  await page.getByRole('button', { name: '重试加载歌单', exact: true }).click();
  await expect.poll(() => requests.filter(u => new URL(u).searchParams.get('offset') === '20').length).toBe(2);
  await page.getByRole('button', { name: '放松', exact: true }).click();
  await expect(page.getByRole('button', { name: '打开在线歌单 放松歌单1', exact: true })).toBeVisible();
  expect(requests.some(u => new URL(u).searchParams.get('cat') === '放松')).toBe(true);
  await page.getByRole('button', { name: '打开在线歌单 放松歌单1', exact: true }).click();
  await expect(page.getByRole('heading', { name: '放松歌单1', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '返回在线歌单', exact: true }).click();
  await expect(page.getByRole('button', { name: '打开在线歌单 放松歌单1', exact: true })).toBeVisible();
  for (const viewport of [{ width: 375, height: 667 }, { width: 1194, height: 834 }]) {
    await page.setViewportSize(viewport);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(page.getByRole('tab', { name: '设置', exact: true })).toBeInViewport();
  }
});

test('online playlist playback uses the imported source and advances actual audio', async ({ page }) => {
  await fixtures(page);
  await page.goto('/settings');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '导入 .js 音源', exact: true }).click();
  await (await chooser).setFiles({ name: 'online-test.js', mimeType: 'application/javascript', buffer: Buffer.from(`/** @name 在线歌单播放验证 */\nlx.on('request', async () => 'https://audio.example.test/online.wav');lx.send('inited',{sources:{wy:{type:'music',actions:['musicUrl'],qualitys:['128k']}}});`) });
  await expect(page.getByText('初始化成功', { exact: true })).toBeVisible();
  await page.goto('/playlists?category=流行&order=hot');
  await page.getByRole('button', { name: '打开在线歌单 流行歌单1', exact: true }).click();
  await expect(page.getByRole('button', { name: '播放在线歌单', exact: true })).toBeEnabled();
  expect(await page.evaluate(() => (window as any).__onlineAudios.every((a: HTMLAudioElement) => a.paused))).toBe(true);
  await page.getByRole('button', { name: '播放在线歌单', exact: true }).click();
  await expect(page.getByTestId('player-bar').getByRole('button', { name: '暂停播放', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as any).__onlineAudios.at(-1).currentTime)).toBeGreaterThan(.2);
  await page.getByTestId('player-bar').getByRole('button', { name: '暂停播放', exact: true }).click();
});
