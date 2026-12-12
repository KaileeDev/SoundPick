import { chromium } from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Fresh test browser, live public playlists, production UI; no user library or source is changed.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const folder = path.join(root, 'docs/screenshots/soundpick-preview');
await fs.mkdir(folder, { recursive: true });
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 430, height: 932 }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
  const picturesReady = () => page.evaluate(async () => {
    await Promise.all(Array.from(document.images).filter(i => i.getBoundingClientRect().bottom > 0 && i.getBoundingClientRect().top < innerHeight).map(i => i.decode().catch(() => {})));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  const capture = async name => { await picturesReady(); await page.screenshot({ path: path.join(folder, `online-${name}-live-2026-11-09.png`) }); };
  await page.goto('http://localhost:8081');
  const home = page.getByTestId('music-home');
  const align = async category => {
    const shelf = page.getByTestId(`online-shelf-${category}-hot`);
    await shelf.scrollIntoViewIfNeeded();
    await shelf.getByRole('button', { name: /^打开在线歌单 / }).first().waitFor({ state: 'visible', timeout: 40_000 });
    await home.evaluate((element, category) => {
      const shelf = element.querySelector(`[data-testid="online-shelf-${category}-hot"]`);
      element.scrollTop += shelf.getBoundingClientRect().top - element.getBoundingClientRect().top - 64;
    }, category);
    return shelf;
  };
  await align('全部');
  await page.getByTestId('online-shelf-流行-hot').getByRole('button', { name: /^打开在线歌单 / }).first().waitFor({ state: 'visible', timeout: 40_000 });
  await capture('home');
  await align('放松');
  await page.getByTestId('online-shelf-华语-hot').getByRole('button', { name: /^打开在线歌单 / }).first().waitFor({ state: 'visible', timeout: 40_000 });
  await capture('relax');
  await page.getByTestId('online-shelf-放松-hot').getByRole('button', { name: /^打开在线歌单 / }).first().click();
  await page.waitForFunction(() => Array.from(document.querySelectorAll('button')).some(button => button.getAttribute('aria-label') === '播放在线歌单' && !button.disabled), null, { timeout: 40_000 });
  await page.waitForTimeout(2500);
  await capture('detail');
  console.log((await page.getByTestId('online-playlist-detail').innerText()).slice(0, 800));
  await page.goto('http://localhost:8081/playlists?category=华语&order=hot');
  await page.getByRole('button', { name: /^打开在线歌单 / }).first().waitFor({ state: 'visible', timeout: 40_000 });
  await capture('catalog');
  await page.setViewportSize({ width: 1194, height: 834 });
  await capture('tablet');
  console.log('Live preview overflow:', await page.evaluate(() => document.documentElement.scrollWidth > innerWidth));
} finally { await browser.close(); }
