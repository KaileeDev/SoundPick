import { expect, Page, test } from '@playwright/test';
import { openCurrentPlayer } from './navigation';

async function openLyrics(page: Page, title = '海风来信') {
  await openCurrentPlayer(page);
  await expect(page.getByTestId('full-player').getByRole('heading', { name: title, exact: true })).toBeVisible();
  const tab = page.getByRole('tab', { name: '播放器歌词', exact: true });
  const viewport = page.viewportSize();
  if (viewport && (viewport.width < 820 || viewport.height < 600)) await tab.click();
  await expect(page.getByTestId('lyrics-panel')).toBeVisible();
}
async function importLrc(page: Page, text: string, name = 'mine.lrc') {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '导入 LRC', exact: true }).click();
  await (await chooser).setFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
}

test('local LRC seeks, follows, persists per-song offsets and clears back to labelled instrumental captions', async ({ page }) => {
  await page.goto('/'); await openLyrics(page);
  await expect(page.getByText('原创试听字幕 · 器乐提示，非演唱歌词', { exact: true })).toBeVisible();
  await importLrc(page, '[ti:本地歌词]\n[00:00]导入的第一行\n[00:12.00]导入的第二行\n[00:12.00]同一时间的字幕\n[00:30]导入的最后一行');
  const second = page.getByTestId('lyric-line-1');
  await expect(second).toContainText('同一时间的字幕');
  await second.click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('yinxinle.player.v1') || '{}').position)).toBe(12);
  await expect(second).toHaveAttribute('aria-label', /^当前歌词/);
  await page.getByRole('button', { name: '歌词设置', exact: true }).click();
  await page.getByRole('button', { name: '延后 0.5 秒', exact: true }).click();
  await expect(page.getByText('同步偏移：+0.5 秒', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '关闭', exact: true }).click();
  await page.reload(); await openLyrics(page);
  await expect(page.getByText('延后 0.5 秒', { exact: true })).toBeVisible();
  await expect(page.getByTestId('lyric-line-1')).toContainText('导入的第二行');
  await page.getByRole('button', { name: '歌词设置', exact: true }).click();
  await page.getByRole('button', { name: '重置偏移', exact: true }).click();
  await expect(page.getByText('同步偏移：0.0 秒', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '移除本地歌词，恢复自动获取', exact: true }).click();
  await expect(page.getByText('原创试听字幕 · 器乐提示，非演唱歌词', { exact: true })).toBeVisible();
  await expect(page.getByText('导入的第二行', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '关闭播放器', exact: true }).click();
});

test('plain lyrics and invalid imports retain readable content in dark mode and narrow layouts', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.goto('/'); await openLyrics(page);
  await importLrc(page, '无时间轴的第一行\n无时间轴的第二行', 'plain.txt');
  await expect(page.getByText('纯文本歌词，没有时间轴；可阅读，无法跟随或点击跳转。', { exact: true })).toBeVisible();
  await expect(page.getByText('无时间轴的第一行\n无时间轴的第二行', { exact: true })).toBeVisible();
  await importLrc(page, '', 'empty.lrc');
  await expect(page.getByRole('alert')).toContainText('为空');
  await expect(page.getByText('无时间轴的第一行\n无时间轴的第二行', { exact: true })).toBeVisible();
  for (const viewport of [{ width: 375, height: 667 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(viewport);
    await page.getByRole('tab', { name: '播放器歌词', exact: true }).click();
    await expect(page.getByRole('button', { name: '导入 LRC', exact: true })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await page.getByRole('button', { name: '关闭播放器', exact: true }).click();
});

test('a lyrics HTTP failure offers retry and a successful response is cached without starting audio', async ({ page }) => {
  await page.addInitScript(() => {
    const track = { id: 'catalog:kw:123', title: '歌词网络测试', artist: '测试', album: '', cover: 'coast', source: 'custom', platform: 'kw', duration: 48, musicInfo: { songmid: '123' } };
    localStorage.setItem('yinxinle.library.v1', JSON.stringify({ version: 2, history: [], records: [{ id: `track:${track.id}`, kind: 'track', data: track, updatedAt: 1, deleted: false }] }));
    localStorage.setItem('yinxinle.player.v1', JSON.stringify({ version: 1, currentId: track.id, queueIds: [track.id], position: 0, mode: 'order', volume: .5, historyIds: [], updatedAt: 1 }));
  });
  let requests = 0;
  await page.route('http://127.0.0.1:8788/request', async route => {
    if (new URL(route.request().postDataJSON().url).hostname !== 'www.kuwo.cn') {
      await route.fulfill({ json: { statusCode: 200, headers: {}, body: JSON.stringify({ code: 0, data: { song: { list: [] } } }) } });
      return;
    }
    requests++;
    await route.fulfill({ json: { statusCode: requests === 1 ? 503 : 200, headers: {}, body: requests === 1 ? 'unavailable' : JSON.stringify({ code: 200, data: { lrclist: [{ time: 0, lineLyric: '获取成功的第一行' }, { time: 12, lineLyric: '获取成功的第二行' }] } }) } });
  });
  await page.goto('/'); await openLyrics(page, '歌词网络测试');
  await expect(page.getByRole('alert')).toContainText('HTTP 503');
  await page.getByRole('button', { name: '重试歌词', exact: true }).click();
  await expect(page.getByTestId('lyric-line-0')).toContainText('获取成功的第一行');
  expect(requests).toBe(2);
  await page.getByRole('button', { name: '关闭播放器', exact: true }).click();
  await page.reload(); await openLyrics(page, '歌词网络测试');
  await expect(page.getByText('酷我歌词 · 本机缓存', { exact: true })).toBeVisible();
  expect(requests).toBe(2);
  await page.getByRole('button', { name: '关闭播放器', exact: true }).click();
});

test('restored playback centers the active line deep inside long lyrics before audio starts', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    const text = Array.from({ length: 120 }, (_, i) => `[00:${(i * .4).toFixed(2).padStart(5, '0')}]第 ${i} 行${i % 9 === 0 ? '，这是一段较长的歌词，用于检查多行换行后的跟随位置。' : '，听见此刻的声音。'}`).join('\n');
    localStorage.setItem('yinxinle.lyrics.v1', JSON.stringify({ version: 1, entries: { 'demo-coast': { offset: 0, local: { text, name: 'long.lrc' } } } }));
    localStorage.setItem('yinxinle.player.v1', JSON.stringify({ version: 1, currentId: 'demo-coast', queueIds: ['demo-coast'], position: 36, mode: 'order', volume: .5, historyIds: [], updatedAt: 1 }));
  });
  await page.goto('/'); await openLyrics(page);
  await expect(page.getByTestId('lyric-line-90')).toHaveAttribute('aria-label', /^当前歌词/);
  await expect(page.getByTestId('lyric-line-90')).toBeInViewport({ ratio: .95, timeout: 10000 });
  await expect(page.getByRole('button', { name: '开始播放', exact: true })).toBeVisible();
});
