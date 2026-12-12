/** From mobile: node scripts/check-playback-export.mjs /path/to/expo-web-export
 * Uses an isolated Chromium context and local files only. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '@playwright/test';

const root = path.resolve(process.argv[2] ?? 'dist');
const index = path.join(root, 'index.html');
await readFile(index);
const audio = await readFile(new URL('../assets/audio/coast.wav', import.meta.url));
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const button = name => page.getByRole('button', { name, exact: true });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === 'https://audio.example.test') {
      const start = Number(route.request().headers().range?.match(/bytes=(\d+)/)?.[1] ?? 0);
      return route.fulfill({ status: 206, body: audio.subarray(start), contentType: 'audio/wav',
        headers: { 'Accept-Ranges': 'bytes', 'Content-Range': 'bytes ' + start + '-' + (audio.length - 1) + '/' + audio.length } });
    }
    if (url.origin !== 'https://player.example.test') return route.abort();
    const asset = path.resolve(root, '.' + decodeURIComponent(url.pathname));
    if (!asset.startsWith(root + path.sep)) return route.abort();
    return route.fulfill({ path: route.request().isNavigationRequest() ? index : asset });
  });
  await page.addInitScript(() => {
    if (localStorage.getItem('yinxinle.library.v1')) return;
    const tracks = Array.from({ length: 10000 }, (_, i) => ({
      id: 'qa' + i, title: '曲目 ' + i, artist: '拾音', source: 'url', duration: 48,
      cover: 'coast', album: '测试', url: 'https://audio.example.test/' + i + '.wav',
    }));
    localStorage.setItem('yinxinle.library.v1', JSON.stringify({ version: 2, history: [],
      records: tracks.map(data => ({ kind: 'track', id: 'track:' + data.id, updatedAt: 1, deleted: false, data })) }));
    localStorage.setItem('yinxinle.player.v1', JSON.stringify({ version: 1, currentId: 'qa9998',
      queueIds: tracks.map(t => t.id), position: 12, mode: 'order', volume: .5, historyIds: [], updatedAt: 1 }));
  });
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('yinxinle.player.v1')));
  const url = 'https://player.example.test/settings';
  await page.goto(url);
  await button('打开播放器，曲目 9998').click();
  assert.equal((await read()).position, 12);
  await button('开始播放').click();
  await button('暂停播放').waitFor();
  await button('下一首').click();
  await page.getByRole('heading', { name: '曲目 9999', exact: true }).waitFor();
  await button('暂停播放').waitFor();
  const elapsed = page.getByTestId('full-player').getByTestId('elapsed-time');
  await page.waitForFunction(() => /^0:0[2-9]|^0:[1-4]/.test(document.querySelector('[data-testid="full-player"] [data-testid="elapsed-time"]')?.textContent ?? ''));
  await button('暂停播放').click();
  await button('开始播放').waitFor();
  const snapshot = await read();
  assert.equal(snapshot.queueIds.length, 10000);
  assert.ok(snapshot.position >= 1.9);
  assert.equal(snapshot.currentId, 'qa9999');
  assert.ok(snapshot.queueIds.every((id, i) => id === 'qa' + i));
  const before = await elapsed.textContent();
  await page.goto(url);
  await button('打开播放器，曲目 9999').click();
  await button('开始播放').waitFor();
  const restored = await read();
  assert.deepEqual(restored.queueIds, snapshot.queueIds);
  assert.equal(restored.currentId, snapshot.currentId);
  assert.equal(restored.position, snapshot.position);
  assert.equal(await elapsed.textContent(), before);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('yinxinle.library.v1')).records.length), 10000);
  await button('开始播放').click();
  await button('暂停播放').waitFor();
  await button('下一首').click();
  await page.getByRole('heading', { name: '曲目 0', exact: true }).waitFor();
  await button('暂停播放').waitFor();
  await button('暂停播放').click();
  assert.equal((await read()).currentId, 'qa0');
  assert.deepEqual(errors, []);
  console.log('PASS', restored.queueIds.length, 'tracks, paused and restored at', restored.position, 'seconds, wrapped to first song');
} finally {
  await browser.close();
}
