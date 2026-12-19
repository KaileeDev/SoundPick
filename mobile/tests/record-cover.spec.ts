import { expect, test, type Page } from '@playwright/test';

async function openPlayer(page: Page, reduced = false) {
  await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' });
  await page.setViewportSize({ width: 430, height: 932 });
  await page.goto('/settings');
  await page.getByRole('button', { name: '打开播放器，海风来信', exact: true }).click();
  await expect(page.getByTestId('record-cover')).toBeVisible();
}

const angle = (page: Page) => page.getByTestId('record-artwork').evaluate(element => {
  const { a, b } = new DOMMatrixReadOnly(getComputedStyle(element).transform);
  return Math.atan2(b, a) * 180 / Math.PI;
});
const controls = (page: Page, name: string) => page.getByTestId('full-player').getByRole('button', { name, exact: true });

test('portrait record spins only during playback and resumes at the paused angle', async ({ page }) => {
  await openPlayer(page);
  const disc = page.getByTestId('record-cover');
  const { width, height, radius } = await disc.evaluate(el => ({
    width: el.clientWidth, height: el.clientHeight, radius: parseFloat(getComputedStyle(el).borderRadius),
  }));
  expect(width).toEqual(height);
  expect(Math.abs(width - 2 * radius)).toBeLessThan(1);
  expect(await angle(page)).toBeCloseTo(0);
  await controls(page, '开始播放').click();
  await expect.poll(() => angle(page)).toBeGreaterThan(12);
  await controls(page, '暂停播放').click();
  await expect(controls(page, '开始播放')).toBeVisible();
  await page.waitForTimeout(200);
  const paused = await angle(page);
  await page.waitForTimeout(550);
  expect(await angle(page)).toBeCloseTo(paused, 1);
  expect(paused).toBeGreaterThan(12);
  await controls(page, '开始播放').click();
  await expect.poll(() => angle(page)).toBeGreaterThan(paused + 3);
  await controls(page, '下一首').click();
  await expect(page.getByTestId('swipe-artwork')).toHaveAccessibleName('日光落在窗边 封面');
  await expect.poll(() => angle(page)).toBeLessThan(paused);
  await expect.poll(() => angle(page)).toBeGreaterThan(2);
  await page.getByRole('tab', { name: '播放器歌词' }).click();
  await expect(disc).toHaveCount(0);
});

test('reduced motion keeps a still circle and landscape keeps both original layouts', async ({ page }) => {
  await openPlayer(page, true);
  await controls(page, '开始播放').click();
  await expect(controls(page, '暂停播放')).toBeVisible();
  await page.waitForTimeout(650);
  expect(await angle(page)).toBeCloseTo(0);
  for (const [width, height] of [[844, 390], [390, 844], [960, 640], [834, 1194], [640, 960]]) {
    await page.setViewportSize({ width, height });
    await expect(page.getByTestId('record-cover')).toHaveCount(height > width ? 1 : 0);
    await expect(page.getByTestId('player-masked-artwork')).toHaveCount(width === 960 ? 1 : 0);
    if (width === 844) await expect(page.getByTestId('swipe-artwork')).toBeVisible();
    await expect(controls(page, '暂停播放')).toBeInViewport();
  }
});
