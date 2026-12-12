import { openCurrentPlayer } from './navigation';
import { expect, Page, test } from '@playwright/test';

const initial = ['demo-coast', 'demo-morning'];
const snapshot = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('yinxinle.player.v1') || '{}'));
async function queueEquals(page: Page, ids: string[]) { await expect.poll(async () => (await snapshot(page)).queueIds).toEqual(ids); }
async function more(page: Page, title: string, action: string) {
  await page.getByRole('button', { name: `更多操作 ${title}`, exact: true }).click();
  await page.getByRole('button', { name: action, exact: true }).click();
}
async function closePlayer(page: Page) { await page.getByRole('button', { name: '关闭播放器', exact: true }).click(); }
test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    const Original = window.Audio; (window as any).__audios = [];
    window.Audio = class extends Original { constructor(src?: string) { super(src); (window as any).__audios.push(this); } };
  });
});

test('media entry opens the restored song’s lyrics without changing playback or the queue', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 960 });
  await page.addInitScript(ids => {
    if (localStorage.getItem('yinxinle.player.v1')) return;
    localStorage.setItem('yinxinle.player.v1', JSON.stringify({
      version: 1, currentId: ids[0], queueIds: ids, position: 17, mode: 'order',
      volume: .5, historyIds: [], updatedAt: 1,
    }));
  }, initial);
  await page.goto('/?player=lyrics');
  const player = page.getByTestId('full-player');
  await expect(player.getByRole('tab', { name: '播放器歌词', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(player.getByTestId('lyrics-panel')).toBeVisible();
  await expect(player.getByRole('button', { name: '开始播放', exact: true })).toBeVisible();
  await expect.poll(async () => (await snapshot(page)).position).toBe(17);
  expect((await snapshot(page)).currentId).toBe(initial[0]);
  await queueEquals(page, initial);
  await closePlayer(page);
  await page.reload();
  await expect(player).toHaveCount(0);
  await page.goto('/?player=system-media');
  await expect(page.getByRole('tab', { name: '主页', exact: true })).toBeVisible();
  await expect(page).toHaveURL(url => url.searchParams.get('player') !== 'system-media');
  await expect(player).toHaveCount(0);
});

test('queue appends, prioritizes, reorders and clears without deleting music or starting paused audio', async ({ page }) => {
  await page.addInitScript(ids => {
    if (!localStorage.getItem('yinxinle.player.v1')) localStorage.setItem('yinxinle.player.v1', JSON.stringify({ version: 1, currentId: ids[0], queueIds: ids, position: 13, mode: 'order', volume: .5, historyIds: [], lastPlayedId: null, updatedAt: 1 }));
  }, initial);
  await page.goto('/library?filter=tracks'); await more(page, '走进一片绿', '加入播放队列');
  await queueEquals(page, [...initial, 'demo-forest']);
  await more(page, '风经过的地方', '下一首播放');
  await queueEquals(page, ['demo-coast', 'demo-meadow', 'demo-morning', 'demo-forest']);
  await more(page, '走进一片绿', '加入播放队列');
  await queueEquals(page, ['demo-coast', 'demo-meadow', 'demo-morning', 'demo-forest']);
  await page.getByTestId('player-bar').getByRole('button', { name: '播放队列', exact: true }).click();
  await page.getByRole('button', { name: '整理顺序', exact: true }).click();
  await page.getByRole('button', { name: '移动 走进一片绿 到指定位置', exact: true }).click();
  await page.getByRole('textbox', { name: '队列中的新位置（1–4）', exact: true }).fill('1');
  await page.getByRole('button', { name: '移动到此位置', exact: true }).click();
  await queueEquals(page, ['demo-forest', 'demo-coast', 'demo-meadow', 'demo-morning']);
  await page.getByRole('button', { name: '完成整理', exact: true }).click();
  await page.getByRole('button', { name: '队列操作 海风来信', exact: true }).click();
  await page.getByRole('button', { name: '从播放队列移除', exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).currentId).toBe('demo-meadow');
  await expect.poll(async () => (await snapshot(page)).nextTrackId).toBe(null);
  expect(await page.evaluate(() => (window as any).__audios.every((a: HTMLAudioElement) => a.paused))).toBe(true);
  await closePlayer(page); await page.reload();
  await queueEquals(page, ['demo-forest', 'demo-meadow', 'demo-morning']);
  await page.getByTestId('player-bar').getByRole('button', { name: '播放队列', exact: true }).click();
  await page.getByRole('button', { name: '清空播放队列', exact: true }).click();
  await page.getByRole('button', { name: '确认清空队列', exact: true }).click();
  await expect(page.getByText('队列是空的', { exact: true })).toBeVisible(); await queueEquals(page, []);
  await closePlayer(page); await page.reload(); await queueEquals(page, []);
  await expect(page.getByRole('button', { name: '播放 海风来信', exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as any).__audios.every((a: HTMLAudioElement) => a.paused))).toBe(true);
});

test('play-next survives restart and overrides shuffle once; removing the playing song advances at its original position', async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('yinxinle.player.v1')) localStorage.setItem('yinxinle.player.v1', JSON.stringify({ version: 1, currentId: 'demo-morning', queueIds: ['demo-coast', 'demo-morning', 'demo-forest'], position: 0, mode: 'shuffle', volume: .5, historyIds: [], lastPlayedId: null, updatedAt: 1 }));
  });
  await page.goto('/library?filter=tracks'); await more(page, '风经过的地方', '下一首播放');
  await expect.poll(async () => (await snapshot(page)).nextTrackId).toBe('demo-meadow');
  await page.reload(); await expect.poll(async () => (await snapshot(page)).nextTrackId).toBe('demo-meadow');
  await page.getByTestId('player-bar').getByRole('button', { name: '下一首', exact: true }).click();
  await expect(page.getByRole('button', { name: '打开播放器，风经过的地方', exact: true })).toBeVisible();
  await expect.poll(async () => (await snapshot(page)).lastPlayedId).toBe('demo-meadow');
  await expect.poll(async () => (await snapshot(page)).nextTrackId).toBe(null);
  await page.getByTestId('player-bar').getByRole('button', { name: '播放队列', exact: true }).click();
  await page.getByRole('button', { name: '队列操作 风经过的地方', exact: true }).click();
  await page.getByRole('button', { name: '从播放队列移除', exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).lastPlayedId).toBe('demo-forest');
  await page.getByRole('button', { name: '清空播放队列', exact: true }).click();
  await page.getByRole('button', { name: '确认清空队列', exact: true }).click();
  await queueEquals(page, []);
  await expect.poll(() => page.evaluate(() => (window as any).__audios.every((a: HTMLAudioElement) => a.paused))).toBe(true);
});

test('full player keeps lyrics, queue and position across tablet, split-screen and landscape resizing', async ({ page }) => {
  await page.goto('/library?filter=tracks'); await page.getByTestId('player-bar').getByRole('button', { name: '打开播放器，海风来信', exact: true }).click();
  await expect(page.getByTestId('player-split-layout')).toBeVisible();
  await expect(page.getByTestId('player-bottom-controls')).toBeInViewport();
  await page.getByRole('button', { name: '歌曲封面浏览', exact: true }).click();
  await expect(page.getByTestId('player-albums')).toBeVisible();
  await page.getByRole('button', { name: '管理播放队列', exact: true }).click();
  await expect(page.getByTestId('playback-queue')).toBeInViewport();
  await closePlayer(page);
  await page.getByTestId('player-bar').getByRole('button', { name: '打开播放器，海风来信', exact: true }).click();
  await page.getByTestId('lyric-line-2').click();
  await expect.poll(async () => (await snapshot(page)).position).toBe(20);
  for (const viewport of [{ width: 834, height: 1194 }, { width: 375, height: 667 }, { width: 844, height: 390 }, { width: 1440, height: 1000 }]) {
    await page.setViewportSize(viewport);
    if (viewport.width < 820 || viewport.height < 600) await page.getByRole('tab', { name: '播放器歌词', exact: true }).click();
    else await expect(page.getByTestId('player-split-layout')).toBeVisible();
    await expect(page.getByTestId('lyrics-panel')).toBeVisible();
    await expect(page.getByRole('button', { name: '关闭播放器', exact: true })).toBeInViewport();
    await expect(page.getByRole('button', { name: '导入 LRC', exact: true })).toBeInViewport();
    await expect(page.getByTestId('lyric-line-2')).toBeInViewport({ ratio: .95 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect((await snapshot(page)).currentId).toBe('demo-coast');
    expect((await snapshot(page)).position).toBe(20);
  }
  await closePlayer(page);
});

test('app surfaces stay dark while cover-player brightness and reading preferences persist', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' }); await page.goto('/settings');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('radio', { name: '播放器底色：跟随系统', exact: true }).click();
  await page.getByRole('radio', { name: '播放器底色：浅色', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.getByRole('radio', { name: '播放器底色：浅色', exact: true })).toBeChecked();
  await page.getByTestId('player-bar').getByRole('button', { name: '打开播放器，海风来信', exact: true }).click();
  await expect(page.getByTestId('full-player').getByRole('heading', { name: '海风来信', exact: true })).toHaveCSS('color', 'rgb(9, 8, 5)');
  await closePlayer(page);
  await page.getByRole('radio', { name: '播放器底色：跟随系统', exact: true }).click();
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('radio', { name: '播放器底色：深色', exact: true }).click();
  await page.getByTestId('player-bar').getByRole('button', { name: '打开播放器，海风来信', exact: true }).click();
  await expect(page.getByTestId('full-player').getByRole('heading', { name: '海风来信', exact: true })).toHaveCSS('color', 'rgb(255, 253, 247)');
  await closePlayer(page);
  await page.getByRole('radio', { name: '文字大小：特大', exact: true }).click();
  await page.reload(); await expect(page.getByRole('radio', { name: '文字大小：特大', exact: true })).toBeChecked();
  for (const viewport of [{ width: 375, height: 667 }, { width: 844, height: 390 }, { width: 834, height: 1194 }, { width: 1440, height: 1000 }]) {
    await page.setViewportSize(viewport);
    await page.getByRole('tab', { name: '主页', exact: true }).click();
    await expect(page.getByTestId('player-bar')).toHaveCount(0);
    await openCurrentPlayer(page);
    await page.getByRole('tab', { name: '播放器歌词', exact: true }).click();
    await expect(page.getByRole('button', { name: '导入 LRC', exact: true })).toBeInViewport();
    await expect(page.getByRole('button', { name: '歌词设置', exact: true })).toBeInViewport();
    await expect(page.getByRole('button', { name: '开始播放', exact: true })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await closePlayer(page);
  }
});

test('home resumes the saved position and reflects real recent listening and favorites', async ({ page }) => {
  await page.goto('/library?filter=tracks'); await page.getByRole('button', { name: '喜欢 走进一片绿', exact: true }).click();
  await page.getByRole('button', { name: '播放 海风来信', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__audios.at(-1).currentTime)).toBeGreaterThan(.2);
  await page.getByTestId('player-bar').getByRole('button', { name: '暂停播放', exact: true }).click();
  const slider = page.getByRole('slider', { name: '播放进度', exact: true }), bounds = await slider.boundingBox();
  await slider.click({ position: { x: bounds!.width / 2, y: bounds!.height / 2 } });
  await expect.poll(async () => Math.abs((await snapshot(page)).position - 24)).toBeLessThan(1);
  const savedSecond = Math.floor((await snapshot(page)).position);
  await page.getByRole('tab', { name: '主页', exact: true }).click();
  await expect.poll(async () => Math.floor((await snapshot(page)).position)).toBe(savedSecond);
  await expect(page.getByRole('button', { name: '开始收听 走进一片绿', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '开始收听 海风来信', exact: true })).toBeVisible();
  await page.reload(); await expect.poll(async () => Math.floor((await snapshot(page)).position)).toBe(savedSecond);
  expect(await page.evaluate(() => (window as any).__audios.every((a: HTMLAudioElement) => a.paused))).toBe(true);
  await openCurrentPlayer(page);
  await page.getByTestId('full-player').getByRole('button', { name: '开始播放', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__audios.at(-1).currentTime)).toBeGreaterThan(23);
});

test('tablet player follows the cover in portrait and keeps favorite beside close after rotation', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 960 });
  await page.addInitScript(() => localStorage.setItem('yinxinle.player.v1', JSON.stringify({
    version: 1, currentId: 'demo-coast', queueIds: ['demo-coast', 'demo-forest'], mode: 'order',
    position: 0, volume: .5, historyIds: [], updatedAt: 1,
  })));
  await page.goto('/library?filter=tracks');
  await page.getByRole('button', { name: '打开播放器，海风来信', exact: true }).click();
  const player = page.getByTestId('full-player'), backdrop = player.getByTestId('player-artwork-backdrop');
  const color = () => backdrop.evaluate(el => getComputedStyle(el).backgroundColor);
  const fallback = 'rgb(125, 108, 76)';
  await expect(player.getByRole('tab', { name: '播放器封面' })).toBeVisible();
  await expect(backdrop).not.toHaveCSS('background-color', fallback);
  const coast = await color();
  await player.getByRole('button', { name: '下一首', exact: true }).click();
  await expect(player.getByRole('heading', { name: '走进一片绿' })).toBeVisible();
  await expect.poll(async () => [coast, fallback].includes(await color())).toBe(false);
  const forest = await color();
  await page.setViewportSize({ width: 960, height: 640 });
  await expect(player.getByTestId('player-split-layout')).toBeVisible();
  await expect(backdrop).toHaveCSS('background-color', forest);
  const favorite = player.getByRole('button', { name: /喜欢当前歌曲$/ });
  const close = player.getByRole('button', { name: '关闭播放器' });
  const heartBox = await favorite.boundingBox(), closeBox = await close.boundingBox();
  expect(heartBox!.x + heartBox!.width).toBeLessThan(closeBox!.x);
  expect(heartBox!.y + heartBox!.height / 2).toBeCloseTo(closeBox!.y + closeBox!.height / 2, 0);
  const before = await favorite.getAttribute('aria-label');
  await favorite.click();
  await expect(favorite).not.toHaveAttribute('aria-label', before!);
  await page.setViewportSize({ width: 640, height: 960 });
  await expect(backdrop).toHaveCSS('background-color', forest);
  await expect(favorite).toHaveCount(1);
});
