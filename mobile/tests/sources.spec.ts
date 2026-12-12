import { test, expect, Page } from '@playwright/test';
import path from 'node:path';
const title = '音源测试之歌';
const fixture = `/**
 * @name 播放验证音源
 * @description 仅供自动化验证，不提供商业音乐
 * @version 1.0.0
 * @author 音心乐
 */
const { EVENT_NAMES, on, send, request, utils } = globalThis.lx;
if (utils.crypto.md5('abc') !== '900150983cd24fb0d6963f7d28e17f72') throw new Error('MD5 failed');
if (utils.buffer.bufToString(utils.buffer.from('5rWL6K+V', 'base64')) !== '测试') throw new Error('UTF8 failed');
on(EVENT_NAMES.request, ({ source, action, info }) => new Promise((resolve, reject) => {
 if(source !== 'kw' || action !== 'musicUrl' || info.musicInfo.songmid !== '123') return reject(new Error('metadata mismatch'));
 request('https://source.example.test/resolve', {method:'POST',body:{id:info.musicInfo.songmid,quality:info.type}}, (err, response) => err ? reject(err) : resolve(response.body.url));
}));
send(EVENT_NAMES.inited, { sources: {kw: {name:'酷我',type:'music',actions:['musicUrl'],qualitys:['128k','320k']}} });`;
async function importScript(page: Page, script = fixture, name = 'test.js') {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '导入 .js 音源', exact: true }).click();
  await (await chooser).setFiles({ name, mimeType: 'application/javascript', buffer: Buffer.from(script) });
}
async function settings(page: Page) {
  await page.goto('/settings');
  await expect(page.getByRole('button', { name: '导入 .js 音源', exact: true })).toBeEnabled();
}
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const NativeAudio = window.Audio;
    (window as any).__audios = [];
    window.Audio = class extends NativeAudio { constructor(src?: string) { super(src); (window as any).__audios.push(this); } };
  });
});
test('LX file import, network bridge, search, real audio, favorites, reload and disabling work together', async ({ page }) => {
  let resolutions = 0, expectedQuality = '320k';
  await page.route('http://127.0.0.1:8788/request', async route => {
    const data = route.request().postDataJSON();
    const body = data.url.includes('search.kuwo.cn') ? { TOTAL: '1', abslist: [{ MUSICRID: 'MUSIC_123', SONGNAME: title, ARTIST: '测试歌手', ALBUM: '测试专辑', DURATION: '48' }] } : { url: 'https://audio.example.test/coast.wav' };
    if (data.url.includes('/resolve')) { resolutions++; expect(JSON.parse(data.body)).toEqual({ id: '123', quality: expectedQuality }); }
    await route.fulfill({ json: { statusCode: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } });
  });
  await page.route('https://audio.example.test/coast.wav', route => route.fulfill({ path: path.resolve('assets/audio/coast.wav'), contentType: 'audio/wav', headers: { 'Access-Control-Allow-Origin': '*' } }));
  await settings(page); await importScript(page);
  await expect(page.getByText('初始化成功', { exact: true })).toBeVisible();
  await importScript(page); await expect(page.getByText('播放验证音源', { exact: true })).toHaveCount(1);
  await expect(page.getByText('初始化成功', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '去搜索音乐', exact: true }).click();
  await page.getByRole('textbox', { name: '搜索音乐', exact: true }).fill(title);
  await page.getByRole('radio', { name: '搜索平台：酷我', exact: true }).click();
  await expect(page.getByRole('button', { name: `播放 ${title}`, exact: true })).toBeVisible();
  await page.getByRole('button', { name: `喜欢 ${title}`, exact: true }).click();
  await page.getByRole('button', { name: `播放 ${title}`, exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__audios.at(-1).currentTime)).toBeGreaterThan(.2);
  expect(resolutions).toBe(1);
  await page.getByRole('button', { name: `打开播放器，${title}`, exact: true }).click();
  await expect(page.getByText('解析音质 320 kbps', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '查看播放信息', exact: true }).click();
  await expect(page.getByTestId('playing-source')).toHaveText('来源：播放验证音源');
  await page.getByRole('button', { name: '关闭', exact: true }).click();
  await page.getByRole('button', { name: '关闭播放器', exact: true }).click();
  await page.getByRole('tab', { name: '设置', exact: true }).click();
  await page.getByRole('button', { name: '标准音质', exact: true }).click();
  await page.getByRole('button', { name: `打开播放器，${title}`, exact: true }).click();
  await expect(page.getByText('解析音质 320 kbps', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '关闭播放器', exact: true }).click();
  expectedQuality = '128k';
  await page.reload();
  await page.getByRole('tab', { name: '音乐库', exact: true }).click(); await page.getByRole('button', { name: /^已点赞的歌曲，/ }).click();
  await page.getByRole('button', { name: `播放 ${title}`, exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__audios.at(-1).currentTime)).toBeGreaterThan(.2);
  expect(resolutions).toBe(2);
  await page.getByRole('button', { name: `打开播放器，${title}`, exact: true }).click();
  await expect(page.getByText('解析音质 128 kbps', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '关闭播放器', exact: true }).click();
  await page.getByRole('tab', { name: '设置', exact: true }).click();
  await page.getByRole('button', { name: '停用', exact: true }).click();
  await expect(page.getByText('已导入 · 未启用', { exact: true })).toBeVisible();
  await page.reload(); await expect(page.getByText('已导入 · 未启用', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '移除音源 播放验证音源', exact: true }).click();
  await page.getByRole('button', { name: '确认移除', exact: true }).click();
  await expect(page.getByText('把喜欢的音源带进来', { exact: true })).toBeVisible();
});
test('invalid files and initialization errors are visible without damaging the music library', async ({ page }) => {
  await settings(page); await importScript(page, 'not a source', 'wrong.js');
  await expect(page.getByRole('alert')).toContainText('音源信息');
  await importScript(page, '/** @name 失败音源 */\nthrow new Error("初始化验证错误");');
  await expect(page.getByRole('alert')).toContainText('初始化验证错误');
  await page.getByRole('button', { name: '停用', exact: true }).click();
  await page.getByRole('tab', { name: '主页', exact: true }).click();
  await page.getByRole('button', { name: '开始收听 海风来信', exact: true }).click();
  await expect(page.getByTestId('player-bar').getByRole('button', { name: '暂停播放', exact: true })).toBeVisible();
});
test('isolated script cannot read app storage, and an infinite loop can be stopped without blocking the UI', async ({ page }) => {
  await settings(page);
  await importScript(page, `/** @name 隔离验证 */
let blocked = false;
try { indexedDB.open('yinxinle-sources'); } catch (e) { blocked = true; }
if (!blocked) throw new Error('app storage unexpectedly accessible');
lx.on('request', async () => 'https://example.com/test.wav');
lx.send('inited', {sources:{kw:{type:'music',actions:['musicUrl'],qualitys:['128k']}}});`);
  await expect(page.getByText('初始化成功', { exact: true })).toBeVisible();
  await importScript(page, '/** @name 循环验证 */\nwhile(true) {}');
  await expect(page.getByText('正在初始化…', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '停用', exact: true }).click({ timeout: 5000 });
  await expect(page.getByText('已导入 · 未启用', { exact: true })).toHaveCount(2);
  await page.getByRole('tab', { name: '主页', exact: true }).click();
  await expect(page.getByRole('heading', { name: '开始收听', exact: true })).toBeVisible();
});
test('source entry stays visible on phone and tablet with no horizontal overflow', async ({ page }) => {
  for (const [name, width, height] of [['phone', 390, 844], ['ipad', 1024, 1366]] as const) {
    await page.setViewportSize({ width, height }); await settings(page);
    await expect(page.getByRole('button', { name: '导入 .js 音源', exact: true })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: test.info().outputPath(`${name}-sources.png`) });
  }
});
