import { expect, test } from '@playwright/test';

test('NetEase covers load for legacy saved songs and new search results by the original song ID', async ({ page }) => {
  const oldId = 'catalog:wy:22', newId = 'catalog:wy:101';
  const oldCover = 'https://p1.music.126.net/older==/22.jpg';
  const newCover = 'https://p1.music.126.net/newer==/101.jpg';
  const covers = { '22': oldCover, '101': newCover };
  await page.addInitScript(id => {
    if (localStorage.getItem('yinxinle.library.v1')) return;
    const track = { id, title: '同名歌曲', artist: '同一个歌手', album: '旧专辑', cover: 'mountain', duration: 48, source: 'custom', platform: 'wy', musicInfo: { songmid: 22, img: null } };
    localStorage.setItem('yinxinle.library.v1', JSON.stringify({ version: 2, history: [], records: [{ id: `track:${id}`, kind: 'track', data: track, updatedAt: 1, deleted: false }] }));
    localStorage.setItem('yinxinle.player.v1', JSON.stringify({ version: 1, currentId: id, queueIds: [id], position: 0, mode: 'order', volume: .5, historyIds: [], updatedAt: 1 }));
  }, oldId);
  await page.route('https://p1.music.126.net/**', route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="#7c5842"/></svg>',
  }));
  const detailRequests: string[][] = [];
  await page.route('http://127.0.0.1:8788/request', route => {
    const url = new URL(route.request().postDataJSON().url);
    let body: unknown = { code: 200 };
    if (url.hostname === 'music.163.com' && url.pathname === '/api/song/detail') {
      const ids: string[] = JSON.parse(url.searchParams.get('ids')!);
      detailRequests.push(ids);
      body = { code: 200, songs: Object.entries(covers).map(([id, picUrl]) => ({ id: Number(id), al: { picUrl } })) };
    } else if (url.hostname === 'music.163.com' && url.pathname === '/api/search/get/web') {
      body = { code: 200, result: { songCount: 1, songs: [{ id: 101, name: '同名歌曲', artists: [{ name: '同一个歌手' }], album: { id: 12, name: '新专辑', picId: 101 }, duration: 48_000 }] } };
    }
    return route.fulfill({ json: { statusCode: 200, headers: {}, body: JSON.stringify(body) } });
  });

  await page.goto('/library?filter=tracks');
  await expect(page.getByTestId(`track-row-${oldId}`).locator(`img[src="${oldCover}?param=400y400"]`)).toBeVisible();
  await page.getByRole('button', { name: '打开播放器，同名歌曲', exact: true }).click();
  const artwork = page.getByTestId('player-masked-artwork').locator('image');
  await expect.poll(async () => await artwork.getAttribute('href') || await artwork.getAttribute('xlink:href')).toBe(oldCover + '?param=1000y1000');
  await page.getByRole('button', { name: '收起播放器', exact: true }).click();

  await page.getByRole('tab', { name: '设置', exact: true }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '导入 .js 音源', exact: true }).click();
  await (await chooser).setFiles({ name: 'netease-covers.js', mimeType: 'application/javascript', buffer: Buffer.from(`/** @name 封面验证 */
lx.on('request', async () => { throw new Error('加载封面不应解析音频'); });
lx.send('inited',{sources:{wy:{type:'music',actions:['musicUrl'],qualitys:['128k']}}});`) });
  await expect(page.getByText('初始化成功', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '去搜索音乐', exact: true }).click();
  await page.getByRole('textbox', { name: '搜索音乐', exact: true }).fill('同名歌曲');
  const found = page.getByTestId(`search-result-${newId}`);
  await expect(found.locator(`img[src="${newCover}?param=400y400"]`)).toBeVisible();
  await found.getByRole('button', { name: '喜欢 同名歌曲', exact: true }).click();
  await expect.poll(() => page.evaluate(id => {
    const records = JSON.parse(localStorage.getItem('yinxinle.library.v1')!).records;
    return records.find((record: { id: string }) => record.id === `track:${id}`)?.data.cover;
  }, newId)).toBe(newCover + '?param=400y400');
  expect(detailRequests).toEqual([['22'], ['101']]);
});
