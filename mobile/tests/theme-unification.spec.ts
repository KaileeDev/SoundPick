import { expect, Locator, test } from '@playwright/test';

async function expectDarkSurface(locator: Locator) {
  await expect(locator).toBeVisible();
  const paint = await locator.evaluate(element => {
    let node: Element | null = element;
    while (node) {
      const color = getComputedStyle(node).backgroundColor;
      if (color.startsWith('rgb(')) return color.match(/\d+/g)!.slice(0, 3).map(Number);
      node = node.parentElement;
    }
    return [255, 255, 255];
  });
  expect(Math.max(...paint)).toBeLessThan(65);
}

test('legacy light preferences cannot leak into queue, library details, settings or action sheets', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.addInitScript(() => localStorage.setItem('yinxinle.appearance.v1', JSON.stringify({ version: 1, theme: 'light', textSize: 'system' })));
  await page.goto('/settings');
  await expectDarkSurface(page.getByRole('heading', { name: '设置', exact: true }));
  await expect(page.getByRole('radio', { name: '播放器底色：浅色', exact: true })).toBeChecked();
  await page.getByTestId('player-bar').getByRole('button', { name: '播放队列', exact: true }).click();
  await expectDarkSurface(page.getByTestId('playback-queue'));
  await expect(page.getByRole('heading', { name: /^播放队列 · / })).toHaveCSS('color', 'rgb(255, 255, 255)');
  await page.getByRole('button', { name: '队列操作 海风来信', exact: true }).click();
  await expectDarkSurface(page.getByRole('heading', { name: '海风来信', exact: true }));
  await expect(page.getByRole('button', { name: '播放这首', exact: true }).getByText('播放这首', { exact: true })).toHaveCSS('color', 'rgb(255, 255, 255)');
  await page.getByRole('button', { name: '关闭', exact: true }).click();
  await page.getByRole('button', { name: '关闭播放器', exact: true }).click();
  await page.goto('/library?filter=tracks');
  await expectDarkSurface(page.getByRole('button', { name: '播放 海风来信', exact: true }));
  await page.goto('/library?playlistId=my-road');
  await expectDarkSurface(page.getByRole('heading', { name: '在路上', exact: true }));
  await page.goto('/library?filter=playlists');
  await page.getByRole('button', { name: '新建歌单', exact: true }).click();
  await expectDarkSurface(page.getByRole('heading', { name: '新建歌单', exact: true }));
  await expectDarkSurface(page.getByRole('textbox', { name: '歌单名称', exact: true }));
  await expect(page.getByRole('button', { name: '创建歌单', exact: true }).getByText('创建歌单', { exact: true })).toHaveCSS('color', 'rgb(255, 255, 255)');
  await page.getByRole('button', { name: '关闭', exact: true }).click();
  await page.goto('/favorites');
  await expectDarkSurface(page.getByRole('heading', { name: '已点赞的歌曲', exact: true }));
  await page.getByRole('tab', { name: '设置', exact: true }).click();
  await page.getByRole('button', { name: '管理本机文件', exact: true }).click();
  await expectDarkSurface(page.getByRole('heading', { name: /离线|本机文件/ }).last());
});
