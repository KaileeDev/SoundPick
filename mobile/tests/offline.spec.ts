import { expect, Page, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

const audioPath = path.resolve('assets/audio/coast.wav');
const remote = (id: string) => ({ id, title: `离线音乐 ${id}`, artist: '音心乐测试', album: '自己的音频', duration: 48, cover: 'coast', source: 'url', url: `https://audio.example.test/${id}.wav` });
const stored = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('yinxinle.library.v1') || '{}'));
async function seed(page: Page, tracks: ReturnType<typeof remote>[] | any[]) {
  await page.addInitScript(tracks => {
    if (!localStorage.getItem('yinxinle.library.v1')) localStorage.setItem('yinxinle.library.v1', JSON.stringify({ version: 2, history: [], records: tracks.map(t => ({ id: `track:${t.id}`, kind: 'track', deleted: false, updatedAt: 1, data: t })) }));
  }, tracks);
}
async function hasBlob(page: Page, id: string) {
  return page.evaluate(async id => { const db = await new Promise<IDBDatabase>((resolve, reject) => { const r = indexedDB.open('yinxinle-audio', 1); r.onupgradeneeded = () => r.result.createObjectStore('files'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); }); try { return await new Promise<boolean>(resolve => { const r = db.transaction('files').objectStore('files').get(id); r.onsuccess = () => resolve(!!r.result); }); } finally { db.close(); } }, id);
}
async function saveOffline(page: Page, title: string) {
  await page.getByRole('button', { name: `更多操作 ${title}`, exact: true }).click();
  await page.getByRole('button', { name: '保存离线副本', exact: true }).click();
  await expect(page.getByTestId('download-queue')).toBeVisible();
}
async function importFiles(page: Page, files: { name: string; mimeType: string; buffer: Buffer }[]) {
  const picker = page.waitForEvent('filechooser'); await page.getByRole('button', { name: '导入音乐', exact: true }).click(); await (await picker).setFiles(files);
  await expect(page.getByRole('button', { name: '完成导入', exact: true })).toBeEnabled({ timeout: 20000 });
}
function taggedWav(wav: Buffer, picture: Buffer) {
  const text = (id: string, value: string) => frame(id, Buffer.concat([Buffer.from([1, 255, 254]), Buffer.from(value, 'utf16le')]));
  function frame(id: string, bytes: Buffer) { const head = Buffer.alloc(10); head.write(id); head.writeUInt32BE(bytes.length, 4); return Buffer.concat([head, bytes]); }
  const body = Buffer.concat([text('TIT2', '夜色里的海'), text('TPE1', '本地艺术家'), text('TALB', '离线收藏'), frame('APIC', Buffer.concat([Buffer.from([0]), Buffer.from('image/png\0'), Buffer.from([3, 0]), picture]))]);
  const tag = Buffer.alloc(10); tag.write('ID3'); tag[3] = 3; for (let i = 0; i < 4; i++) tag[6 + i] = body.length >>> ((3 - i) * 7) & 127;
  const payload = Buffer.concat([tag, body]), chunk = Buffer.alloc(8); chunk.write('id3 '); chunk.writeUInt32LE(payload.length, 4);
  const file = Buffer.concat([wav, chunk, payload, ...(payload.length % 2 ? [Buffer.from([0])] : [])]); file.writeUInt32LE(file.length - 8, 4); return file;
}
async function installLegacyBlob(page: Page, id: string, bytes: Buffer) {
  await page.evaluate(async ({ id, base64 }) => { const db = await new Promise<IDBDatabase>(resolve => { const r = indexedDB.open('yinxinle-audio', 1); r.onupgradeneeded = () => r.result.createObjectStore('files'); r.onsuccess = () => resolve(r.result); }); const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0)); await new Promise<void>(resolve => { const tx = db.transaction('files', 'readwrite'); tx.objectStore('files').put(new Blob([bytes], { type: 'audio/wav' }), id); tx.oncomplete = () => resolve(); }); db.close(); }, { id, base64: bytes.toString('base64') });
}
test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => { const Original = window.Audio; (window as any).__offlineAudios = []; window.Audio = class extends Original { constructor(src?: string) { super(src); (window as any).__offlineAudios.push(this); } }; });
});

test('mixed batch imports tags, duration and embedded cover, reports every failure and deduplicates after restart', async ({ page }) => {
  const wav = taggedWav(await readFile(audioPath), await readFile(path.resolve('assets/icon.png')));
  await page.goto('/library?filter=tracks');
  await importFiles(page, [{ name: '普通文件名.wav', mimeType: 'audio/wav', buffer: wav }, { name: '空文件.wav', mimeType: 'audio/wav', buffer: Buffer.alloc(0) }, { name: '伪装文件.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('<html>wrong</html>') }]);
  await expect(page.getByText('新增 1', { exact: true })).toBeVisible(); await expect(page.getByText('失败 2', { exact: true })).toBeVisible();
  await expect(page.getByText('空文件.wav', { exact: true })).toBeVisible(); await expect(page.getByText('伪装文件.mp3', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '完成导入', exact: true }).click();
  await expect(page.getByRole('button', { name: '播放 夜色里的海', exact: true })).toBeVisible();
  const record = (await stored(page)).records.find((r: any) => r.data.title === '夜色里的海');
  expect(record.data.artist).toBe('本地艺术家'); expect(record.data.album).toBe('离线收藏'); expect(record.data.duration).toBe(48); expect(record.data.cover).toMatch(/^data:image\/jpeg;base64,/);
  await page.reload(); await importFiles(page, [{ name: '改了文件名.wav', mimeType: 'audio/wav', buffer: wav }]);
  await expect(page.getByText('重复 1', { exact: true })).toBeVisible(); await page.getByRole('button', { name: '完成导入', exact: true }).click();
  await expect(page.getByRole('button', { name: '播放 夜色里的海', exact: true })).toHaveCount(1);
  expect(await hasBlob(page, record.data.id)).toBe(true);
});

test('failed downloads retry, play fully offline, and cache cleanup preserves imports and original files', async ({ page }) => {
  const bytes = await readFile(audioPath), originalHash = createHash('sha256').update(bytes).digest('hex');
  await seed(page, [remote('a')]); let requests = 0;
  await page.route('http://127.0.0.1:8788/audio', route => { requests++; return requests === 1 ? route.fulfill({ status: 503, body: 'offline' }) : route.fulfill({ contentType: 'audio/wav', body: bytes }); });
  await page.goto('/library?filter=tracks'); await importFiles(page, [{ name: '保留的本地音乐.wav', mimeType: 'audio/wav', buffer: bytes }]); await page.getByRole('button', { name: '完成导入', exact: true }).click();
  const localId = (await stored(page)).records.find((r: any) => r.data.source === 'local').data.id;
  await saveOffline(page, remote('a').title); await expect(page.getByRole('alert')).toContainText('503');
  expect(await hasBlob(page, 'a')).toBe(false); await page.getByRole('button', { name: '重试下载', exact: true }).click();
  await expect(page.getByTestId('download-a')).toContainText('已完成'); expect(requests).toBe(2); expect(await hasBlob(page, 'a')).toBe(true);
  await page.getByRole('button', { name: '关闭离线管理', exact: true }).click();
  await page.context().setOffline(true); await page.getByRole('button', { name: `播放 ${remote('a').title}`, exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__offlineAudios.at(-1).currentTime)).toBeGreaterThan(.2);
  await page.getByTestId('player-bar').getByRole('button', { name: '暂停播放', exact: true }).click();
  await page.getByRole('button', { name: `打开播放器，${remote('a').title}`, exact: true }).click(); await page.getByRole('button', { name: '查看播放信息', exact: true }).click(); await expect(page.getByTestId('playing-source')).toHaveText('来源：离线副本 · 音频直链'); await page.getByRole('button', { name: '关闭', exact: true }).click();
  await page.getByRole('button', { name: '关闭播放器', exact: true }).click(); await page.context().setOffline(false);
  await page.getByRole('button', { name: '本机文件', exact: true }).click(); await page.getByRole('button', { name: '清理下载缓存', exact: true }).click();
  await expect(page.getByText(/将清理 1 份下载副本、0 份导入副本/)).toBeVisible(); await page.getByRole('button', { name: '确认清理副本', exact: true }).click();
  await expect(page.getByRole('button', { name: '确认清理副本', exact: true })).toHaveCount(0);
  expect(await hasBlob(page, 'a')).toBe(false); expect(await hasBlob(page, localId)).toBe(true);
  expect(createHash('sha256').update(await readFile(audioPath)).digest('hex')).toBe(originalHash);
  await page.getByRole('button', { name: '关闭离线管理', exact: true }).click();
  await expect(page.getByRole('button', { name: `播放 ${remote('a').title}`, exact: true })).toBeVisible();
});

test('pausing blocks late responses, later jobs proceed, and restart leaves incomplete downloads paused', async ({ page }) => {
  await seed(page, [remote('slow'), remote('fast')]); const bytes = await readFile(audioPath); let slowRelease: (() => Promise<void>) | undefined, slowRequests = 0;
  await page.route('http://127.0.0.1:8788/audio', async route => { if (route.request().postDataJSON().url.includes('/slow.wav') && ++slowRequests === 1) { await new Promise<void>(resolve => { slowRelease = async () => { await route.fulfill({ contentType: 'audio/wav', body: bytes }).catch(() => {}); resolve(); }; }); } else await route.fulfill({ contentType: 'audio/wav', body: bytes }); });
  await page.goto('/library?filter=tracks'); await saveOffline(page, remote('slow').title); await expect.poll(() => !!slowRelease).toBe(true);
  await page.getByRole('button', { name: `暂停下载 ${remote('slow').title}`, exact: true }).click(); await expect(page.getByTestId('download-slow')).toContainText('已暂停');
  await page.getByRole('button', { name: '关闭离线管理', exact: true }).click(); await saveOffline(page, remote('fast').title);
  await expect(page.getByTestId('download-fast')).toContainText('已完成'); await slowRelease!(); expect(await hasBlob(page, 'slow')).toBe(false);
  await page.reload(); await page.getByRole('tab', { name: '设置', exact: true }).click(); await page.getByRole('button', { name: '下载队列', exact: true }).click();
  await expect(page.getByTestId('download-slow')).toContainText('已暂停'); expect(slowRequests).toBe(1);
  await page.getByTestId('download-slow').getByRole('button', { name: '继续下载', exact: true }).click(); await expect(page.getByTestId('download-slow')).toContainText('已完成'); expect(slowRequests).toBe(2);
});

test('a platform download retains its source snapshot and plays without an enabled source', async ({ page }) => {
  const t = { id: 'catalog:kw:9', title: '可离线的平台音频', artist: '音心乐', album: '', duration: 48, cover: 'coast', source: 'custom', platform: 'kw', musicInfo: { songmid: '9' } };
  await seed(page, [t]); let resolutions = 0;
  await page.route('http://127.0.0.1:8788/request', async route => {
    if (route.request().postDataJSON().url !== 'https://source.example.test/resolve') return route.fulfill({ status: 404 });
    resolutions++;
    await route.fulfill({ json: { statusCode: 200, headers: {}, body: JSON.stringify({ url: 'https://audio.example.test/platform.wav?temporary=not-persisted' }) } });
  });
  await page.route('http://127.0.0.1:8788/audio', route => route.fulfill({ contentType: 'audio/wav', path: audioPath }));
  await page.goto('/settings'); const picker = page.waitForEvent('filechooser'); await page.getByRole('button', { name: '导入 .js 音源', exact: true }).click();
  await (await picker).setFiles({ name: 'offline-test.js', mimeType: 'application/javascript', buffer: Buffer.from(`/** @name 离线验证音源 */\nlx.on('request',()=>new Promise((resolve,reject)=>lx.request('https://source.example.test/resolve',{},(e,r)=>e?reject(e):resolve(r.body.url))));lx.send('inited',{sources:{kw:{type:'music',actions:['musicUrl'],qualitys:['320k']}}});`) });
  await expect(page.getByText('初始化成功', { exact: true })).toBeVisible(); await page.getByRole('tab', { name: '音乐库', exact: true }).click(); await page.getByRole('button', { name: '添加到音乐库', exact: true }).click(); await page.getByRole('button', { name: '管理全部音乐', exact: true }).click(); await saveOffline(page, t.title);
  await expect(page.getByTestId(`download-${t.id}`)).toContainText('已完成'); expect(resolutions).toBe(1);
  expect(await page.evaluate(() => localStorage.getItem('yinxinle.downloads.v1'))).not.toContain('temporary=');
  await page.getByRole('button', { name: '关闭离线管理', exact: true }).click(); await page.getByRole('tab', { name: '设置', exact: true }).click(); await page.getByRole('button', { name: '停用', exact: true }).click();
  await page.reload(); await page.context().setOffline(true); await page.getByRole('tab', { name: '音乐库', exact: true }).click(); await page.getByRole('button', { name: '添加到音乐库', exact: true }).click(); await page.getByRole('button', { name: '管理全部音乐', exact: true }).click(); await page.getByRole('button', { name: `播放 ${t.title}`, exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__offlineAudios.at(-1).currentTime)).toBeGreaterThan(.2); expect(resolutions).toBe(1);
  await page.getByTestId('player-bar').getByRole('button', { name: '暂停播放', exact: true }).click(); await page.context().setOffline(false);
});

test('missing local copies restore by content hash, legacy blobs stay usable, and large-text file management fits all layouts', async ({ page }) => {
  const bytes = await readFile(audioPath), id = `local-${createHash('sha256').update(bytes).digest('hex')}`;
  await seed(page, [{ ...remote('local-old'), source: 'local', url: undefined, title: '旧版导入的音乐' }, { ...remote(id), source: 'local', url: undefined, title: '等你恢复的音乐' }]);
  await page.addInitScript(() => localStorage.setItem('yinxinle.appearance.v1', JSON.stringify({ version: 1, theme: 'dark', textSize: 'larger' })));
  await page.goto('/library?filter=tracks');
  await installLegacyBlob(page, 'local-old', bytes);
  await page.reload(); await page.getByRole('button', { name: '本机文件', exact: true }).click();
  await expect(page.getByTestId(`offline-file-${id}`)).toContainText('文件缺失'); await expect(page.getByTestId('offline-file-local-old')).toContainText('导入副本');
  for (const viewport of [{ width: 375, height: 667 }, { width: 844, height: 390 }, { width: 834, height: 1194 }, { width: 1440, height: 1000 }]) { await page.setViewportSize(viewport); await expect(page.getByRole('button', { name: '关闭离线管理', exact: true })).toBeInViewport(); await expect(page.getByRole('tab', { name: '本机文件', exact: true })).toBeInViewport(); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); }
  const picker = page.waitForEvent('filechooser'); await page.getByTestId(`offline-file-${id}`).getByRole('button', { name: '重新导入', exact: true }).click(); await (await picker).setFiles({ name: '恢复文件.wav', mimeType: 'audio/wav', buffer: bytes });
  await expect(page.getByText('恢复副本 1', { exact: true })).toBeVisible(); await page.getByRole('button', { name: '完成导入', exact: true }).click();
  await expect(page.getByRole('button', { name: '播放 等你恢复的音乐', exact: true })).toBeVisible(); expect(await hasBlob(page, id)).toBe(true); expect(await hasBlob(page, 'local-old')).toBe(true);
});
test('existing imported copies refresh tags and cover without duplicating or changing the stored audio', async ({ page }) => {
  const id = 'local-legacy-tags', bytes = taggedWav(await readFile(audioPath), await readFile(path.resolve('assets/icon.png')));
  await seed(page, [{ ...remote(id), source: 'local', url: undefined, title: '旧文件名', artist: '本地音乐', album: '导入的音乐', duration: 0 }]);
  await page.goto('/library?filter=tracks'); await installLegacyBlob(page, id, bytes); await page.reload();
  await page.getByRole('button', { name: '本机文件', exact: true }).click();
  const row = page.getByTestId(`offline-file-${id}`); await row.getByRole('button', { name: '读取歌曲标签', exact: true }).click();
  await expect(row).toContainText('歌曲标签已更新');
  const records = (await stored(page)).records.filter((r: any) => r.kind === 'track' && r.data.id === id);
  expect(records).toHaveLength(1); expect(records[0].data.title).toBe('夜色里的海'); expect(records[0].data.artist).toBe('本地艺术家'); expect(records[0].data.album).toBe('离线收藏'); expect(records[0].data.duration).toBe(48); expect(records[0].data.cover).toMatch(/^data:image\/jpeg;base64,/);
  expect(await hasBlob(page, id)).toBe(true);
});
test('an unreadable local file index preserves data and does not block online playback', async ({ page }) => {
  const track = remote('recover'); await seed(page, [track]);
  await page.addInitScript(() => localStorage.setItem('yinxinle.audio-files.v1', '{broken'));
  await page.route(track.url, route => route.fulfill({ path: audioPath, contentType: 'audio/wav' }));
  await page.goto('/library?filter=tracks'); await page.getByRole('button', { name: `播放 ${track.title}`, exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__offlineAudios.at(-1).currentTime)).toBeGreaterThan(.2);
  await page.getByTestId('player-bar').getByRole('button', { name: '暂停播放', exact: true }).click();
  await page.getByRole('button', { name: '本机文件', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('原文件已保留');
  expect(await page.evaluate(() => localStorage.getItem('yinxinle.audio-files.v1'))).toBe('{broken');
});
