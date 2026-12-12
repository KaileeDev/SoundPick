import { expect, Page, test } from '@playwright/test';
import path from 'node:path';

test.use({ hasTouch: true });

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 430, height: 932 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    const names = ['张国荣', 'G-DRAGON', 'BIGBANG', '邓紫棋'];
    const tracks = Array.from({ length: 12 }, (_, i) => ({ id: `shelf-${i + 1}`, title: `歌曲${String(i + 1).padStart(2, '0')}`, artist: '张国荣', album: `专辑${String(i + 1).padStart(2, '0')}`, duration: 48, cover: 'coast', source: 'url', url: `https://audio.example.test/shelf-${i + 1}.wav` }));
    localStorage.setItem('yinxinle.library.v1', JSON.stringify({ version: 2, history: tracks.map(t => t.id), records: [
      ...tracks.map(data => ({ id: `track:${data.id}`, kind: 'track', data, updatedAt: 1, deleted: false })),
      { id: 'playlist:shelf-list', kind: 'playlist', data: { id: 'shelf-list', name: '哥哥的歌', description: '', cover: 'coast', trackIds: tracks.map(t => t.id) }, updatedAt: 1, deleted: false },
      { id: 'playlist:long-title', kind: 'playlist', data: { id: 'long-title', name: '一份名字很长的私人音乐歌单'.repeat(3), description: '', cover: 'coast', trackIds: [] }, updatedAt: 1, deleted: false },
    ] }));
    localStorage.setItem('soundpick.music-profile.v1', JSON.stringify({ name: '听众', avatar: '', artists: names.map((name, i) => ({ id: `artist-${i}`, name, image: 'coast', addedAt: 1 })), mix: tracks, generatedAt: 1 }));
    const NativeAudio = window.Audio;
    (window as any).__shelfAudios = [];
    window.Audio = class extends NativeAudio { constructor(src?: string) { super(src); (window as any).__shelfAudios.push(this); } };
  });
  await page.route('https://audio.example.test/*.wav', route => route.fulfill({ path: path.resolve('assets/audio/coast.wav'), contentType: 'audio/wav' }));
});

async function drag(page: Page, shelf: string, direction: 'left' | 'right') {
  const region = page.getByTestId(shelf);
  await region.scrollIntoViewIfNeeded();
  const box = (await region.boundingBox())!;
  const from = direction === 'left' ? box.x + box.width - 60 : box.x + 60;
  const to = direction === 'left' ? box.x + 60 : box.x + box.width - 60;
  await page.mouse.move(from, box.y + 24);
  await page.mouse.down();
  await page.mouse.move(to, box.y + 24, { steps: 12 });
  await page.mouse.up();
}

test('three-song groups drag both ways without playing a song; a subsequent click still plays', async ({ page }) => {
  await page.goto('/');
  const shelf = page.getByTestId('listening-shelf');
  await expect(shelf).toBeVisible();
  const initialAudioCount = await page.evaluate(() => (window as any).__shelfAudios.length);
  await drag(page, 'listening-shelf', 'left');
  await expect.poll(() => shelf.evaluate(el => el.scrollLeft)).toBe(398);
  expect((await page.getByRole('button', { name: '开始收听 歌曲04', exact: true }).boundingBox())!.x).toBe(16);
  expect(await page.evaluate(() => (window as any).__shelfAudios.length)).toBe(initialAudioCount);
  expect(await page.evaluate(() => (window as any).__shelfAudios.every((a: HTMLAudioElement) => a.paused))).toBe(true);
  await drag(page, 'listening-shelf', 'right');
  await expect.poll(() => shelf.evaluate(el => el.scrollLeft)).toBe(0);
  await page.getByRole('button', { name: '开始收听 歌曲01', exact: true }).click();
  await expect(page.getByTestId('player-bar').getByRole('button', { name: '暂停播放', exact: true })).toBeVisible();
  await page.getByTestId('player-bar').getByRole('button', { name: '暂停播放', exact: true }).click();
});

test('recent albums drag and keyboard scroll horizontally, while vertical page scrolling remains available', async ({ page }) => {
  await page.goto('/');
  const shelf = page.getByTestId('recent-shelf');
  await drag(page, 'recent-shelf', 'left');
  await expect.poll(() => shelf.evaluate(el => el.scrollLeft)).toBe(372);
  expect(await page.evaluate(() => (window as any).__shelfAudios.every((a: HTMLAudioElement) => a.paused))).toBe(true);
  await shelf.focus();
  await shelf.press('ArrowRight');
  await expect.poll(() => shelf.evaluate(el => el.scrollLeft)).toBe(496);
  await shelf.press('ArrowLeft');
  await expect.poll(() => shelf.evaluate(el => el.scrollLeft)).toBe(372);
  const before = await page.getByTestId('music-home').evaluate(el => el.scrollTop);
  const box = (await shelf.boundingBox())!;
  await page.mouse.move(box.x + 80, box.y + 30);
  await page.mouse.wheel(0, 250);
  await expect.poll(() => page.getByTestId('music-home').evaluate(el => el.scrollTop)).toBeGreaterThan(before);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('reference spacing stays aligned across home, search and library at 430 points', async ({ page }) => {
  await page.goto('/');
  const first = page.getByRole('button', { name: '开始收听 歌曲01', exact: true });
  await expect(first).toBeVisible();
  expect((await first.boundingBox())!.x).toBe(16);
  expect((await first.boundingBox())!.y).toBe(312);
  expect((await first.boundingBox())!.height).toBe(48);
  expect((await page.getByTestId('listening-page-0').boundingBox())!.height).toBe(176);
  expect((await page.getByRole('button', { name: '最近播放 专辑01', exact: true }).boundingBox())!.y).toBe(572);
  await page.getByRole('tab', { name: '搜索', exact: true }).click();
  const field = page.getByTestId('music-search-field');
  await expect(field).toBeVisible();
  expect((await field.boundingBox())!).toMatchObject({ x: 16, y: 60, width: 398, height: 48 });
  await page.getByRole('tab', { name: '音乐库', exact: true }).click();
  const liked = page.getByRole('button', { name: /^已点赞的歌曲，/ });
  await expect(liked).toBeVisible();
  expect((await liked.boundingBox())!).toMatchObject({ x: 16, y: 140, height: 80 });
  expect((await page.getByRole('button', { name: '打开歌单 ' + '一份名字很长的私人音乐歌单'.repeat(3), exact: true }).boundingBox())!.height).toBe(80);
  expect(await page.getByRole('heading', { name: '音乐库', exact: true }).evaluate(el => el.getBoundingClientRect().x)).toBe(56);
});

test('touch swipes reveal more recommendation groups and recent albums without activating their buttons', async ({ page, context }) => {
  await page.goto('/');
  const session = await context.newCDPSession(page);
  for (const [id, step] of [['listening-shelf', 398], ['recent-shelf', 124]] as const) {
    const shelf = page.getByTestId(id);
    await shelf.scrollIntoViewIfNeeded();
    const box = (await shelf.boundingBox())!;
    const y = box.y + 24, start = box.x + box.width - 60;
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: start, y }] });
    for (let i = 1; i <= 10; i++) {
      await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: start - i * 28, y }] });
    }
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(() => shelf.evaluate(el => el.scrollLeft)).toBeGreaterThan(100);
    await expect.poll(async () => {
      const offset = await shelf.evaluate(el => el.scrollLeft);
      return Math.abs(offset / step - Math.round(offset / step));
    }).toBeLessThan(.01);
    await expect(page).toHaveURL('/');
  }
  expect(await page.evaluate(() => (window as any).__shelfAudios.every((a: HTMLAudioElement) => a.paused))).toBe(true);
  await session.detach();
});

test('recommendation groups stay aligned through phone, tablet, desktop and tab changes', async ({ page }) => {
  await page.goto('/');
  const shelf = page.getByTestId('listening-shelf');
  await shelf.focus(); await shelf.press('ArrowRight');
  await expect.poll(() => shelf.evaluate(el => el.scrollLeft)).toBe(398);
  for (const viewport of [{ width: 834, height: 1194 }, { width: 1440, height: 1000 }, { width: 430, height: 932 }]) {
    await page.setViewportSize(viewport);
    const group = page.getByTestId('listening-page-1');
    const heading = page.getByRole('heading', { name: '开始收听', exact: true });
    await expect.poll(async () => Math.abs((await group.boundingBox())!.x - (await heading.boundingBox())!.x)).toBeLessThan(1);
    await expect.poll(() => group.evaluate(el => {
      const shelf = el.closest('[data-horizontal-shelf]')!;
      return Math.abs(shelf.scrollLeft - el.getBoundingClientRect().width);
    })).toBeLessThan(1);
    if (viewport.width >= 768) {
      const next = await page.getByTestId('listening-page-2').boundingBox();
      expect(next!.x).toBeLessThan(viewport.width - 200);
    }
    await page.getByRole('tab', { name: '搜索', exact: true }).click();
    await page.getByRole('tab', { name: '主页', exact: true }).click();
    await expect.poll(async () => Math.abs((await group.boundingBox())!.x - (await heading.boundingBox())!.x)).toBeLessThan(1);
  }
  expect(await page.evaluate(() => (window as any).__shelfAudios.every((a: HTMLAudioElement) => a.paused))).toBe(true);
});
