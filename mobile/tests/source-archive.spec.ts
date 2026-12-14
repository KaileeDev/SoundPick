import { test, expect } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';

test('ZIP keeps the enabled script, skips duplicates and persists beyond ten', async ({ page }) => {
  await page.goto('/settings');
  const choose = async (button: string, name: string, buffer: Buffer) => {
    const picker = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: button, exact: true }).click();
    await (await picker).setFiles({ name, mimeType: 'application/octet-stream', buffer });
  };
  const active = '/** @name 原音源 */\nconst {send,on,EVENT_NAMES}=globalThis.lx;on(EVENT_NAMES.request,()=>Promise.reject(Error("fixture")));send(EVENT_NAMES.inited,{sources:{kw:{type:"music",actions:["musicUrl"],qualitys:["128k"]}}});';
  await choose('导入 .js 音源', 'old.js', Buffer.from(active));
  await expect(page.getByText('初始化成功', { exact: true })).toBeVisible();
  const batch = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i + '.js', strToU8('/** @name 新音源' + i + ' */\nthrow Error("inactive")')]));
  const zip = Buffer.from(zipSync({ ...batch, 'copy.js': batch['0.js'], 'previous.js': strToU8('/** @name 原音源 */\nthrow Error("old")') }));
  await choose('导入 ZIP', 'sources.zip', zip);
  await expect(page.getByText(/新增 12 个，跳过重复 2 个/)).toBeVisible();
  await page.reload();
  await expect(page.getByText(/已保存 13 \/ 50/)).toBeVisible();
  await expect(page.getByText('初始化成功', { exact: true })).toBeVisible();
  await choose('导入 ZIP', 'sources.zip', zip);
  await expect(page.getByText(/新增 0 个，跳过重复 14 个/)).toBeVisible();
});
