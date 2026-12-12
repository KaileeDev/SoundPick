import { expect, test, type Page } from '@playwright/test';
const queueIds = ['demo-coast', 'demo-forest', 'demo-morning', 'demo-night'];
const snapshot = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('yinxinle.player.v1') || '{}'));
async function openCovers(page: Page, title = '海风来信') {
  await page.goto('/library?filter=tracks');
  await page.getByRole('button', { name: `打开播放器，${title}`, exact: true }).click();
  await page.getByRole('button', { name: '歌曲封面浏览', exact: true }).click();
  await expect(page.getByTestId('player-albums')).toBeVisible();
}
async function expectCentered(page: Page, trackId: string) {
  const cover = page.getByTestId(`song-cover-${trackId}`);
  await expect(cover).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => cover.evaluate(el => {
    const gallery = el.closest('[data-testid="song-coverflow"]')!.getBoundingClientRect(), card = el.getBoundingClientRect();
    return Math.abs(card.left + card.width / 2 - gallery.left - gallery.width / 2);
  })).toBeLessThan(5);
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    const Original = window.Audio; (window as any).__albumAudios = [];
    window.Audio = class extends Original { constructor(src?: string) { super(src); (window as any).__albumAudios.push(this); } };
    if (!localStorage.getItem('yinxinle.player.v1')) localStorage.setItem('yinxinle.player.v1', JSON.stringify({ version: 1, currentId: 'demo-coast', queueIds: ['demo-coast', 'demo-forest', 'demo-morning', 'demo-night'], position: 13, mode: 'order', volume: .5, historyIds: [], updatedAt: 1 }));
  });
});

test('one square cover per queue song, including two from the same album; swiping browses without playing', async ({ page }, testInfo) => {
  await openCovers(page);
  const gallery = page.getByTestId('player-albums'), before = await snapshot(page);
  await expect(gallery.getByTestId('selected-song-title')).toHaveText('海风来信');
  await expect(gallery.getByTestId('selected-song-position')).toContainText('1 / 4');
  expect(await gallery.getByRole('button', { name: /^播放歌曲 / }).evaluateAll(elements => elements.map(el => el.getAttribute('data-testid')))).toEqual(queueIds.map(id => `song-cover-${id}`));
  // These demo songs share an album but remain separate, in their original queue slots.
  await expect(gallery.getByTestId('song-cover-demo-coast')).toHaveCount(1);
  await expect(gallery.getByTestId('song-cover-demo-morning')).toHaveCount(1);
  await expectCentered(page, 'demo-coast');
  const card = await gallery.getByTestId('song-cover-demo-coast').boundingBox();
  expect(Math.abs(card!.width - card!.height)).toBeLessThan(1);
  await expect(page.getByRole('tab', { name: '音乐库', exact: true })).not.toBeVisible();
  await gallery.getByTestId('song-coverflow').hover(); await page.mouse.wheel(392, 0);
  await expect(gallery.getByTestId('selected-song-title')).not.toHaveText('海风来信');
  const after = await snapshot(page);
  expect(after.queueIds).toEqual(before.queueIds); expect(after.position).toBe(13); expect(after.currentId).toBe(before.currentId);
  expect(await page.evaluate(() => (window as any).__albumAudios.every((audio: HTMLAudioElement) => audio.paused))).toBe(true);
  await expect(gallery.getByTestId('player-album-tracks')).toHaveCount(0);
  const screenshot = testInfo.outputPath('queue-song-covers.png');
  await gallery.screenshot({ path: screenshot });
  await testInfo.attach('Queue song covers', { path: screenshot, contentType: 'image/png' });
  await page.getByRole('button', { name: '返回播放器', exact: true }).click();
  await expect(page.getByTestId('player-split-layout')).toBeVisible();
  expect((await snapshot(page)).position).toBe(13);
});

test('initial current song and previous/next stay centered; clicking a cover preserves the full queue order', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('yinxinle.player.v1', JSON.stringify({ version: 1, currentId: 'demo-morning', queueIds: ['demo-coast', 'demo-forest', 'demo-morning', 'demo-night'], position: 13, mode: 'order', volume: .5, historyIds: [], updatedAt: 1 })));
  await openCovers(page, '日光落在窗边');
  const gallery = page.getByTestId('player-albums');
  await expect(gallery.getByTestId('selected-song-title')).toHaveText('日光落在窗边');
  await expectCentered(page, 'demo-morning');
  await gallery.getByRole('button', { name: '下一首', exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).currentId).toBe('demo-night');
  await expect(gallery.getByTestId('selected-song-title')).toHaveText('晚安，月亮');
  await expectCentered(page, 'demo-night');
  await gallery.getByRole('button', { name: '上一首', exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).currentId).toBe('demo-morning');
  await expectCentered(page, 'demo-morning');
  await gallery.getByTestId('song-cover-demo-forest').click();
  await expect.poll(async () => (await snapshot(page)).currentId).toBe('demo-forest');
  await expect(gallery.getByTestId('selected-song-title')).toHaveText('走进一片绿');
  await expectCentered(page, 'demo-forest');
  expect((await snapshot(page)).queueIds).toEqual(queueIds);
  await gallery.getByRole('button', { name: '下一首', exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).currentId).toBe('demo-morning');
  await expectCentered(page, 'demo-morning');
  expect((await snapshot(page)).queueIds).toEqual(queueIds);
});

test('an empty queue shows no library or album fallback', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('yinxinle.player.v1', JSON.stringify({ version: 1, currentId: 'demo-coast', queueIds: [], position: 13, mode: 'order', volume: .5, historyIds: [], updatedAt: 1 })));
  await openCovers(page);
  await expect(page.getByTestId('song-covers-empty')).toBeVisible();
  await expect(page.getByTestId('song-coverflow')).toHaveCount(0);
  expect((await snapshot(page)).queueIds).toEqual([]);
});

test('playing audio continues through browsing; controls and the selected cover stay reachable after rotation', async ({ page }) => {
  await page.goto('/library?filter=tracks'); await page.getByRole('button', { name: '播放 海风来信', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__albumAudios.at(-1).currentTime)).toBeGreaterThan(.2);
  await page.getByRole('button', { name: '打开播放器，海风来信', exact: true }).click();
  const before = await page.evaluate(() => ({ time: (window as any).__albumAudios.at(-1).currentTime, count: (window as any).__albumAudios.length }));
  await page.getByRole('button', { name: '歌曲封面浏览', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__albumAudios.at(-1).currentTime)).toBeGreaterThan(before.time + .1);
  expect(await page.evaluate(() => (window as any).__albumAudios.length)).toBe(before.count);
  for (const viewport of [{ width: 375, height: 667 }, { width: 844, height: 390 }, { width: 834, height: 1194 }, { width: 1112, height: 834 }, { width: 746, height: 1120 }, { width: 1120, height: 746 }, { width: 840, height: 1260 }, { width: 1260, height: 840 }]) {
    await page.setViewportSize(viewport);
    await expect(page.getByRole('button', { name: '返回播放器', exact: true })).toBeInViewport();
    await expect(page.getByRole('button', { name: '下一首', exact: true })).toBeInViewport();
    await expect(page.getByRole('button', { name: '暂停播放', exact: true })).toBeInViewport();
    await expectCentered(page, 'demo-coast');
    const card = await page.getByTestId('song-cover-demo-coast').boundingBox();
    expect(Math.abs(card!.width - card!.height)).toBeLessThan(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await page.getByRole('button', { name: '暂停播放', exact: true }).click();
  await page.getByRole('button', { name: '返回播放器', exact: true }).click();
  await expect(page.getByRole('button', { name: '开始播放', exact: true })).toBeVisible();
});
