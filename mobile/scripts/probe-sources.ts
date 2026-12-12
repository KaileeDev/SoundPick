// Opt-in: runs downloaded scripts in the app's isolated WebWorker, with no personal data.
import { chromium, expect } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
const allNames = ['huanyin', 'fish', 'helloworld', 'jiexiang'];
const names = process.argv.length > 2 ? process.argv.slice(2) : allNames;
if (names.some(name => !allNames.includes(name))) throw new Error('Unknown source name');
const platforms = ['酷我', '酷狗', 'QQ 音乐', '网易云音乐', '咪咕'];
const browser = await chromium.launch({ headless: true });
const out = path.resolve('../docs/source-probe-results.json');
const report: any[] = names.length === allNames.length ? [] : JSON.parse(await readFile(out, 'utf8').catch(() => '{"results":[]}')).results.filter((item: any) => !names.includes(item.file.replace(/\.js$/, '')));
try {
 for (const name of names) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const item: any = { file: `${name}.js`, checkedAt: new Date().toISOString(), initialized: false, platforms: [] };
  try {
   await page.goto('http://localhost:8081/settings');
   const picker = page.waitForEvent('filechooser');
   await page.getByRole('button', { name: '导入 .js 音源', exact: true }).click();
   await (await picker).setFiles({ name: `${name}.js`, mimeType: 'application/javascript', buffer: await readFile(path.resolve(`../音源/${name}.js`)) });
   await expect(page.getByText('初始化成功', { exact: true })).toBeVisible({ timeout: 30000 }); item.initialized = true;
   await page.getByRole('button', { name: '去搜索音乐', exact: true }).click();
   await page.getByRole('textbox', { name: '搜索音乐、歌手、歌单', exact: true }).fill('月亮');
   await expect(page.getByRole('button', { name: /^(酷我|酷狗|QQ 音乐|网易云音乐|咪咕)$/ }).first()).toBeVisible();
   for (const platform of platforms) {
    const button = page.getByRole('button', { name: platform, exact: true });
    if (!await button.count()) continue;
    const result: any = { platform, search: false, resolved: false, played: false };
    try {
     await button.click(); await page.getByRole('textbox', { name: '搜索音乐、歌手、歌单', exact: true }).fill('月亮');
     const track = page.getByRole('button', { name: /^播放 / }).first();
     await expect(track).toBeVisible({ timeout: 30000 }); result.search = true;
     result.song = (await track.getAttribute('aria-label'))?.replace(/^播放 /, '');
     const before = Date.now(); await track.click();
     await expect.poll(() => page.evaluate(since => JSON.parse(localStorage.getItem('yinxinle.source-checks.v1') || '[]').some((c: any) => c.at >= since && c.stage === 'playback'), before), { timeout: 85000, intervals: [500, 1000] }).toBe(true);
     const checks = await page.evaluate(since => JSON.parse(localStorage.getItem('yinxinle.source-checks.v1') || '[]').filter((c: any) => c.at >= since), before);
     result.resolved = checks.some((c: any) => c.stage === 'resolve' && c.ok); result.played = checks.some((c: any) => c.stage === 'playback' && c.ok); result.diagnostics = checks;
     const pause = page.getByRole('button', { name: '暂停播放', exact: true }); if (await pause.count()) await pause.click();
    } catch (error) { result.error = String(error).split('\n')[0].slice(0, 300); result.alerts = await page.getByRole('alert').allTextContents(); }
    item.platforms.push(result); console.log(name, platform, result.search, result.resolved, result.played);
    if (await page.getByText('先连接你的音乐源', { exact: true }).count()) {
     await page.getByRole('tab', { name: '设置', exact: true }).click();
     const retry = page.getByRole('button', { name: '重试', exact: true }); if (await retry.count()) await retry.click();
     await expect(page.getByText('初始化成功', { exact: true })).toBeVisible({ timeout: 30000 });
     await page.getByRole('button', { name: '去搜索音乐', exact: true }).click();
    }
   }
  } catch (error) { item.error = String(error).split('\n')[0].slice(0, 300); item.alerts = await page.getByRole('alert').allTextContents().catch(() => []); }
  finally { report.push(item); await writeFile(out, JSON.stringify({ checkedAt: new Date().toISOString(), environment: 'Isolated Chromium + app WebWorker + localhost HTTP bridge; first public search result per supported platform', results: report }, null, 2)); await context.close(); }
 }
} finally { await browser.close(); }
console.log('Saved', out);
