import { expect, Page, test } from '@playwright/test';
import path from 'node:path';

async function addArtist(page: Page, name: string, picture = false, catalog = false) {
  await page.getByRole('button', { name: '编辑个人资料和头像', exact: true }).click();
  await page.getByRole('button', { name: '添加歌手', exact: true }).click();
  await page.getByRole('textbox', { name: '歌手名字', exact: true }).fill(name);
  if (catalog) {
    await page.getByRole('button', { name: '查找歌手', exact: true }).click();
    await page.getByRole('button', { name: `选择搜索到的歌手 ${name}`, exact: true }).click();
  }
  if (picture) {
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: '添加歌手图片', exact: true }).click();
    await (await chooser).setFiles(path.resolve('assets/covers/forest.jpg'));
  }
  await page.getByRole('button', { name: '添加艺人', exact: true }).click();
  await expect(page.getByRole('button', { name: `打开 ${name}`, exact: true })).toBeVisible();
}

test('profile photos and addable artists persist, with real library filtering, searching and view preferences', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto('/');
  await expect(page.getByRole('tab')).toHaveText(['主页', '搜索', '音乐库', '设置']);
  await expect.poll(async () => (await page.getByRole('button', { name: /^开始收听 / }).first().boundingBox())?.x).toBeGreaterThanOrEqual(16);
  await page.getByRole('button', { name: '编辑个人资料和头像', exact: true }).click();
  await page.getByRole('textbox', { name: '昵称', exact: true }).fill('试听听众');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '更换头像图片', exact: true }).click();
  await (await chooser).setFiles(path.resolve('assets/covers/coast.jpg'));
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await addArtist(page, '张国荣', true);
  await page.reload();
  await expect(page.getByRole('button', { name: '打开 张国荣', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('soundpick.music-profile.v1') || '{}').avatar?.startsWith('data:image/jpeg;base64,'))).toBe(true);
  await page.getByRole('tab', { name: '音乐库', exact: true }).click();
  const hub = page.getByTestId('library-hub');
  await expect(hub.getByRole('button', { name: '打开艺人 张国荣', exact: true })).toBeVisible();
  await hub.getByRole('button', { name: '打开艺人 张国荣', exact: true }).click();
  await expect(page.getByRole('heading', { name: '张国荣', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '返回音乐库', exact: true }).click();
  await hub.getByRole('button', { name: '艺人', exact: true }).click();
  await expect(hub.getByRole('button', { name: /已点赞的歌曲/ })).toHaveCount(0);
  await hub.getByRole('button', { name: '切换为网格视图', exact: true }).click();
  await page.reload();
  await expect(hub.getByRole('button', { name: '切换为列表视图', exact: true })).toBeVisible();
  await hub.getByRole('button', { name: '搜索音乐库', exact: true }).click();
  await hub.getByRole('textbox', { name: '搜索音乐库内容', exact: true }).fill('不存在的艺人');
  await expect(hub.getByText('没有找到匹配内容', { exact: true })).toBeVisible();
  await hub.getByRole('button', { name: '关闭音乐库搜索', exact: true }).click();
  await hub.getByRole('button', { name: /音乐库排序，当前/ }).click();
  await page.getByRole('button', { name: '名称', exact: true }).click();
  await expect(hub.getByRole('button', { name: '音乐库排序，当前名称', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: '搜索', exact: true }).click();
  await expect(page.getByRole('textbox', { name: '搜索音乐', exact: true })).toBeVisible();
  await expect(page.getByTestId('music-home')).toHaveCount(0);
  await expect(page.getByText('发现新内容', { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('personal mixes use followed artists, play songs, save playlists and keep recent covers circular', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.route('http://127.0.0.1:8788/request', async route => {
    const body = { status: 1, data: { total: 3, lists: [1, 2, 3].map(id => ({ Audioid: id, FileHash: String(id).padStart(32, '0'), OriSongName: `为你推荐 ${id}`, SingerName: '张国荣', AlbumName: '推荐专辑', Duration: 48, Image: 'https://imge.kugou.com/stdmusic/400/mix-cover.jpg' })) } };
    await route.fulfill({ json: { statusCode: 200, headers: {}, body: JSON.stringify(body) } });
  });
  await page.route('https://audio.example.test/mix.wav', route => route.fulfill({ path: path.resolve('assets/audio/coast.wav'), contentType: 'audio/wav' }));
  await page.route('https://imge.kugou.com/**', route => route.fulfill({ path: path.resolve('assets/covers/coast.jpg'), contentType: 'image/jpeg' }));
  await page.goto('/settings');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '导入 .js 音源', exact: true }).click();
  await (await chooser).setFiles({ name: 'mix.js', mimeType: 'application/javascript', buffer: Buffer.from(`/** @name 推荐验证 */\nlx.on('request',async()=> 'https://audio.example.test/mix.wav');lx.send('inited',{sources:{kg:{type:'music',actions:['musicUrl'],qualitys:['128k']}}});`) });
  await expect(page.getByText('初始化成功', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: '主页', exact: true }).click();
  await addArtist(page, '张国荣', false, true);
  await page.getByRole('button', { name: '打造专属推荐歌单', exact: true }).click();
  await expect(page.getByRole('button', { name: '开始收听 为你推荐 1', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '开始收听 海风来信', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '开始收听 为你推荐 1', exact: true }).click();
  await expect(page.getByTestId('player-bar').getByRole('button', { name: '暂停播放', exact: true })).toBeVisible();
  const recent = page.getByRole('button', { name: '最近播放 推荐专辑', exact: true });
  await expect(recent).toBeVisible();
  const round = recent.getByLabel('推荐专辑', { exact: true });
  expect(await round.evaluate(el => parseFloat(getComputedStyle(el).borderRadius) * 2 === el.getBoundingClientRect().width)).toBe(true);
  await page.getByRole('button', { name: '专属推荐歌单选项', exact: true }).click();
  await page.getByRole('button', { name: '保存到音乐库', exact: true }).click();
  await expect(page.getByRole('heading', { name: /^为你打造 · / })).toBeVisible();
  await page.getByRole('tab', { name: '音乐库', exact: true }).click();
  await expect(page.getByTestId('library-hub').getByRole('button', { name: /^打开歌单 为你打造/ })).toBeVisible();
  await page.getByTestId('player-bar').getByRole('button', { name: '暂停播放', exact: true }).click();
});

test('the reference navigation stays at the bottom on phones and tablets without overflow', async ({ page }) => {
  await page.goto('/');
  for (const viewport of [{ width: 375, height: 667 }, { width: 844, height: 390 }, { width: 834, height: 1194 }, { width: 1194, height: 834 }]) {
    await page.setViewportSize(viewport);
    for (const name of ['主页', '搜索', '音乐库', '设置']) {
      const tab = page.getByRole('tab', { name, exact: true });
      await tab.click();
      await expect(tab).toBeInViewport();
      const bounds = await tab.boundingBox();
      expect(bounds!.y).toBeGreaterThan(viewport.height * .65);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
  }
});
