import { openCurrentPlayer, startHomeQueue } from './navigation';
import { test, expect, Page } from '@playwright/test';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { createSyncServer } from '../../server/index.mjs';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const NativeAudio = window.Audio;
    (window as any).__audios = [];
    window.Audio = class extends NativeAudio { constructor(src?: string) { super(src); (window as any).__audios.push(this); } };
  });
});
async function home(page: Page) { await page.goto('/'); await expect(page.getByRole('heading', { name: '开始收听', exact: true })).toBeVisible(); }
async function libraryHub(page: Page) { await page.getByRole('tab', { name: '音乐库', exact: true }).click(); }
async function allMusic(page: Page) { await libraryHub(page); await page.getByRole('button', { name: '添加到音乐库', exact: true }).click(); await page.getByRole('button', { name: '管理全部音乐', exact: true }).click(); }
async function openList(page: Page, name: string) { await libraryHub(page); await page.getByRole('button', { name: `打开歌单 ${name}`, exact: true }).click(); }
async function createList(page: Page, name: string) {
  await libraryHub(page); await page.getByRole('button', { name: '添加到音乐库', exact: true }).click();
  await page.getByRole('button', { name: '新建歌单', exact: true }).click();
  await page.getByRole('textbox', { name: '歌单名称', exact: true }).fill(name);
  await page.getByRole('button', { name: '创建歌单', exact: true }).click();
  await expect(page.getByRole('button', { name: `打开歌单 ${name}`, exact: true })).toBeVisible();
}

test('real audio plays, pauses, seeks and advances; favorites persist after reload', async ({ page }) => {
  await home(page);
  const nextTitle = await startHomeQueue(page);
  await expect(page.getByTestId('player-bar').getByRole('button', { name: '暂停播放', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as any).__audios.at(-1).currentTime)).toBeGreaterThan(.2);
  await page.getByTestId('player-bar').getByRole('button', { name: '暂停播放', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__audios.at(-1).paused)).toBe(true);
  await openCurrentPlayer(page);
  const slider = page.getByRole('slider', { name: '播放进度' }); const box = await slider.boundingBox();
  await slider.click({ position: { x: box!.width / 2, y: box!.height / 2 } });
  await expect.poll(() => page.evaluate(() => Math.abs((window as any).__audios.at(-1).currentTime - 24))).toBeLessThan(1);
  await expect.poll(() => page.evaluate(() => (window as any).__audios.at(-1).paused)).toBe(true);
  await expect(page.getByTestId('full-player').getByRole('heading', { name: '海风来信', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '下一首', exact: true }).click();
  await expect(page.getByTestId('full-player').getByRole('heading', { name: nextTitle, exact: true })).toBeVisible();
  await page.getByRole('button', { name: '喜欢当前歌曲', exact: true }).click();
  await page.reload();
  await libraryHub(page); await page.getByRole('button', { name: /^已点赞的歌曲，/ }).click();
  await expect(page.getByText(/那些一听，就想收藏的声音。/)).toBeVisible();
  await expect(page.getByRole('button', { name: `播放 ${nextTitle}`, exact: true })).toBeVisible();
});

test('playlist creation, membership, rename and deletion survive navigation and reload', async ({ page }) => {
  await home(page); await createList(page, '周末散步');
  await allMusic(page);
  await page.getByRole('button', { name: '添加 海风来信 到歌单', exact: true }).click();
  await page.getByRole('button', { name: '加入周末散步', exact: true }).click();
  await openList(page, '周末散步');
  await expect(page.getByRole('button', { name: '播放 海风来信', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '编辑歌单', exact: true }).click();
  await page.getByRole('textbox', { name: '歌单名称', exact: true }).fill('雨天散步');
  await page.getByRole('button', { name: '保存修改', exact: true }).click();
  await page.reload();
  await openList(page, '雨天散步');
  await expect(page.getByRole('button', { name: '播放 海风来信', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '编辑歌单', exact: true }).click();
  await page.getByRole('button', { name: '删除歌单', exact: true }).click();
  await page.getByRole('button', { name: '确认删除', exact: true }).click();
  await libraryHub(page); await expect(page.getByRole('button', { name: '打开歌单 雨天散步', exact: true })).toHaveCount(0);
  await page.reload();
  await libraryHub(page); await expect(page.getByRole('button', { name: '打开歌单 雨天散步', exact: true })).toHaveCount(0);
});

test('local files remain playable after reload and duplicate imports reuse the same track', async ({ page }) => {
  await home(page); await allMusic(page);
  const importFile = async () => {
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: '导入音乐', exact: true }).click();
    await (await chooser).setFiles(path.resolve('assets/audio/coast.wav'));
    await page.getByRole('button', { name: '完成导入', exact: true }).click();
    await expect(page.getByRole('button', { name: '播放 coast', exact: true })).toBeVisible();
  };
  await importFile(); await page.reload();
  await allMusic(page);
  await page.getByRole('button', { name: '播放 coast', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__audios.at(-1).currentTime)).toBeGreaterThan(.2);
  await importFile();
  await expect(page.getByRole('button', { name: '播放 coast', exact: true })).toHaveCount(1);
});

test('music URL validation and export produce a usable JSON backup', async ({ page }) => {
  await home(page); await allMusic(page);
  await page.getByRole('button', { name: '添加链接', exact: true }).click();
  await page.getByRole('textbox', { name: '歌曲名称', exact: true }).fill('我的录音');
  await page.getByRole('textbox', { name: '音频链接', exact: true }).fill('javascript:alert(1)');
  await page.getByRole('button', { name: '添加到音乐库', exact: true }).click();
  await expect(page.getByText('请输入以 HTTPS 开头的音频直链。', { exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: '音频链接', exact: true }).fill('https://example.com/recording.mp3');
  await page.getByRole('button', { name: '添加到音乐库', exact: true }).click();
  await expect(page.getByRole('button', { name: '播放 我的录音', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: '设置', exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /导出歌单备份/ }).click();
  const file = await (await download).path(); const backup = JSON.parse(await readFile(file!, 'utf8'));
  expect(backup.version).toBe(2);
  expect(backup.records.find((r: any) => r.data.title === '我的录音').data.url).toBe('https://example.com/recording.mp3');
});

test('two independent devices sync playlists and tombstones with automatic sync disabled', async ({ browser }) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'yinxinle-e2e-'));
  const key = 'isolated-test-key-only-not-a-real-account';
  const server = await createSyncServer({ accessKey: key, dataDir: dir });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const a = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const b = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  try {
    const first = await a.newPage(), second = await b.newPage();
    const connect = async (page: Page) => {
      await page.getByRole('tab', { name: '设置', exact: true }).click();
      await page.getByRole('textbox', { name: '服务地址', exact: true }).fill(url);
      await page.getByLabel('同步密钥', { exact: true }).fill(key);
      await page.getByRole('switch', { name: '自动同步', exact: true }).uncheck();
      await page.getByRole('button', { name: '保存并连接', exact: true }).click();
      await expect(page.getByText(/所有更改已同步/)).toBeVisible();
    };
    await home(first); await createList(first, '两台设备的歌单'); await connect(first);
    await home(second); await connect(second);
    await libraryHub(second); await expect(second.getByRole('button', { name: '打开歌单 两台设备的歌单', exact: true })).toBeVisible();
    await openList(first, '两台设备的歌单');
    await first.getByRole('button', { name: '编辑歌单', exact: true }).click();
    await first.getByRole('button', { name: '删除歌单', exact: true }).click();
    await first.getByRole('button', { name: '确认删除', exact: true }).click();
    await first.getByRole('tab', { name: '设置', exact: true }).click();
    await first.getByRole('button', { name: '立即同步', exact: true }).click();
    await expect.poll(async () => { const r = await fetch(`${url}/v2/sync`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({deviceId:'observer',records:[]}) }); return (await r.json()).records.some((r: any) => r.kind === 'playlist' && r.deleted); }).toBe(true);
    await second.getByRole('tab', { name: '设置', exact: true }).click(); await second.getByRole('button', { name: '立即同步', exact: true }).click();
    await libraryHub(second); await expect(second.getByRole('button', { name: '打开歌单 两台设备的歌单', exact: true })).toHaveCount(0);
    await second.reload();
    await libraryHub(second); await expect(second.getByRole('button', { name: '打开歌单 两台设备的歌单', exact: true })).toHaveCount(0);
  } finally { await a.close(); await b.close(); server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())); await rm(dir, { recursive: true, force: true }); }
});

test('phone, tablet and landscape layouts keep controls visible without page overflow', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  for (const [name, width, height] of [['phone', 390, 844], ['small-phone', 375, 667], ['tablet-portrait', 834, 1194], ['tablet', 1440, 1000], ['landscape', 844, 390]] as const) {
    await page.setViewportSize({ width, height }); await home(page);
    await expect(page.getByRole('tab', { name: '主页', exact: true })).toBeVisible();
    await expect(page.getByTestId('player-bar')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (['phone', 'tablet', 'tablet-portrait'].includes(name)) await page.screenshot({ path: test.info().outputPath(`${name}-home.png`) });
  }
  expect(errors).toEqual([]);
});
