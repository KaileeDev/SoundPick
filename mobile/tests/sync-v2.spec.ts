import { test, expect, Page } from '@playwright/test';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createSyncServer } from '../../server/index.mjs';

const seed = { version: 1, history: [], records: [
  ...[['demo-coast', '海风来信', 'coast'], ['demo-forest', '走进一片绿', 'forest'], ['demo-morning', '日光落在窗边', 'morning']].map(([id, title, cover]) => ({ id: `track:${id}`, kind: 'track', updatedAt: 1, deleted: false, data: { id, title, cover, artist: '音心乐', album: '原创试听', duration: 48, source: 'demo' } })),
  { id: 'playlist:shared', kind: 'playlist', updatedAt: 1, deleted: false, data: { id: 'shared', name: '离线协作', description: '', cover: 'coast', trackIds: ['demo-coast'] } },
] };
async function sync(page: Page) {
  await page.getByRole('tab', { name: '设置', exact: true }).click();
  await page.getByRole('button', { name: '立即同步', exact: true }).click();
  await expect(page.getByText('所有更改已同步', { exact: true })).toBeVisible();
}
async function add(page: Page, title: string) {
  await page.getByRole('tab', { name: '音乐库', exact: true }).click(); await page.getByRole('button', { name: '添加到音乐库', exact: true }).click(); await page.getByRole('button', { name: '管理全部音乐', exact: true }).click();
  await page.getByRole('button', { name: `添加 ${title} 到歌单`, exact: true }).click();
  await page.getByRole('button', { name: '加入离线协作', exact: true }).click();
}
test('v1 migration, pairing, offline same-playlist edits and persisted sync receipt work through the UI', async ({ browser }) => {
  test.setTimeout(90000);
  const dataDir = await mkdtemp(path.join(tmpdir(), 'yinxinle-v2-ui-')), key = 'private-test-only-pairing-key';
  const server = await createSyncServer({ accessKey: key, dataDir }); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const firstContext = await browser.newContext(), secondContext = await browser.newContext();
  try {
    for (const context of [firstContext, secondContext]) await context.addInitScript(value => {
      if (!localStorage.getItem('yinxinle.library.v1')) localStorage.setItem('yinxinle.library.v1', JSON.stringify(value));
      const NativeAudio = window.Audio, tracked = window as typeof window & { __syncAudios: HTMLAudioElement[] };
      tracked.__syncAudios = [];
      window.Audio = class extends NativeAudio { constructor(src?: string) { super(src); tracked.__syncAudios.push(this); } };
    }, seed);
    const first = await firstContext.newPage(), second = await secondContext.newPage();
    await first.goto('/settings');
    await expect(first.getByRole('button', { name: '导出升级前备份', exact: true })).toBeVisible();
    expect(await first.evaluate(() => JSON.parse(localStorage.getItem('yinxinle.library.v1')!).version)).toBe(2);
    expect(await first.evaluate(() => JSON.parse(localStorage.getItem('yinxinle.library.before-v2')!).version)).toBe(1);
    await first.getByLabel('服务地址', { exact: true }).fill(url); await first.getByLabel('同步密钥', { exact: true }).fill(key);
    await first.getByRole('switch', { name: '自动同步', exact: true }).uncheck();
    await first.getByRole('button', { name: '保存并连接', exact: true }).click();
    await expect(first.getByText('所有更改已同步', { exact: true })).toBeVisible();
    await first.getByRole('button', { name: '生成配对码', exact: true }).click();
    const code = await first.getByText(/^yinxinle-pair:/).innerText();
    await second.goto('/settings'); await second.getByLabel('粘贴配对码', { exact: true }).fill(code);
    await second.getByRole('button', { name: '使用配对码连接', exact: true }).click();
    await expect(second.getByText('所有更改已同步', { exact: true })).toBeVisible();
    await second.getByRole('switch', { name: '自动同步', exact: true }).uncheck();
    await second.getByRole('button', { name: '保存并连接', exact: true }).click();
    await expect(second.getByText('所有更改已同步', { exact: true })).toBeVisible();
    await first.getByRole('button', { name: '隐藏配对码', exact: true }).click();
    await add(first, '走进一片绿'); await add(second, '日光落在窗边');
    await first.getByRole('tab', { name: '音乐库', exact: true }).click(); await first.getByRole('button', { name: '打开歌单 离线协作', exact: true }).click();
    await first.getByRole('button', { name: '从歌单移除 海风来信', exact: true }).click();
    await first.getByRole('tab', { name: '设置', exact: true }).click();
    await expect(first.getByText(/项更改等待同步/)).toBeVisible();
    await expect(first).toHaveURL(/\/settings/); await first.reload(); await expect(first.getByText(/项更改等待同步/)).toBeVisible();
    await Promise.all([sync(first), sync(second)]); await sync(first); await sync(second);
    for (const page of [first, second]) {
      await page.getByRole('tab', { name: '音乐库', exact: true }).click(); await page.getByRole('button', { name: '打开歌单 离线协作', exact: true }).click();
      await expect(page.getByRole('button', { name: '播放 走进一片绿', exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: '播放 日光落在窗边', exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: '播放 海风来信', exact: true })).toHaveCount(0);
      await page.getByRole('tab', { name: '设置', exact: true }).click(); await expect(page).toHaveURL(/\/settings/); await page.reload();
      await expect(page.getByText(/最后成功同步：/)).toBeVisible();
      await expect(page.getByText('所有更改已同步', { exact: true })).toBeVisible();
      await expect(page.getByRole('switch', { name: '分享播放进度', exact: true })).not.toBeChecked();
    }
    // A failed request retains its actionable status and the previous successful receipt.
    await firstContext.route(`${url}/v2/sync`, route => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"TEST_OFFLINE"}' }));
    await first.getByRole('button', { name: '立即同步', exact: true }).click();
    await expect(first.getByText('同步未完成，本地音乐仍可使用', { exact: true })).toBeVisible();
    await expect.poll(() => first.evaluate(() => JSON.parse(localStorage.getItem('yinxinle.sync-status.v2') || '{}').error || '')).toContain('503');
    await first.reload();
    await expect(first.getByText('同步未完成，本地音乐仍可使用', { exact: true })).toBeVisible();
    await expect(first.getByText(/最后成功同步：/)).toBeVisible();
    await firstContext.unroute(`${url}/v2/sync`); await sync(first);
    // Sharing is opt-in; receiving a checkpoint does not automatically start the second player.
    await first.getByRole('switch', { name: '分享播放进度', exact: true }).check();
    await first.getByRole('button', { name: '保存并连接', exact: true }).click();
    await expect(first.getByText('所有更改已同步', { exact: true })).toBeVisible();
    await first.getByRole('tab', { name: '音乐库', exact: true }).click(); await first.getByRole('button', { name: '添加到音乐库', exact: true }).click(); await first.getByRole('button', { name: '管理全部音乐', exact: true }).click();
    await first.getByRole('button', { name: '播放 走进一片绿', exact: true }).click();
    await expect(first.getByRole('button', { name: '暂停播放', exact: true })).toBeVisible();
    const seek = first.getByRole('slider', { name: '播放进度', exact: true }), box = await seek.boundingBox();
    await seek.click({ position: { x: box!.width * .35, y: box!.height / 2 } });
    await first.getByRole('button', { name: '暂停播放', exact: true }).click();
    await expect.poll(() => first.evaluate(() => {
      const library = JSON.parse(localStorage.getItem('yinxinle.library.v1')!);
      return library.records.find((record: { kind: string; deleted: boolean }) => record.kind === 'playback' && !record.deleted)?.data.position ?? 0;
    })).toBeGreaterThan(10);
    await sync(first); await sync(second);
    await expect(second.getByRole('button', { name: '开始播放', exact: true })).toBeVisible();
    await second.getByRole('button', { name: '在此设备继续播放', exact: true }).click();
    await expect(second.getByRole('button', { name: '暂停播放', exact: true })).toBeVisible();
    await expect(second.getByRole('button', { name: '打开播放器，走进一片绿', exact: true })).toBeVisible();
    await expect.poll(() => second.evaluate(() => (window as typeof window & { __syncAudios: HTMLAudioElement[] }).__syncAudios.at(-1)?.currentTime ?? 0)).toBeGreaterThan(10);
    await second.getByRole('button', { name: '暂停播放', exact: true }).click();
    await first.getByRole('switch', { name: '分享播放进度', exact: true }).uncheck();
    await first.getByRole('button', { name: '保存并连接', exact: true }).click();
    await expect(first.getByText('所有更改已同步', { exact: true })).toBeVisible();
    await sync(second);
    await expect(second.getByRole('button', { name: '在此设备继续播放', exact: true })).toHaveCount(0);
    await first.setViewportSize({ width: 834, height: 1194 });
    await first.getByRole('button', { name: '生成配对码', exact: true }).click();
    expect(await first.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally {
    await firstContext.close(); await secondContext.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await rm(dataDir, { recursive: true, force: true });
  }
});
