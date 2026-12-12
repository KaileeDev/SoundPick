import { expect, Page } from '@playwright/test';

/** The home mix changes daily. Use its displayed order as the playback contract. */
export async function startHomeQueue(page: Page) {
  const songs = page.getByTestId('listening-shelf').getByRole('button', { name: /^开始收听 / });
  await expect(songs.nth(1)).toBeVisible();
  const titles = await songs.evaluateAll(rows => rows.map(row => row.getAttribute('aria-label')!.slice('开始收听 '.length)));
  const index = titles.indexOf('海风来信');
  expect(index).toBeGreaterThanOrEqual(0);
  await songs.nth(index).click();
  return titles[(index + 1) % titles.length];
}
export async function openCurrentPlayer(page: Page) {
  await page.getByRole('button', { name: '编辑个人资料和头像', exact: true }).click();
  await page.getByRole('button', { name: '打开播放器', exact: true }).click();
  await expect(page.getByTestId('full-player')).toBeVisible();
}
