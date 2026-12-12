import { expect, test } from '@playwright/test';
import path from 'node:path';

for (const kuWoAvailable of [true, false]) {
  test(`artist catalogue ${kuWoAvailable ? 'starts with Kuwo' : 'falls back to Kugou'} and keeps its provider for pagination`, async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('soundpick.music-profile.v1', JSON.stringify({ name: '听众', avatar: '', artists: [{ id: 'artist-proof', name: '许嵩', image: 'https://y.gtimg.cn/artist.jpg', addedAt: 1 }], mix: [], generatedAt: 0 }));
      localStorage.setItem('yinxinle.search.v1', JSON.stringify({ platform: 'kg', platformRevision: 3, manualPlatform: true }));
    });
    await page.route('https://y.gtimg.cn/**', route => route.fulfill({ path: path.resolve('assets/covers/coast.jpg'), contentType: 'image/jpeg' }));
    const requests: { platform: string; number: number }[] = [];
    let secondPageAttempts = 0;
    await page.route('http://127.0.0.1:8788/request', route => {
      const url = new URL(route.request().postDataJSON().url);
      const isKuwo = url.hostname === 'search.kuwo.cn';
      const platform = isKuwo ? 'kw' : url.hostname === 'songsearch.kugou.com' ? 'kg' : 'other';
      const number = isKuwo ? Number(url.searchParams.get('pn')) + 1 : Number(url.searchParams.get('page') || 1);
      const query = url.searchParams.get(isKuwo ? 'all' : platform === 'kg' ? 'keyword' : 's');
      if (query === '许嵩') requests.push({ platform, number });
      const reply = (body: unknown, statusCode = 200) => route.fulfill({ json: { statusCode, headers: {}, body: JSON.stringify(body) } });
      if (isKuwo && !kuWoAvailable) return reply({ TOTAL: 0, abslist: [] });
      if (platform === 'other') return reply({}, 503);
      if (number === 2 && ++secondPageAttempts === 1) return reply({}, 503);
      const first = number === 1 ? 1 : 21;
      const ids = Array.from({ length: number === 1 ? 20 : 1 }, (_, i) => first + i);
      return isKuwo
        ? reply({ TOTAL: 21, abslist: ids.map(id => ({ MUSICRID: `MUSIC_${id}`, SONGNAME: `酷我歌曲${id}`, ARTIST: '许嵩', ALBUM: '顺序验证' })) })
        : reply({ status: 1, data: { total: 21, lists: ids.map(id => ({ Audioid: id, FileHash: String(id).padStart(32, '0'), SongName: `酷狗歌曲${id}`, SingerName: '许嵩', AlbumName: '顺序验证' })) } });
    });
    await page.goto('/settings');
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: '导入 .js 音源', exact: true }).click();
    await (await chooser).setFiles({ name: 'artist-proof.js', mimeType: 'application/javascript', buffer: Buffer.from(`/** @name 艺人目录验证 */
lx.on('request', async () => {throw new Error('浏览不应解析音频')});
lx.send('inited',{sources:Object.fromEntries(['kw','kg','wy'].map(platform=>[platform,{type:'music',actions:['musicUrl'],qualitys:['128k']}]))});`) });
    await expect(page.getByText('初始化成功', { exact: true })).toBeVisible();
    await page.goto('/artist?id=artist-proof');
    const name = kuWoAvailable ? '酷我' : '酷狗', platform = kuWoAvailable ? 'kw' : 'kg';
    await expect(page.getByRole('button', { name: `播放 ${name}歌曲1`, exact: true })).toBeVisible();
    await expect(page.getByTestId('artist-ordering')).toHaveText(`${name}搜索顺序`);
    expect(requests).toEqual(kuWoAvailable ? [{ platform: 'kw', number: 1 }] : [{ platform: 'kw', number: 1 }, { platform: 'kg', number: 1 }]);
    await page.getByRole('button', { name: '加载更多歌曲', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('503');
    await expect(page.getByRole('button', { name: `播放 ${name}歌曲1`, exact: true })).toBeVisible();
    await page.getByRole('button', { name: '重试', exact: true }).click();
    await expect(page.getByRole('button', { name: `播放 ${name}歌曲21`, exact: true })).toBeVisible();
    expect(requests.filter(request => request.number === 2)).toEqual([{ platform, number: 2 }, { platform, number: 2 }]);
  });
}
