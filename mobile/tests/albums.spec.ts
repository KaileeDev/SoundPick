import { expect, test } from '@playwright/test';

test('album covers browse, open only their tracks and play an album without changing playlists', async ({ page }) => {
  await page.goto('/library?filter=tracks');
  await page.getByRole('tab', { name: '专辑', exact: true }).click();
  await expect(page.getByTestId('album-browser')).toBeVisible();
  const before = await page.evaluate(() => localStorage.getItem('yinxinle.library.v1'));
  const first = await page.getByTestId('selected-album-name').innerText();
  await page.getByRole('button', { name: '下一张专辑', exact: true }).click();
  await expect(page.getByTestId('selected-album-name')).not.toHaveText(first);
  const selected = await page.getByTestId('selected-album-name').innerText();
  const selectedCover = page.getByRole('button', { name: new RegExp(`^打开专辑 ${selected.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}，`) });
  await expect(selectedCover).toBeInViewport();
  await expect.poll(async () => selectedCover.evaluate(el => {
    const gallery = el.closest('[data-testid="album-coverflow"]')!.getBoundingClientRect(), cover = el.getBoundingClientRect();
    return Math.abs((cover.left + cover.width / 2) - (gallery.left + gallery.width / 2));
  })).toBeLessThan(5);
  await page.getByRole('button', { name: '查看专辑歌曲', exact: true }).click();
  await expect(page.getByRole('heading', { name: selected, exact: true })).toBeVisible();
  const songs = await page.getByRole('button', { name: /^播放 / }).all();
  expect(songs.length).toBeGreaterThan(0);
  await page.getByRole('button', { name: '播放全部', exact: true }).click();
  await expect(page.getByTestId('player-bar').getByRole('button', { name: '暂停播放', exact: true })).toBeVisible();
  const queue = await page.evaluate(() => JSON.parse(localStorage.getItem('yinxinle.player.v1') || '{}').queueIds);
  expect(queue.length).toBe(songs.length);
  await page.getByTestId('player-bar').getByRole('button', { name: '暂停播放', exact: true }).click();
  await page.reload();
  await expect(page.getByRole('heading', { name: selected, exact: true })).toBeVisible();
  await page.getByRole('button', { name: '返回专辑', exact: true }).click();
  await expect(page.getByTestId('album-browser')).toBeVisible();
  const after = await page.evaluate(() => localStorage.getItem('yinxinle.library.v1'));
  expect(JSON.parse(after!).records.filter((r: any) => r.kind === 'playlist').sort((a: any, b: any) => a.id.localeCompare(b.id))).toEqual(JSON.parse(before!).records.filter((r: any) => r.kind === 'playlist').sort((a: any, b: any) => a.id.localeCompare(b.id)));
});

test('album navigation stays centered after resize, supports reduced motion, search and empty results', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
  await page.goto('/library?filter=albums');
  for (const viewport of [{ width: 375, height: 667 }, { width: 844, height: 390 }, { width: 834, height: 1194 }, { width: 1112, height: 834 }, { width: 746, height: 1120 }, { width: 1120, height: 746 }, { width: 840, height: 1260 }, { width: 1260, height: 840 }]) {
    await page.setViewportSize(viewport);
    await expect(page.getByTestId('album-browser')).toBeVisible();
    await page.getByRole('button', { name: '下一张专辑', exact: true }).scrollIntoViewIfNeeded();
    await expect(page.getByRole('button', { name: '查看专辑歌曲', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  const search = page.getByRole('textbox', { name: '搜索音乐、歌手、歌单', exact: true });
  await search.fill('自然之间');
  await expect(page.getByTestId('selected-album-name')).toHaveText('自然之间 · 原创试听');
  await expect(page.getByRole('button', { name: '下一张专辑', exact: true })).toBeDisabled();
  await search.fill('不存在的专辑');
  await expect(page.getByText('还没有匹配的专辑', { exact: true })).toBeVisible();
  await search.fill('');
  await expect(page.getByTestId('album-browser')).toBeVisible();
});
