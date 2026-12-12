import { expect, Page, test } from '@playwright/test';

const fixture = `/** @name 搜索分页验证 */
lx.on('request', async () => 'https://example.test/audio.wav');
lx.send('inited', {sources:Object.fromEntries(['kw','kg','tx','wy','mg'].map(id=>[id,{type:'music',actions:['musicUrl'],qualitys:['128k']}]))});`;
async function prepare(page: Page, savedPlatform: 'kw' | null = 'kw') {
  // Existing pagination fixtures deliberately exercise a saved manual Kuwo choice.
  if (savedPlatform) await page.addInitScript(platform => { if (!localStorage.getItem('yinxinle.search.v1')) localStorage.setItem('yinxinle.search.v1', JSON.stringify({ platform, platformRevision: 2 })); }, savedPlatform);
  await page.goto('/settings');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '导入 .js 音源', exact: true }).click();
  await (await chooser).setFiles({ name: 'search.js', mimeType: 'application/javascript', buffer: Buffer.from(fixture) });
  await expect(page.getByText('初始化成功', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '去搜索音乐', exact: true }).click();
}
function kuwo(ids: number[], query: string, total = 25) {
  return { TOTAL: total, abslist: ids.map(id => ({ MUSICRID: `MUSIC_${id}`, SONGNAME: `${query}${String(id).padStart(2, '0')}${id === 1 ? ' (Live)' : id === 2 ? ' (cover)' : ''}`, ARTIST: id % 2 ? '乙歌手' : '甲歌手', ALBUM: '分页测试', DURATION: 100 + id })) };
}
const range = (start: number, count: number) => Array.from({ length: count }, (_, i) => start + i);

test('search pages preserve results on failure, deduplicate, retain route state and restore history after reload', async ({ page }) => {
  let pageTwoAttempts = 0, firstPageCalls = 0;
  await page.route('http://127.0.0.1:8788/request', async route => {
    const url = new URL(route.request().postDataJSON().url);
    const pn = Number(url.searchParams.get('pn') || 0), query = url.searchParams.get('all') || '';
    if (!pn && url.hostname === 'search.kuwo.cn') firstPageCalls++;
    if (pn === 1 && ++pageTwoAttempts === 1) { await route.fulfill({ json: { statusCode: 503, headers: {}, body: 'unavailable' } }); return; }
    await route.fulfill({ json: { statusCode: 200, headers: {}, body: JSON.stringify(kuwo(pn ? [20, ...range(21, 5)] : range(1, 20), query)) } });
  });
  await prepare(page);
  const input = page.getByRole('textbox', { name: '搜索音乐', exact: true });
  await input.pressSequentially('月亮', { delay: 40 });
  await expect(input).toBeFocused();
  await expect(page.getByText('已加载 20 首 · 平台报告 25 条 · 搜索分页验证', { exact: true })).toBeVisible();
  await expect(page.getByTestId('search-result-catalog:kw:1').getByText('现场', { exact: true })).toBeVisible();
  await expect(page.getByTestId('search-result-catalog:kw:2').getByText('翻唱', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '加载更多', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('HTTP 503');
  await expect(page.getByText(/已加载 20 首/)).toHaveCount(1);
  await page.getByRole('button', { name: '重试加载更多', exact: true }).click();
  await expect(page.getByText('已显示全部可读取的结果', { exact: true })).toBeVisible();
  await expect(page.getByText(/已加载 25 首/)).toHaveCount(1);
  expect(pageTwoAttempts).toBe(2);
  await page.getByRole('radio', { name: '搜索排序：歌名', exact: true }).click();
  await expect(page.getByRole('radio', { name: '搜索排序：歌名', exact: true })).toBeChecked();
  const results = page.getByTestId('online-search-results');
  await results.evaluate(element => { element.scrollTop = 640; });
  await expect.poll(() => results.evaluate(element => element.scrollTop)).toBeGreaterThan(500);
  await page.getByRole('tab', { name: '音乐库', exact: true }).click();
  await page.getByRole('tab', { name: '搜索', exact: true }).click();
  await expect(input).toHaveValue('月亮');
  await expect.poll(() => results.evaluate(element => element.scrollTop)).toBeGreaterThan(500);
  expect(firstPageCalls).toBe(1);
  await page.getByRole('button', { name: '清空搜索', exact: true }).click();
  await expect(page.getByRole('button', { name: '搜索历史 月亮 · 酷我', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: '搜索历史 月亮 · 酷我', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '搜索历史 月亮 · 酷我', exact: true }).click();
  await expect(input).toHaveValue('月亮');
  await page.getByRole('button', { name: '清空搜索', exact: true }).click();
  await page.getByRole('button', { name: '删除搜索历史 月亮 · kw', exact: true }).click();
  await expect(page.getByRole('button', { name: '搜索历史 月亮 · 酷我', exact: true })).toHaveCount(0);
});

test('fresh searches use Kuwo with full catalogue metadata, and a manual switch survives reload', async ({ page }) => {
  const requested: URL[] = [];
  const image = 'https://img4.kuwo.cn/star/albumcover/120/s4s74/39/372390067.jpg';
  await page.route(image, route => route.fulfill({ status: 404 }));
  await page.route('http://127.0.0.1:8788/request', async route => {
    const url = new URL(route.request().postDataJSON().url); requested.push(url);
    const complete = url.searchParams.get('show_copyright_off') === '1' && url.searchParams.get('vermerge') === '1';
    const body = url.hostname === 'songsearch.kugou.com'
      ? { status: 1, data: { total: 1, lists: [{ Audioid: 7, OriSongName: '年轮', SingerName: '张碧晨', AlbumName: '花千骨 电视剧原声带', Duration: 274, FileHash: '0123456789ABCDEF0123456789ABCDEF' }] } }
      : { TOTAL: '1', abslist: [complete ? { MUSICRID: 'MUSIC_6521981', SONGNAME: '年轮', ARTIST: '张碧晨', ALBUM: '花千骨 电视剧原声带', DURATION: 274, web_albumpic_short: '120/s4s74/39/372390067.jpg' } : { MUSICRID: 'MUSIC_52624636', SONGNAME: '凉凉 (DJ版)', ARTIST: '杨宗纬&张碧晨', DURATION: 315 }] };
    await route.fulfill({ json: { statusCode: 200, headers: {}, body: JSON.stringify(body) } });
  });
  await prepare(page, null);
  await page.getByRole('textbox', { name: '搜索音乐', exact: true }).fill('张碧晨');
  await expect(page.getByRole('radio', { name: '搜索平台：酷我', exact: true })).toBeChecked();
  expect(requested.some(url => url.hostname === 'songsearch.kugou.com')).toBe(false);
  await expect(page.getByTestId('search-result-catalog:kw:6521981')).toContainText('年轮');
  await expect(page.getByRole('button', { name: '播放 凉凉 (DJ版)', exact: true })).toHaveCount(0);
  await expect(page.getByTestId('search-result-catalog:kw:6521981').getByLabel('年轮，暂无封面', { exact: true })).toBeVisible();
  await page.getByRole('radio', { name: '搜索平台：酷狗', exact: true }).click();
  await page.reload();
  await expect(page.getByRole('radio', { name: '搜索平台：酷狗', exact: true })).toBeChecked();
  await expect(page.getByTestId('search-result-catalog:kg:7')).toBeVisible();
});

test('platform changes and cancelled searches keep their own caches and stop a repeated provider page', async ({ page }) => {
  const requested: string[] = [];
  await page.route('http://127.0.0.1:8788/request', async route => {
    const url = new URL(route.request().postDataJSON().url);
    const query = url.searchParams.get('all') || url.searchParams.get('s') || '';
    requested.push(url.href);
    if (query === '旧曲') await new Promise(resolve => setTimeout(resolve, 900));
    const body = url.hostname === 'music.163.com'
      ? { code: 200, result: { songCount: 20, songs: range(500, 20).map(id => ({ id, name: id === 500 ? '网易样本' : `网易样本${id}`, artists: [{ name: '歌手' }], album: { name: '专辑' }, duration: 100000 })) } }
      : kuwo(range(1, 20), query, 100);
    await route.fulfill({ json: { statusCode: 200, headers: {}, body: JSON.stringify(body) } }).catch(() => undefined);
  });
  await prepare(page);
  const input = page.getByRole('textbox', { name: '搜索音乐', exact: true });
  await input.fill('旧曲');
  await expect.poll(() => requested.some(url => url.includes(encodeURIComponent('旧曲')))).toBe(true);
  await input.fill('新曲');
  await expect(page.getByRole('button', { name: '播放 新曲01 (Live)', exact: true })).toBeVisible();
  await page.waitForTimeout(1000);
  await expect(page.getByRole('button', { name: '播放 旧曲01 (Live)', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '加载更多', exact: true }).click();
  await expect(page.getByText('平台返回了重复结果，已停止加载。可切换关键词或平台。', { exact: true })).toBeVisible();
  const results = page.getByTestId('online-search-results');
  await results.evaluate(element => { element.scrollTop = 640; });
  await expect.poll(() => results.evaluate(element => element.scrollTop)).toBeGreaterThan(500);
  await page.getByRole('radio', { name: '搜索平台：网易云音乐', exact: true }).click();
  await expect(page.getByRole('button', { name: '播放 网易样本', exact: true })).toBeVisible();
  await results.evaluate(element => { element.scrollTop = 820; });
  await expect.poll(() => results.evaluate(element => element.scrollTop)).toBeGreaterThan(700);
  await page.getByRole('radio', { name: '搜索平台：酷我', exact: true }).click();
  await expect(input).toHaveValue('新曲');
  await expect.poll(() => results.evaluate(element => element.scrollTop)).toBeGreaterThan(500);
  await expect(page.getByText(/已加载 20 首/)).toHaveCount(1);
  await page.getByRole('radio', { name: '搜索平台：网易云音乐', exact: true }).click();
  await expect.poll(() => results.evaluate(element => element.scrollTop)).toBeGreaterThan(700);
  await page.getByRole('button', { name: '音乐库', exact: true }).click();
  await page.getByRole('tab', { name: '设置', exact: true }).click();
  await page.getByRole('button', { name: '去搜索音乐', exact: true }).click();
  await expect(page.getByTestId('online-search-results')).toBeVisible();
  await expect(page.getByRole('radio', { name: '搜索平台：网易云音乐', exact: true })).toBeChecked();
  for (const size of [{ width: 375, height: 667 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(size);
    await expect(input).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect((await results.boundingBox())?.height).toBeGreaterThan(40);
  }
  expect(requested.filter(url => new URL(url).searchParams.get('all') === '新曲' && new URL(url).searchParams.get('pn') === '0')).toHaveLength(1);
  await page.getByRole('button', { name: '清空搜索', exact: true }).click();
  await expect(page.getByRole('button', { name: '搜索历史 新曲 · 网易云音乐', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '清空搜索历史', exact: true }).click();
  await expect(page.getByText('最近搜索', { exact: true })).toHaveCount(0);
});
