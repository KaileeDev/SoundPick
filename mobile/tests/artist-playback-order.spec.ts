import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';

const queueIds = [11, 12, 13, 14, 16].map(id => `catalog:kg:${id}`);
const snapshot = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('yinxinle.player.v1') || '{}'));
const rowIds = (page: Page) => page.getByTestId('artist-tracks').locator('[data-testid^="track-row-"]').evaluateAll(rows => rows.map(row => row.getAttribute('data-testid')!.replace('track-row-', '')));

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (localStorage.getItem('order-test-seeded')) return;
    localStorage.setItem('order-test-seeded', '1');
    const tracks = [{ id: 'catalog:kw:old', title: '素颜', artist: '许嵩&何曼婷', platform: 'kw', musicInfo: { songmid: 'old' } }, { id: 'catalog:kg:999', title: '其他页面的歌', artist: '其他歌手', platform: 'kg', musicInfo: { songmid: 999 } }].map(track => ({ ...track, album: '', cover: 'coast', duration: 48, source: 'custom' }));
    localStorage.setItem('yinxinle.library.v1', JSON.stringify({ version: 2, history: ['catalog:kg:999'], records: tracks.map(data => ({ id: `track:${data.id}`, kind: 'track', data, updatedAt: 1, deleted: false })) }));
    localStorage.setItem('yinxinle.player.v1', JSON.stringify({ version: 1, currentId: 'catalog:kg:999', queueIds: ['catalog:kg:999'], position: 0, mode: 'shuffle', volume: .5, historyIds: ['catalog:kg:999'], lastPlayedId: 'catalog:kg:999', updatedAt: 1 }));
    localStorage.setItem('soundpick.music-profile.v1', JSON.stringify({ name: '听众', avatar: '', artists: [{ id: 'artist-order', name: '许嵩', image: 'https://covers.example.test/artist.jpg', addedAt: 1 }], mix: [], generatedAt: 0 }));
    localStorage.setItem('yinxinle.search.v1', JSON.stringify({ platform: 'kw' }));
  });
  await page.route('https://covers.example.test/**', route => route.fulfill({ path: path.resolve('assets/covers/coast.jpg'), contentType: 'image/jpeg' }));
  await page.route('https://audio.example.test/**', route => route.fulfill({ path: path.resolve('assets/audio/coast.wav'), contentType: 'audio/wav' }));
  await page.route('http://127.0.0.1:8788/request', route => {
    const url = new URL(route.request().postDataJSON().url);
    if (url.hostname === 'source.example.test') return route.fulfill({ json: { statusCode: 200, headers: {}, body: JSON.stringify({ url: `https://audio.example.test/order-${url.searchParams.get('id')}.wav` }) } });
    if (url.hostname !== 'songsearch.kugou.com') return route.fulfill({ json: { statusCode: 200, headers: {}, body: '{}' } });
    const song = (id: number, title: string, artist = '许嵩', hash = id) => ({ Audioid: id, FileHash: String(hash).padStart(32, '0'), SongName: title, SingerName: artist, AlbumName: '相同专辑', AlbumImage: `https://covers.example.test/${id}.jpg`, Duration: 48 });
    const lists = Number(url.searchParams.get('page')) > 1 ? [song(13, '庐州月'), song(15, '新追加歌曲')] : [song(11, '清明雨上'), song(12, '素颜', '许嵩、何曼婷'), song(120, '素颜', '何曼婷&许嵩'), song(121, '素颜', '许嵩', 12), song(13, '庐州月'), song(14, '同专辑另一首'), song(16, '队列最后一首')];
    return route.fulfill({ json: { statusCode: 200, headers: {}, body: JSON.stringify({ status: 1, data: { total: 21, lists } }) } });
  });
  await page.goto('/settings');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '导入 .js 音源', exact: true }).click();
  await (await chooser).setFiles({ name: 'artist-order.js', mimeType: 'application/javascript', buffer: Buffer.from(`/** @name 歌手顺序回归 */
lx.on('request', ({info}) => new Promise((resolve,reject) => lx.request('https://source.example.test/resolve?id='+info.musicInfo.songmid, {}, (error,response)=>error?reject(error):resolve(response.body.url))));
lx.send('inited',{sources:Object.fromEntries(['kg','kw'].map(platform=>[platform,{type:'music',actions:['musicUrl'],qualitys:['128k']}]))});`) });
  await expect(page.getByText('初始化成功', { exact: true })).toBeVisible();
  await page.goto('/artist?id=artist-order');
  await expect.poll(() => rowIds(page)).toEqual(queueIds);
});

test('playing, liking, next, previous, pagination and reload preserve the displayed singer order and queue', async ({ page }) => {
  await expect(page.getByTestId('artist-ordering')).toHaveText('酷狗搜索顺序');
  await expect(page.getByRole('button', { name: '播放 素颜', exact: true })).toHaveCount(1);
  await page.getByRole('button', { name: '播放 素颜', exact: true }).click();
  const bar = page.getByTestId('player-bar');
  await expect(bar.getByRole('button', { name: '暂停播放', exact: true })).toBeVisible();
  await expect.poll(() => rowIds(page)).toEqual(queueIds);
  expect((await snapshot(page)).mode).toBe('order');
  expect((await snapshot(page)).queueIds).toEqual(queueIds);
  await page.getByTestId('track-row-catalog:kg:12').getByRole('button', { name: '喜欢 素颜', exact: true }).click();
  expect(await rowIds(page)).toEqual(queueIds);
  await bar.getByRole('button', { name: '打开播放器，素颜', exact: true }).click();
  await page.getByRole('button', { name: '下一首', exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).currentId).toBe('catalog:kg:13');
  await page.getByRole('button', { name: '上一首', exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).currentId).toBe('catalog:kg:12');
  await page.getByRole('button', { name: '收起播放器', exact: true }).click();
  await page.getByRole('button', { name: '播放 清明雨上', exact: true }).click();
  await bar.getByRole('button', { name: '打开播放器，清明雨上', exact: true }).click();
  await page.getByRole('button', { name: '上一首', exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).currentId).toBe('catalog:kg:16');
  await page.getByRole('button', { name: '收起播放器', exact: true }).click();
  await page.getByRole('button', { name: '加载更多歌曲', exact: true }).click();
  await expect.poll(() => rowIds(page)).toEqual([...queueIds, 'catalog:kg:15']);
  expect((await snapshot(page)).queueIds).toEqual(queueIds);
  await bar.getByRole('button', { name: '暂停播放', exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).queueTracks?.some((track: {id: string}) => track.id === 'catalog:kg:14')).toBe(true);
  await page.reload();
  await expect.poll(() => rowIds(page)).toEqual(queueIds);
  await expect.poll(async () => (await snapshot(page)).queueIds).toEqual(queueIds);
  const library = await page.evaluate(() => JSON.parse(localStorage.getItem('yinxinle.library.v1') || '{}'));
  expect(library.records.some((record: {id: string}) => record.id === 'track:catalog:kg:14')).toBe(false); // unplayed songs stay private to the queue
});

test('old duplicate queues normalize on restore and shuffle previous cannot pull in an outside song', async ({ page }) => {
  // Seed on the next document: the current page correctly saves on pagehide.
  await page.addInitScript(() => {
    const queueTracks = [{ id: 11, title: '清明雨上', artist: '许嵩' }, { id: 12, title: '素颜', artist: '许嵩、何曼婷' }, { id: 120, title: '素颜', artist: '何曼婷&许嵩' }, { id: 13, title: '庐州月', artist: '许嵩' }].map(track => ({ ...track, id: `catalog:kg:${track.id}`, album: '', cover: 'coast', duration: 48, source: 'custom', platform: 'kg', musicInfo: { songmid: track.id } }));
    localStorage.setItem('yinxinle.player.v1', JSON.stringify({ version: 1, currentId: 'catalog:kg:120', queueIds: queueTracks.map(track => track.id), queueTracks, position: 0, mode: 'shuffle', volume: .5, historyIds: ['catalog:kg:999', 'catalog:kg:11'], lastPlayedId: 'catalog:kg:120', updatedAt: 1 }));
  });
  await page.reload();
  await expect.poll(async () => (await snapshot(page)).queueIds).toEqual(['catalog:kg:11', 'catalog:kg:120', 'catalog:kg:13']);
  await page.getByRole('button', { name: '打开播放器，素颜', exact: true }).click();
  await page.getByRole('button', { name: '上一首', exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).currentId).toBe('catalog:kg:11');
  await page.getByRole('button', { name: '上一首', exact: true }).click();
  expect((await snapshot(page)).currentId).toBe('catalog:kg:11');
  expect((await snapshot(page)).queueIds).toEqual(['catalog:kg:11', 'catalog:kg:120', 'catalog:kg:13']);
});
