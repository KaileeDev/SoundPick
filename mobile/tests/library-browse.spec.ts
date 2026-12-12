import { expect, Page, test } from '@playwright/test';
import path from 'node:path';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const search = (page: Page) => page.getByRole('textbox', { name: '搜索音乐、歌手、歌单', exact: true });

test('library search plays only the matching songs and keeps the chosen layout after closing', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 750 });
  await page.goto('/library');
  await button(page, '切换为网格视图').click();
  await button(page, '搜索音乐库').click();
  await page.getByRole('textbox', { name: '搜索音乐库内容' }).fill('拾音　慢下来');
  await expect(page.getByTestId('library-hub').getByRole('button', { name: /^播放 / })).toHaveCount(2);
  await button(page, '仅看歌曲').click();
  await button(page, '播放 日光落在窗边').click();
  await expect(page.getByTestId('player-bar').getByRole('button', { name: '暂停播放', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('yinxinle.player.v1') ?? '{}').queueIds))
    .toEqual(['demo-coast', 'demo-morning']);
  await button(page, '关闭音乐库搜索').click();
  await expect(button(page, '切换为列表视图')).toBeVisible();
});

test('intersection of offline, liked and unfiled songs uses a real imported file and never includes missing copies', async ({ page }) => {
  await page.addInitScript(() => {
    const data = { id: 'local-missing', title: '缺失的副本', source: 'local', duration: 48, artist: '拾音', album: '测试', cover: 'night' };
    localStorage.setItem('yinxinle.library.v1', JSON.stringify({ version: 2, history: [], records: [
      { id: 'track:local-missing', kind: 'track', updatedAt: 1, deleted: false, data },
      { id: 'favorite:local-missing', kind: 'favorite', updatedAt: 1, deleted: false, data: { trackId: 'local-missing' } },
    ] }));
  });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/library');
  await button(page, '查看全部歌曲').click();
  await expect(button(page, '播放 缺失的副本')).toBeVisible();
  const picker = page.waitForEvent('filechooser');
  await button(page, '导入音乐').click();
  await (await picker).setFiles(path.resolve('assets/audio/coast.wav'));
  await button(page, '完成导入').click();
  await button(page, '喜欢 coast').click();
  for (const name of ['已点赞', '未入歌单', '本机可听']) await button(page, name).click();
  await expect(button(page, '播放 缺失的副本')).toHaveCount(0);
  await expect(button(page, '播放 coast')).toBeVisible();
  await page.context().setOffline(true);
  await button(page, '播放结果').click();
  await expect(button(page, '暂停播放')).toBeVisible();
  await button(page, '暂停播放').click();
  await page.context().setOffline(false);
  await button(page, '批量管理').click();
  await button(page, '全选当前结果').click();
  await expect(page.getByText('已选择 1 首', { exact: true })).toBeVisible();
  await button(page, '加入歌单').click();
  await button(page, '新建歌单').last().click();
  await page.getByRole('textbox', { name: '歌单名称' }).fill('离线收藏');
  await button(page, '创建歌单').click();
  await expect(page.getByText('没有匹配的音乐', { exact: true })).toBeVisible();
  await button(page, '完成管理').click();
  await button(page, '清空搜索和筛选').click();
  await expect(button(page, '播放 缺失的副本')).toBeVisible();
  await expect(button(page, '播放 coast')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('filtered playlists never reorder a partial selection, and missing links do not expose the full library', async ({ page }) => {
  await page.goto('/library?playlistId=my-road');
  await button(page, '本机可听').click();
  await expect(button(page, '调整顺序')).toBeDisabled();
  await button(page, '批量管理').click();
  await button(page, '全选当前结果').click();
  await expect(page.getByText('已选择 3 首', { exact: true })).toBeVisible();
  await search(page).fill('远山');
  await expect(page.getByText('已选择 0 首', { exact: true })).toBeVisible();
  await expect(button(page, '从音乐库删除')).toBeDisabled();
  await button(page, '完成管理').click();
  await button(page, '本机可听').click();
  await expect(button(page, '调整顺序')).toBeDisabled();
  await search(page).fill('');
  await expect(button(page, '调整顺序')).toBeEnabled();
  await page.goto('/library?playlistId=deleted-playlist');
  await expect(page.getByText('这份歌单已不在音乐库')).toBeVisible();
  await expect(button(page, '批量管理')).toHaveCount(0);
  await expect(button(page, '播放 海风来信')).toHaveCount(0);
  await button(page, '返回音乐库').click();
  await expect(page.getByTestId('library-hub')).toBeVisible();
});

test('after returning from album tracks the matching shelf and cover remain selected', async ({ page }) => {
  await page.goto('/library');
  await button(page, '查看全部专辑').click();
  await search(page).fill('原创试听');
  await button(page, '下一张专辑').click();
  const selected = page.getByTestId('selected-album-name');
  await expect(selected).toHaveText('自然之间 · 原创试听');
  await button(page, '查看专辑歌曲').click();
  await expect(search(page)).toHaveValue('');
  await button(page, '返回专辑').click();
  await expect(search(page)).toHaveValue('原创试听');
  await expect(selected).toHaveText('自然之间 · 原创试听');
});

test('10,000 local records stay virtualized, searchable by album and artist and excluded when files are absent', async ({ page }) => {
  await page.addInitScript(() => {
    const records = Array.from({ length: 10_000 }, (_, index) => {
      const id = 'local-' + index;
      return { id: 'track:' + id, kind: 'track', updatedAt: 1, deleted: false, data: {
        id, title: '曲目' + index, artist: 'Blue', source: 'local', duration: 48, album: '合集' + index, cover: 'coast',
      } };
    });
    localStorage.setItem('yinxinle.library.v1', JSON.stringify({ version: 2, records, history: [] }));
  });
  await page.goto('/library?filter=tracks');
  await expect(page.getByText('10000 首音乐 · 0 份歌单', { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(button(page, '播放 曲目0')).toBeVisible();
  expect(await page.locator('[data-testid^="track-row-"]').count()).toBeLessThan(100);
  await search(page).fill('合集９９９９ blue');
  await expect(button(page, '播放 曲目9999')).toBeVisible();
  await expect(page.locator('[data-testid^="track-row-"]')).toHaveCount(1);
  await button(page, '本机可听').click();
  await expect(page.getByText('没有匹配的音乐')).toBeVisible();
});

test('large-text landscape search keeps keyboard focus and scrolls results clear of active playback', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 320 });
  await page.addInitScript(() => {
    localStorage.setItem('yinxinle.appearance.v1', JSON.stringify({ version: 1, textSize: 'larger', theme: 'dark' }));
    localStorage.setItem('soundpick.library-view.v1', JSON.stringify({ layout: 'grid' }));
  });
  await page.goto('/library');
  await button(page, '搜索音乐库').click();
  const field = page.getByRole('textbox', { name: '搜索音乐库内容' });
  await field.fill('拾');
  await expect(button(page, '播放 海风来信')).toBeVisible();
  await expect(field).toBeFocused();
  await field.fill('拾音');
  await button(page, '播放 海风来信').click();
  await expect(button(page, '暂停播放')).toBeVisible();
  const target = button(page, '播放 远山与回声');
  await target.evaluate(element => element.scrollIntoView({ block: 'start' }));
  await expect.poll(async () => {
    const row = await target.boundingBox(), bar = await page.getByTestId('player-bar').boundingBox();
    return !!row && !!bar && row.y >= 0 && row.y + row.height <= bar.y;
  }).toBe(true);
  await target.click();
  await expect(page.getByTestId('player-bar')).toContainText('远山与回声');
});

test('search virtualizes mixed playlist and song hits and isolates special-character queries', async ({ page }) => {
  await page.addInitScript(() => {
    const records = Array.from({ length: 10_000 }, (_, index) => {
      const id = 'local-' + index, playlist = index < 1000, kind = playlist ? 'playlist' : 'track';
      const data = playlist ? { id, name: '月色 ' + index, cover: 'coast', description: '', trackIds: ['local-9999'] }
        : { id, title: '月色 / ♫ ' + index, artist: 'Blue', source: 'local', duration: 48, album: '合集' + index, cover: 'coast' };
      return { id: kind + ':' + id, kind, updatedAt: 1, deleted: false, data };
    });
    localStorage.setItem('yinxinle.library.v1', JSON.stringify({ version: 2, records, history: [] }));
    localStorage.setItem('yinxinle.search.v1', JSON.stringify({ mode: 'library', query: '月色' }));
  });
  await page.goto('/search');
  const playlists = page.getByTestId('local-playlist-result');
  await expect(playlists.first()).toBeVisible({ timeout: 20_000 });
  expect(await playlists.count()).toBeLessThan(100);
  const field = page.getByRole('textbox', { name: '搜索音乐', exact: true });
  await field.fill('月色 ♫');
  await expect(button(page, '播放 月色 / ♫ 1000')).toBeVisible();
  expect(await page.locator('[data-testid^="track-row-"]').count()).toBeLessThan(100);
  await field.fill('９９９９ Blue');
  await expect(button(page, '播放 月色 / ♫ 9999')).toBeVisible();
  await expect(playlists).toHaveCount(0);
  await field.fill('月色 987');
  await playlists.first().click();
  await expect(button(page, '播放 月色 / ♫ 9999')).toBeVisible();
});
