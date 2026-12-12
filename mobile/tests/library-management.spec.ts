import { expect, Page, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import path from 'node:path';

const tracks = [['demo-coast', '海风来信', 'coast'], ['demo-forest', '走进一片绿', 'forest'], ['demo-morning', '日光落在窗边', 'morning']];
const seed = { version: 2, history: [], records: [
  ...tracks.map(([id, title, cover]) => ({ id: `track:${id}`, kind: 'track', updatedAt: 1, deleted: false, data: { id, title, cover, artist: '音心乐', album: '原创试听', duration: 48, source: 'demo' } })),
  { id: 'playlist:manage', kind: 'playlist', updatedAt: 1, deleted: false, data: { id: 'manage', name: '整理测试', description: '', cover: 'coast', trackIds: tracks.map(t => t[0]) } },
] };
test.beforeEach(async ({ page }) => {
  await page.addInitScript(value => {
    if (!localStorage.getItem('yinxinle.library.v1')) localStorage.setItem('yinxinle.library.v1', JSON.stringify(value));
    const NativeAudio = window.Audio;
    (window as any).__managementAudios = [];
    window.Audio = class extends NativeAudio { constructor(src?: string) { super(src); (window as any).__managementAudios.push(this); } };
  }, seed);
});
async function stored(page: Page) { return page.evaluate(() => JSON.parse(localStorage.getItem('yinxinle.library.v1')!)); }
async function order(page: Page) { return (await stored(page)).records.find((r: any) => r.id === 'playlist:manage').data.trackIds; }
async function uploadBackup(page: Page, name: string, buffer: Buffer) {
  await page.getByRole('button', { name: '导入歌单', exact: true }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '选择备份文件', exact: true }).click();
  await (await chooser).setFiles({ name, mimeType: 'application/octet-stream', buffer });
}

test('batch playlist removal, drag/button/position reorder, custom cover, single export and deletion undo survive reload', async ({ page }) => {
  await page.goto('/library?playlistId=manage');
  await page.getByRole('button', { name: '批量管理', exact: true }).click();
  await page.getByRole('checkbox', { name: '选择 海风来信', exact: true }).check();
  await page.getByRole('checkbox', { name: '选择 走进一片绿', exact: true }).check();
  await page.getByRole('button', { name: '移出当前歌单', exact: true }).click();
  await expect.poll(() => order(page)).toEqual(['demo-morning']);
  await page.getByRole('button', { name: '撤销删除', exact: true }).click();
  await expect.poll(() => order(page)).toEqual(tracks.map(t => t[0]));
  await page.getByRole('button', { name: '完成管理', exact: true }).click();
  await page.getByRole('button', { name: '调整顺序', exact: true }).click();
  await page.getByRole('button', { name: '上移 日光落在窗边', exact: true }).click();
  await expect.poll(() => order(page)).toEqual(['demo-coast', 'demo-morning', 'demo-forest']);
  const handle = page.getByTestId('drag-handle-demo-coast');
  await handle.scrollIntoViewIfNeeded(); const box = await handle.boundingBox();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2); await page.mouse.down();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2 + 82, { steps: 8 }); await page.mouse.up();
  await expect.poll(() => order(page)).toEqual(['demo-morning', 'demo-coast', 'demo-forest']);
  await page.getByRole('button', { name: '移动 走进一片绿 到指定位置', exact: true }).click();
  await page.getByRole('textbox', { name: '新位置（1–3）', exact: true }).fill('1');
  await page.getByRole('button', { name: '移动到这里', exact: true }).click();
  await expect.poll(() => order(page)).toEqual(['demo-forest', 'demo-morning', 'demo-coast']);
  await page.getByRole('button', { name: '完成排序', exact: true }).click();
  await page.getByRole('button', { name: '编辑歌单', exact: true }).click();
  const chooser = page.waitForEvent('filechooser'); await page.getByRole('button', { name: '上传自定义封面', exact: true }).click();
  await (await chooser).setFiles(path.resolve('assets/icon.png'));
  await expect(page.getByRole('button', { name: '保存修改', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: '保存修改', exact: true }).click();
  await expect.poll(async () => (await stored(page)).records.find((r: any) => r.id === 'playlist:manage').data.cover).toMatch(/^data:image\/jpeg;base64,/);
  const download = page.waitForEvent('download'); await page.getByRole('button', { name: '导出此歌单', exact: true }).click();
  const exported = JSON.parse(await readFile((await (await download).path())!, 'utf8'));
  expect(exported.records.filter((r: any) => r.kind === 'playlist')).toHaveLength(1);
  expect(exported.records.filter((r: any) => r.kind === 'track')).toHaveLength(3);
  expect(exported.records.some((r: any) => r.kind === 'playback' || r.kind === 'favorite')).toBe(false);
  await page.reload(); await expect.poll(() => order(page)).toEqual(['demo-forest', 'demo-morning', 'demo-coast']);
  await page.screenshot({ path: test.info().outputPath('library-040-playlist.png') });
  await page.getByRole('button', { name: '编辑歌单', exact: true }).click();
  await page.getByRole('button', { name: '删除歌单', exact: true }).click(); await page.getByRole('button', { name: '确认删除', exact: true }).click();
  await expect.poll(async () => (await stored(page)).records.some((r: any) => r.kind === 'playlist' && !r.deleted && r.data.name === '整理测试')).toBe(false);
  await page.getByRole('button', { name: '撤销删除', exact: true }).click(); await page.reload();
  await expect.poll(async () => (await stored(page)).records.some((r: any) => r.kind === 'playlist' && !r.deleted && r.data.name === '整理测试')).toBe(true);
});

test('library removal stops current audio; keeping a local copy supports undo and explicit copy deletion removes only app storage', async ({ page }) => {
  await page.goto('/library?filter=tracks');
  const chooser = page.waitForEvent('filechooser'); await page.getByRole('button', { name: '导入音乐', exact: true }).click();
  await (await chooser).setFiles({ name: '保留原文件.wav', mimeType: 'audio/wav', buffer: await readFile(path.resolve('assets/audio/coast.wav')) });
  await page.getByRole('button', { name: '完成导入', exact: true }).click();
  await page.getByRole('button', { name: '播放 保留原文件', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__managementAudios.at(-1)?.currentTime || 0)).toBeGreaterThan(.2);
  const localId = (await stored(page)).records.find((r: any) => r.kind === 'track' && r.data.source === 'local').data.id;
  const hasBlob = () => page.evaluate(async id => { const db = await new Promise<IDBDatabase>(resolve => { const r = indexedDB.open('yinxinle-audio', 1); r.onsuccess = () => resolve(r.result); }); try { return await new Promise<boolean>(resolve => { const r = db.transaction('files').objectStore('files').get(id); r.onsuccess = () => resolve(!!r.result); }); } finally { db.close(); } }, localId);
  const remove = async (files: boolean) => {
    await page.getByRole('button', { name: '批量管理', exact: true }).click(); await page.getByRole('checkbox', { name: '选择 保留原文件', exact: true }).check();
    await page.getByRole('button', { name: '从音乐库删除', exact: true }).click();
    const checkbox = page.getByRole('checkbox', { name: '同时删除此设备的音频副本', exact: true }); await expect(checkbox).not.toBeChecked();
    if (files) await checkbox.check();
    await page.getByRole('button', { name: '确认从音乐库删除', exact: true }).click();
    await page.getByRole('button', { name: '完成管理', exact: true }).click();
  };
  await remove(false); await expect.poll(() => page.evaluate(() => (window as any).__managementAudios.every((a: HTMLAudioElement) => a.paused))).toBe(true);
  expect(await hasBlob()).toBe(true); await page.getByRole('button', { name: '撤销删除', exact: true }).click();
  await page.getByRole('button', { name: '播放 保留原文件', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__managementAudios.at(-1)?.currentTime || 0)).toBeGreaterThan(.2);
  await remove(true); expect(await hasBlob()).toBe(false);
  await page.getByRole('button', { name: '撤销删除', exact: true }).click(); await page.reload();
  await expect(page.getByRole('button', { name: '播放 保留原文件', exact: true })).toBeVisible();
  expect(await hasBlob()).toBe(false);
});

test('compressed LX import previews exact counts and a public playlist link imports without changing existing lists on failure', async ({ page }) => {
  await page.goto('/library?filter=tracks');
  const song = { source: 'kw', name: '迁移的歌', singer: '歌手', interval: '03:00', meta: { songId: '900', albumName: '专辑', qualitys: [] } };
  await uploadBackup(page, 'lx_list.lxmc', gzipSync(JSON.stringify({ type: 'playListPart_v2', data: { id: 'legacy', name: '洛雪迁入', list: [song, song, { source: 'local', name: '仅路径' }] } })));
  await expect(page.getByText('新增 1 首', { exact: true })).toBeVisible(); await expect(page.getByText('重复 1 首 · 失败 1 首', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '合并导入', exact: true }).click();
  await expect.poll(async () => (await stored(page)).records.some((r: any) => r.kind === 'playlist' && !r.deleted && r.data.name === '洛雪迁入')).toBe(true);
  const before = JSON.stringify(await stored(page));
  await uploadBackup(page, 'broken.lxmc', Buffer.from('not a backup'));
  await expect(page.getByText('备份不是有效 JSON。原音乐库未改变。', { exact: true })).toBeVisible();
  expect(JSON.stringify(await stored(page))).toBe(before);
  await page.getByRole('button', { name: '关闭', exact: true }).click();
  await page.route('http://127.0.0.1:8788/request', route => route.fulfill({ json: { statusCode: 200, headers: {}, body: JSON.stringify({ code: 200, result: { name: '公开收藏', trackCount: 2, tracks: [{ id: 1, name: '公开曲目一', artists: [{ name: '歌手' }] }, { id: 2, name: '公开曲目二', artists: [{ name: '歌手' }] }] } }) } }));
  await page.getByRole('button', { name: '导入歌单', exact: true }).click();
  await page.getByRole('textbox', { name: '公开歌单链接', exact: true }).fill('https://music.163.com/#/playlist?id=123');
  await page.getByRole('button', { name: '读取歌单', exact: true }).click(); await expect(page.getByText('新增 2 首', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '合并导入', exact: true }).click();
  await page.getByRole('tab', { name: '音乐库', exact: true }).click(); await page.getByRole('button', { name: '打开歌单 公开收藏', exact: true }).click();
  await expect(page.getByRole('button', { name: '播放 公开曲目一', exact: true })).toBeVisible();
  await expect.poll(async () => (await stored(page)).records.some((r: any) => r.kind === 'playlist' && !r.deleted && r.data.name === '整理测试')).toBe(true);
  await page.reload(); await expect(page.getByRole('button', { name: '播放 公开曲目二', exact: true })).toBeVisible();
});

test('management and reorder work at small-phone and landscape sizes without overflow', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const [width, height] of [[375, 667], [844, 390], [834, 1194]]) {
    await page.setViewportSize({ width, height }); await page.goto('/library?playlistId=manage');
    await page.getByRole('button', { name: '批量管理', exact: true }).click();
    await expect(page.getByRole('button', { name: '从音乐库删除', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole('button', { name: '完成管理', exact: true }).click();
    await page.getByRole('button', { name: '调整顺序', exact: true }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole('button', { name: '完成排序', exact: true }).click();
    if (width === 375) await page.screenshot({ path: test.info().outputPath('library-040-phone.png') });
  }
});

test('a large playlist stays virtualized and batch selection can create a playlist and jump across its full order', async ({ page }) => {
  const large = Array.from({ length: 800 }, (_, i) => ({ id: `large-${i}`, title: `长歌单${i}`, cover: 'coast', artist: '歌手', album: '长歌单', duration: 180, source: 'url', url: `https://example.test/${i}.mp3` }));
  await page.addInitScript(value => localStorage.setItem('yinxinle.library.v1', JSON.stringify({ version: 2, history: [], records: [
    ...value.map(t => ({ id: `track:${t.id}`, kind: 'track', deleted: false, updatedAt: 1, data: t })),
    { id: 'playlist:manage', kind: 'playlist', deleted: false, updatedAt: 1, data: { id: 'manage', name: '整理测试', description: '', cover: 'coast', trackIds: value.map(t => t.id) } },
  ] })), large);
  await page.goto('/library?playlistId=manage'); await page.getByRole('button', { name: '调整顺序', exact: true }).click();
  await page.getByRole('button', { name: '移动 长歌单0 到指定位置', exact: true }).click();
  await page.getByRole('textbox', { name: '新位置（1–800）', exact: true }).fill('800'); await page.getByRole('button', { name: '移动到这里', exact: true }).click();
  await expect.poll(async () => (await order(page)).at(-1)).toBe('large-0');
  expect(await page.locator('[data-testid^="reorder-row-"]').count()).toBeLessThan(100);
  await page.getByRole('button', { name: '完成排序', exact: true }).click(); await page.getByRole('button', { name: '批量管理', exact: true }).click();
  await page.getByRole('button', { name: '全选当前结果', exact: true }).click(); await expect(page.getByText('已选择 800 首', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '加入歌单', exact: true }).click(); await page.getByRole('button', { name: '新建歌单', exact: true }).last().click();
  await page.getByRole('textbox', { name: '歌单名称', exact: true }).fill('批量创建'); await page.getByRole('button', { name: '创建歌单', exact: true }).click();
  await expect.poll(async () => (await stored(page)).records.find((r: any) => r.kind === 'playlist' && r.data.name === '批量创建')?.data.trackIds.length).toBe(800);
});
