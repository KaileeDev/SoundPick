import { expect, Page, test } from '@playwright/test';

const small = 'https://img4.kuwo.cn/star/albumcover/120/s4s74/39/372390067.jpg';
const large = small.replace('/120/', '/1000/');
const image = (size: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="100%" height="100%" fill="#91b0b5"/><path d="M0 0L${size} ${size}M0 ${size}L${size} 0" stroke="#123456" stroke-width="2"/></svg>`;
async function prepare(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(cover => {
    const track = { id: 'cover-proof', title: '高清封面验证', artist: '测试', album: '分辨率验证', cover, duration: 274, source: 'custom', platform: 'kw', musicInfo: { songmid: '6521981' } };
    localStorage.setItem('yinxinle.library.v1', JSON.stringify({ version: 2, history: [], records: [{ id: 'track:cover-proof', kind: 'track', data: track, updatedAt: 1, deleted: false }] }));
    localStorage.setItem('yinxinle.player.v1', JSON.stringify({ version: 1, currentId: track.id, queueIds: [track.id], position: 0, mode: 'order', volume: .5, historyIds: [], lastPlayedId: null, updatedAt: 1 }));
  }, small);
  await page.route(small, route => route.fulfill({ contentType: 'image/svg+xml', body: image(120) }));
  await page.goto('/settings');
}
const href = async (page: Page) => {
  const node = page.getByTestId('player-masked-artwork').locator('image');
  return await node.getAttribute('href') || await node.getAttribute('xlink:href');
};

test('large player and song-cover views decode 1000px art without changing layout; thumbnails stay small', async ({ page }) => {
  let requested = 0, release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route(large, async route => { requested++; await held; await route.fulfill({ contentType: 'image/svg+xml', body: image(1000) }); });
  await prepare(page);
  expect(requested).toBe(0);
  await page.getByRole('button', { name: '打开播放器，高清封面验证', exact: true }).click();
  await expect.poll(() => href(page)).toBe(large);
  const before = await page.getByTestId('player-masked-artwork').boundingBox();
  await expect.poll(() => requested).toBeGreaterThan(0); release();
  await expect.poll(() => href(page)).toBe(large);
  expect(await page.getByTestId('player-masked-artwork').boundingBox()).toEqual(before);
  expect(await page.evaluate(async url => { const picture = new Image(); picture.src = url; await picture.decode(); return picture.naturalWidth; }, large)).toBe(1000);
  await page.getByRole('button', { name: '歌曲封面浏览', exact: true }).click();
  await expect(page.getByTestId('song-coverflow').locator(`img[src="${large}"]`)).toBeVisible();
  await page.getByRole('button', { name: '返回播放器', exact: true }).click();
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.getByTestId('full-player').locator(`img[src="${large}"]`)).toBeVisible();
});

test('a failed high-resolution image retains the same song thumbnail in tablet and phone players', async ({ page }) => {
  let requested = 0;
  await page.route(large, route => { requested++; return route.fulfill({ status: 404 }); });
  await prepare(page);
  await page.getByRole('button', { name: '打开播放器，高清封面验证', exact: true }).click();
  await expect.poll(() => requested).toBeGreaterThan(0);
  await expect.poll(() => href(page)).toBe(small);
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.getByTestId('full-player').locator(`img[src="${small}"]`)).toBeVisible();
  await expect(page.getByTestId('full-player').locator(`img[src="${large}"]`)).toHaveCount(0);
});

test('Retina large artwork tries 1500px and uses 1000px when the provider has no larger image', async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 1120, height: 720 }, deviceScaleFactor: 2 });
  const retina = small.replace('/120/', '/1500/');
  const requests: string[] = [];
  try {
    await page.route(retina, route => { requests.push(retina); return route.fulfill({ status: 404 }); });
    await page.route(large, route => { requests.push(large); return route.fulfill({ contentType: 'image/svg+xml', body: image(1000) }); });
    await prepare(page);
    await page.getByRole('button', { name: '打开播放器，高清封面验证', exact: true }).click();
    await expect.poll(() => href(page)).toBe(large);
    expect([...new Set(requests)]).toEqual([retina, large]);
  } finally { await page.close(); }
});

async function openQueuePlayer(page: Page, width = 390) {
  await page.setViewportSize({ width, height: 844 });
  await page.addInitScript(cover => {
    const tracks = [
      { id: 'demo-coast', title: '海风来信', cover: 'coast' },
      { id: 'demo-forest', title: '走进一片绿', cover },
      { id: 'demo-morning', title: '日光落在窗边', cover: 'morning' },
    ].map(t => ({ ...t, artist: '拾音', album: '试听', source: 'demo', duration: 48 }));
    const records = tracks.map(data => ({ kind: 'track', id: 'track:' + data.id, updatedAt: 1, deleted: false, data }));
    localStorage.setItem('yinxinle.library.v1', JSON.stringify({ version: 2, history: [], records }));
    localStorage.setItem('yinxinle.player.v1', JSON.stringify({ version: 1, currentId: tracks[0].id, queueIds: tracks.map(t => t.id), position: 0, mode: 'order', volume: .5, historyIds: [], updatedAt: 1 }));
  }, small);
  await page.route(small, route => route.fulfill({ contentType: 'image/svg+xml', body: image(120) }));
  await page.goto('/settings');
  await page.getByRole('button', { name: '打开播放器，海风来信', exact: true }).click();
}

test('phone reveals the decoded next image in place, without mounting a thumbnail or fading', async ({ page }) => {
  await page.route(large, route => route.fulfill({ contentType: 'image/svg+xml', body: image(1000) }));
  await openQueuePlayer(page);
  const art = page.getByTestId('swipe-artwork');
  const next = art.locator(`img[src="${large}"]`);
  await expect(next.locator('..')).toHaveCSS('opacity', '0');
  await expect.poll(() => next.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBe(1000);
  const prepared = await next.elementHandle();
  await page.getByRole('button', { name: '下一首', exact: true }).click();
  await expect(art).toHaveAccessibleName('走进一片绿 封面');
  expect(await next.evaluate((node, original) => node === original, prepared)).toBe(true);
  await expect(next.locator('..')).toHaveCSS('opacity', '1');
  await expect(art.locator(`img[src="${small}"]`)).toHaveCount(0);
});

test('late cover never blocks audio or replaces the current song after a second skip', async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route(large, async route => {
    await held;
    await route.fulfill({ contentType: 'image/svg+xml', body: image(1000) });
  });
  await openQueuePlayer(page);
  const art = page.getByTestId('swipe-artwork');
  const skip = page.getByRole('button', { name: '下一首', exact: true });
  try {
    await skip.click();
    await expect(art).toHaveAccessibleName('走进一片绿 封面');
    await expect(page.getByRole('button', { name: '暂停播放', exact: true })).toBeVisible();
    await expect(art.locator(`img[src="${large}"]`)).toHaveCount(1);
    await expect(art.locator(`img[src="${small}"]`)).toHaveCount(0);
    await skip.click();
    await expect(art).toHaveAccessibleName('日光落在窗边 封面');
  } finally { release(); }
  await expect(art.locator('img[src*="morning.jpg"]').locator('..')).toHaveCSS('opacity', '1');
  await expect(art.locator(`img[src="${large}"], img[src="${small}"]`)).toHaveCount(0);
});

test('wide mask reveals one prepared cover on track change', async ({ page }) => {
  await page.route(large, route => route.fulfill({ contentType: 'image/svg+xml', body: image(1000) }));
  await openQueuePlayer(page, 1200);
  const art = page.getByTestId('player-masked-artwork');
  const layers = art.locator('image');
  await expect(layers).toHaveCount(2);
  const next = layers.nth(1);
  await expect(next).toHaveAttribute('opacity', '0');
  const prepared = await next.elementHandle();
  await page.getByRole('button', { name: '下一首', exact: true }).click();
  await expect(art).toHaveAccessibleName('走进一片绿 封面');
  await expect(layers.first()).toHaveAttribute('opacity', '1');
  expect(await layers.first().evaluate((node, original) => node === original, prepared)).toBe(true);
  await expect(art.locator('image[opacity="1"]')).toHaveCount(1);
});
