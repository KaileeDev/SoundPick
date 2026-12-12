import { RECOMMENDATION_VERSION } from '../src/lib/recommendation-state';
import { expect, Page, test } from '@playwright/test';
import path from 'node:path';

const cover = 'https://imge.kugou.com/stdmusic/400/recommendations.jpg';
const storedProfile = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('soundpick.music-profile.v1')!));
async function prepare(page: Page, options: { held?: Promise<void>; unavailable?: () => boolean } = {}) {
  const queries: string[] = [];
  await page.setViewportSize({ width: 430, height: 932 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(image => {
    if (!localStorage.getItem('soundpick.music-profile.v1')) {
      const old = Array.from({ length: 9 }, (_, i) => ({ id: `old-${i}`, title: `旧推荐${i + 1}`, artist: '甲', album: '', cover: image, duration: 240, source: 'url', url: 'https://audio.example.test/old.wav' }));
      const tracks = [{ ...old[0], id: 'recent', title: '刚听过的歌', artist: '新收听' }, { ...old[0], id: 'like', title: '新喜欢的歌', artist: '新点赞' }];
      localStorage.setItem('soundpick.music-profile.v1', JSON.stringify({ name: '听众', avatar: '', artists: ['甲','乙','丙','丁'].map(name => ({ id: name, name, image, addedAt: 1 })), mix: old, generatedAt: 1 }));
      localStorage.setItem('yinxinle.library.v1', JSON.stringify({ version: 2, history: ['recent'], records: tracks.map(data => ({ id: `track:${data.id}`, kind: 'track', data, updatedAt: 1, deleted: false })) }));
    }
    const Original = window.Audio; (window as any).__recommendAudios = [];
    window.Audio = class extends Original { constructor(src?: string) { super(src); (window as any).__recommendAudios.push(this); } };
  }, cover);
  await page.route('https://imge.kugou.com/**', route => route.fulfill({ path: path.resolve('assets/covers/coast.jpg'), contentType: 'image/jpeg' }));
  await page.route('http://127.0.0.1:8788/request', async route => {
    const url = new URL(route.request().postDataJSON().url);
    if (url.hostname !== 'songsearch.kugou.com') return route.fulfill({ json: { statusCode: 200, headers: {}, body: '{"code":0,"data":{"song":{"list":[]}}}' } });
    const query = url.searchParams.get('keyword') || ''; queries.push(query);
    if (options.held) await options.held;
    if (options.unavailable?.()) return route.fulfill({ json: { statusCode: 503, headers: {}, body: '{}' } }).catch(() => {});
    const index = ['甲','乙','丙','丁','新收听','新点赞'].indexOf(query);
    const lists = index < 0 ? [] : Array.from({ length: 6 }, (_, i) => ({ Audioid: index * 100 + i + 1, OriSongName: `${query}推荐${i + 1}`, SingerName: query, Duration: 240, AlbumName: `${query}的专辑`, AlbumImage: cover, FileHash: String(index * 100 + i + 1).padStart(32, '0') }));
    return route.fulfill({ json: { statusCode: 200, headers: {}, body: JSON.stringify({ status: 1, data: { total: lists.length, lists } }) } }).catch(() => {});
  });
  await page.goto('/settings');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '导入 .js 音源', exact: true }).click();
  await (await chooser).setFiles({ name: 'recommendation-proof.js', mimeType: 'application/javascript', buffer: Buffer.from(`/** @name 自动推荐验证 */
lx.on('request',async()=>{throw new Error('生成推荐不应解析音频')});lx.send('inited',{sources:{kg:{type:'music',actions:['musicUrl'],qualitys:['128k']}}});`) });
  await expect(page.getByText('初始化成功', { exact: true })).toBeVisible();
  return queries;
}

test('home automatically ranks listening taste, keeps old rows while loading, resets shelf on success and persists its refresh stamp', async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const queries = await prepare(page, { held });
  await page.getByRole('tab', { name: '主页', exact: true }).click();
  const shelf = page.getByTestId('listening-shelf');
  await shelf.focus(); await shelf.press('ArrowRight');
  await expect.poll(() => shelf.evaluate(el => el.scrollLeft)).toBe(398);
  await expect.poll(() => queries.length).toBe(2);
  await expect(page.getByRole('button', { name: '开始收听 旧推荐4', exact: true })).toBeInViewport();
  release();
  await expect.poll(async () => (await storedProfile(page)).recommendationStamp?.version).toBe(RECOMMENDATION_VERSION);
  await expect.poll(() => shelf.evaluate(el => el.scrollLeft)).toBe(0);
  expect(queries).toHaveLength(4); expect(queries).toContain('新收听');
  const profile = await storedProfile(page);
  expect(profile.mix.some((track: any) => track.artist === '新收听')).toBe(true);
  expect(profile.mix.every((track: any) => track.platform === 'kg' || track.source === 'url')).toBe(true);
  expect(profile.mix.some((track: any) => track.id.startsWith('old-'))).toBe(false);
  expect(await page.evaluate(() => (window as any).__recommendAudios.every((audio: HTMLAudioElement) => audio.paused))).toBe(true);
  await page.getByRole('tab', { name: '搜索', exact: true }).click();
  await page.getByRole('tab', { name: '主页', exact: true }).click();
  await page.waitForTimeout(600); // Assert no debounced repeat fetch after returning to the same taste.
  expect(queries).toHaveLength(4);
  await page.reload(); await expect(page.getByTestId('music-home')).toBeVisible();
  await page.waitForTimeout(600);
  expect(queries).toHaveLength(4); expect((await storedProfile(page)).generatedAt).toBe(profile.generatedAt);
  await page.goto('/library?filter=tracks');
  await page.getByRole('button', { name: '喜欢 新喜欢的歌', exact: true }).click();
  await page.getByRole('tab', { name: '主页', exact: true }).click();
  await expect.poll(async () => (await storedProfile(page)).mix.some((track: any) => track.artist === '新点赞')).toBe(true);
  expect(queries.slice(4)).toContain('新点赞');
});

test('unavailable online recommendations retain the previous mix and can be manually retried after recovery', async ({ page }) => {
  let unavailable = true;
  const queries = await prepare(page, { unavailable: () => unavailable });
  await page.getByRole('tab', { name: '主页', exact: true }).click();
  await expect(page.getByTestId('music-home')).toContainText('在线推荐暂时未更新，已保留原来的歌曲');
  expect((await storedProfile(page)).generatedAt).toBe(1);
  expect((await storedProfile(page)).recommendationStamp).toBeUndefined();
  await expect(page.getByRole('button', { name: '开始收听 旧推荐1', exact: true })).toBeVisible();
  const failedCalls = queries.length;
  await page.waitForTimeout(600); expect(queries).toHaveLength(failedCalls);
  unavailable = false;
  await page.getByRole('button', { name: '专属推荐歌单选项', exact: true }).click();
  await page.getByRole('button', { name: '更新推荐', exact: true }).click();
  await expect.poll(async () => (await storedProfile(page)).recommendationStamp?.version).toBe(RECOMMENDATION_VERSION);
  expect((await storedProfile(page)).mix.some((track: any) => track.artist === '新收听')).toBe(true);
  expect(await page.evaluate(() => (window as any).__recommendAudios.every((audio: HTMLAudioElement) => audio.paused))).toBe(true);
});

test('an empty library shows a recommendation action instead of an empty black carousel', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('yinxinle.library.v1', JSON.stringify({ version: 2, history: [], records: [] }));
    localStorage.setItem('soundpick.music-profile.v1', JSON.stringify({ name: '听众', avatar: '', artists: [], mix: [], generatedAt: 0 }));
  });
  await page.goto('/');
  await expect(page.getByTestId('listening-shelf')).toHaveCount(0);
  await expect(page.getByTestId('recommendations-empty')).toContainText('添加喜欢的歌手');
  await page.getByRole('button', { name: '添加歌手以生成推荐', exact: true }).click();
  await expect(page.getByRole('textbox', { name: '歌手名字', exact: true })).toBeVisible();
});
