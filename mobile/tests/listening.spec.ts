import { expect, test, type Page } from '@playwright/test';
import { openCurrentPlayer } from './navigation';
import { readFile } from 'node:fs/promises';

declare global { interface Window { listeningAudio: HTMLAudioElement[]; visualTimers(): number[] } }
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const state = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('yinxinle.player.v1') || '{}'));
const clock = (page: Page) => page.evaluate(() => window.listeningAudio.at(-1)?.currentTime ?? -1);
const playingCount = (page: Page) => page.evaluate(() => window.listeningAudio.filter(a => !a.paused).length);
const finish = async (page: Page) => {
  await expect.poll(() => playingCount(page)).toBe(1);
  await page.evaluate(() => { const audio = window.listeningAudio.at(-1)!; audio.currentTime = audio.duration - .24; });
};

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    window.listeningAudio = [];
    window.Audio = class extends window.Audio {
      constructor(src?: string) { super(src); window.listeningAudio.push(this); }
    };
  });
});

test('time mix uses complete device audio and stops after the last song without wrapping', async ({ page }) => {
  await page.goto('/');
  await button(page, '听一刻，按时间选歌').click();
  await expect(page.getByTestId('mix-duration')).toHaveText('3 首 · 2:24');
  await button(page, '换一组').click();
  await button(page, '按顺序播放这组').click();
  await expect.poll(() => (state(page).then(s => s.queueIds.length))).toBe(3);
  const ids = (await state(page)).queueIds;
  expect(new Set(ids).size).toBe(3);
  for (const id of ids) {
    await expect.poll(async () => (await state(page)).lastPlayedId).toBe(id);
    await finish(page);
  }
  await expect.poll(() => playingCount(page)).toBe(0);
  await expect.poll(async () => (await state(page)).position).toBe(0);
  expect((await state(page)).currentId).toBe(ids[2]);
  await page.reload();
  await openCurrentPlayer(page);
  await expect(button(page, '开始播放')).toBeVisible();
  expect((await state(page)).queueIds).toEqual(ids);
});

test('lyric hold repeats an actual line with offset and exits cleanly on skip', async ({ page }) => {
  await page.goto('/?player=lyrics');
  const choose = page.waitForEvent('filechooser');
  await button(page, '导入 LRC').click();
  await (await choose).setFiles({ name: 'line.lrc', mimeType: 'text/plain', buffer: Buffer.from('[00:00]引子\n[00:02]<00:02>雨<00:02.7>声\n[00:02]Rain\n[00:03.6]尾声') });
  const line = page.getByTestId('lyric-line-1');
  await expect(line).toContainText('Rain');
  await button(page, '歌词设置').click();
  await button(page, '延后 0.5 秒').click();
  await page.getByRole('radio', { name: '歌词字号 115%' }).click();
  await button(page, '隐藏同时间的译文与副行').click();
  await button(page, '关闭').click();
  await expect(line).not.toContainText('Rain');
  await line.click({ delay: 700 });
  await expect(button(page, '退出复听')).toBeVisible();
  await expect.poll(() => clock(page)).toBeGreaterThan(3.35);
  await expect(page.getByTestId('active-word')).toHaveText('声');
  await expect.poll(() => clock(page), { intervals: [100] }).toBeLessThan(3.1);
  expect(await clock(page)).toBeGreaterThanOrEqual(2.49);
  await button(page, '下一首').click();
  await expect(button(page, '退出复听')).toHaveCount(0);
  await expect.poll(() => playingCount(page)).toBe(1);
  await page.reload();
  await openCurrentPlayer(page);
  await page.getByRole('tab', { name: '播放器歌词' }).click();
  await button(page, '歌词设置').click();
  await expect(page.getByRole('radio', { name: '歌词字号 115%' })).toBeChecked();
  await expect(button(page, '显示同时间的译文与副行')).toBeVisible();
});

test('manual segment and end-of-song sleep take precedence over single repeat', async ({ page }) => {
  await page.goto('/'); await openCurrentPlayer(page);
  await button(page, '播放模式：顺序循环').click();
  await button(page, '播放模式：随机播放').click();
  await button(page, '片段复听').click();
  await button(page, '开始复听').click();
  await expect(button(page, '退出复听')).toBeVisible();
  await expect.poll(() => clock(page)).toBeGreaterThan(.3);
  await page.evaluate(() => { window.listeningAudio.at(-1)!.currentTime = 9.85; });
  await expect.poll(() => clock(page)).toBeLessThan(2);
  await button(page, '定时关闭').click();
  await button(page, '听完当前歌曲').click();
  await expect(button(page, '退出复听')).toHaveCount(0);
  await expect(button(page, '取消定时关闭')).toBeVisible();
  await finish(page);
  await expect(button(page, '开始播放')).toBeVisible();
  await expect(button(page, '取消定时关闭')).toHaveCount(0);
  await expect.poll(async () => (await state(page)).position).toBe(0);
  expect((await state(page)).currentId).toBe('demo-coast');
  await button(page, '开始播放').click();
  await expect.poll(() => clock(page)).toBeGreaterThan(.2);
  expect(await clock(page)).toBeLessThan(3);
});

test('100 rapid skips use the latest intent, with one advancing audio and a stable queue', async ({ page }) => {
  await page.goto('/'); await openCurrentPlayer(page);
  const before = await state(page);
  await button(page, '下一首').evaluate(async el => {
    for (let i = 0; i < 100; i++) {
      (el as HTMLElement).click();
      if (i % 5 === 4) await new Promise(resolve => setTimeout(resolve, 16));
    }
  });
  const last = before.queueIds[100 % before.queueIds.length];
  await expect.poll(async () => (await state(page)).lastPlayedId).toBe(last);
  await expect.poll(() => clock(page)).toBeGreaterThan(.35);
  expect(await playingCount(page)).toBe(1);
  expect((await state(page)).queueIds).toEqual(before.queueIds);
  await button(page, '暂停播放').click();
  await expect.poll(() => playingCount(page)).toBe(0);
});

test('drag preview and a seek during a slow load apply only the latest position', async ({ page }) => {
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  await page.route('https://audio.example.test/hold.wav', async route => {
    await hold;
    const bytes = await readFile('assets/audio/coast.wav');
    const start = Number(route.request().headers().range?.match(/bytes=(\d+)/)?.[1] || 0);
    await route.fulfill({ status: 206, contentType: 'audio/wav', body: bytes.subarray(start),
      headers: { 'Accept-Ranges': 'bytes', 'Content-Range': 'bytes ' + start + '-' + (bytes.length - 1) + '/' + bytes.length } });
  });
  await page.addInitScript(() => {
    const data = { id: 'held', source: 'url', title: '延迟音频', url: 'https://audio.example.test/hold.wav', album: '', artist: '测试', cover: 'coast', duration: 48 };
    localStorage.setItem('yinxinle.library.v1', JSON.stringify({ version: 2, history: [], records: [{ id: 'track:held', data, updatedAt: 1, kind: 'track', deleted: false }] }));
  });
  await page.goto('/library?filter=tracks'); await button(page, '播放 延迟音频').click();
  await button(page, '打开播放器，延迟音频').click();
  const seek = page.getByRole('slider', { name: '播放进度' }), box = (await seek.boundingBox())!;
  await seek.click({ position: { x: box.width * .2, y: 16 } });
  await page.mouse.move(box.x + box.width * .2, box.y + 16);
  await page.mouse.down(); await page.mouse.move(box.x + box.width / 2, box.y + 16, { steps: 5 });
  await expect(page.getByTestId('elapsed-time')).toHaveText(/0:2[34]/);
  await page.mouse.up();
  await expect.poll(async () => (await state(page)).position).toBeGreaterThan(23);
  release();
  await expect.poll(() => playingCount(page)).toBe(1);
  await expect.poll(() => clock(page)).toBeGreaterThan(23);
  expect(await clock(page)).toBeLessThan(27);
});

test('small and landscape player retain controls and a horizontal artwork drag skips exactly once', async ({ page }) => {
  await page.goto('/'); await openCurrentPlayer(page);
  for (const viewport of [{ width: 320, height: 568 }, { width: 844, height: 390 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    for (const name of ['定时关闭', '喜欢当前歌曲', '片段复听', '开始播放']) await expect(button(page, name)).toBeInViewport({ ratio: .96 });
  }
  const box = (await page.getByTestId('swipe-artwork').boundingBox())!;
  for (const [dx, dy] of [[15, 0], [12, 100]]) {
    await page.mouse.move(box.x + 60, box.y + 50); await page.mouse.down();
    await page.mouse.move(box.x + 60 + dx, box.y + 50 + dy, { steps: 6 }); await page.mouse.up();
    await expect(button(page, '开始播放')).toBeVisible();
    expect((await state(page)).currentId).toBe('demo-coast');
  }
  await page.mouse.move(box.x + box.width * .8, box.y + 90); await page.mouse.down();
  await page.mouse.move(box.x + 20, box.y + 90, { steps: 12 }); await page.mouse.up();
  await expect.poll(async () => (await state(page)).lastPlayedId).toBe('demo-morning');
  await expect.poll(() => playingCount(page)).toBe(1);
});

test('an HTTP server without range support reports a refused jump without a retry loop', async ({ page }) => {
  await page.route('https://audio.example.test/no-range.wav', route => route.fulfill({ path: 'assets/audio/coast.wav', contentType: 'audio/wav' }));
  await page.addInitScript(() => {
    const data = { id: 'linear', source: 'url', title: '顺序音频', url: 'https://audio.example.test/no-range.wav', album: '', artist: '测试', cover: 'coast', duration: 48 };
    localStorage.setItem('yinxinle.library.v1', JSON.stringify({ version: 2, history: [], records: [{ id: 'track:linear', data, updatedAt: 1, kind: 'track', deleted: false }] }));
  });
  await page.goto('/library?filter=tracks'); await button(page, '播放 顺序音频').click();
  await expect.poll(() => clock(page)).toBeGreaterThan(.15);
  await button(page, '打开播放器，顺序音频').click();
  await page.getByRole('slider', { name: '播放进度' }).click();
  await expect(page.getByTestId('full-player').getByText(/当前音频无法跳到这里/)).toBeVisible();
  await expect.poll(() => playingCount(page)).toBe(1);
});

test('failed snapshot read never overwrites the previous queue with a default on launch', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('yinxinle.player.v1', 'previous-on-disk');
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function(key) {
      if (key === 'yinxinle.player.v1') throw new Error('read unavailable');
      return get.call(this, key);
    };
  });
  await page.goto('/'); await openCurrentPlayer(page);
  await expect(button(page, '开始播放')).toBeEnabled();
  expect(await page.evaluate(() => localStorage['yinxinle.player.v1'])).toBe('previous-on-disk');
});

test('an interrupted mix reopens paused, retains its stop rule and clears it on completion', async ({ page }) => {
  await page.goto('/');
  await button(page, '听一刻，按时间选歌').click();
  await button(page, '按顺序播放这组').click();
  await expect.poll(() => clock(page)).toBeGreaterThan(.3);
  await button(page, '暂停播放').click();
  const saved = await state(page);
  expect(saved.playOnce).toBe(true);
  await page.reload();
  await openCurrentPlayer(page);
  await expect(button(page, '取消播完这组暂停')).toBeVisible();
  expect(await playingCount(page)).toBe(0);
  for (const id of saved.queueIds.slice(1)) {
    await button(page, '下一首').click();
    await expect.poll(async () => (await state(page)).lastPlayedId).toBe(id);
  }
  await finish(page);
  await expect.poll(async () => (await state(page)).playOnce).toBeUndefined();
  await expect(button(page, '开始播放')).toBeVisible();
  expect((await state(page)).currentId).toBe(saved.queueIds.at(-1));
});

test('an overdue timer pauses on return from background, preserving the song position', async ({ page }) => {
  await page.goto('/'); await openCurrentPlayer(page);
  await button(page, '开始播放').click();
  await expect.poll(() => clock(page)).toBeGreaterThan(.4);
  await button(page, '定时关闭').click();
  await button(page, '15 分钟后暂停').click();
  await expect(button(page, '取消定时关闭')).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    const realNow = Date.now;
    Date.now = () => realNow() + 16 * 60_000;
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(button(page, '开始播放')).toBeVisible();
  await expect(button(page, '取消定时关闭')).toHaveCount(0);
  expect(await playingCount(page)).toBe(0);
  expect((await state(page)).position).toBeGreaterThan(.3);
});

test('reroll changes the selection, and changes the order when every track fits', async ({ page }) => {
  await page.goto('/');
  await button(page, '听一刻，按时间选歌').click();
  const titles = () => page.getByTestId('mix-preview').evaluate(node =>
    Array.from(node.children).map(row => row.textContent || ''));
  const before = await titles();
  expect(before).toHaveLength(3);
  await button(page, '换一组').click();
  expect((await titles()).sort()).not.toEqual(before.sort());
  await button(page, '5 分钟').click();
  const all = await titles();
  expect(all).toHaveLength(6);
  await button(page, '换顺序').click();
  const after = await titles();
  expect(after[0]).not.toBe(all[0]);
  expect(after.sort()).toEqual(all.sort());
});

test('a long player queue locates a distant current song and keeps playback controls available', async ({ page }) => {
  await page.addInitScript(() => {
    const queueTracks = Array.from({ length: 1000 }, (_, i) => ({
      id: 'local-' + i, artist: '本机', title: '曲目 ' + i, album: '合集', cover: 'coast', duration: 48, source: 'local',
    }));
    localStorage.setItem('yinxinle.player.v1', JSON.stringify({
      version: 1, queueTracks, currentId: 'local-913', queueIds: queueTracks.map(t => t.id),
      position: 14, mode: 'order', volume: .5, historyIds: [],
    }));
  });
  await page.goto('/'); await openCurrentPlayer(page);
  await page.getByRole('tab', { name: '播放器队列' }).click();
  await expect(button(page, '开始播放')).toBeVisible();
  const current = page.getByTestId('queue-track-local-913');
  await expect(current).toHaveCount(0);
  await button(page, '定位当前歌曲').click();
  await expect(current).toBeInViewport();
  await expect(current).toContainText('当前歌曲');
  expect(await page.locator('[data-testid^="queue-track-"]').count()).toBeLessThan(100);
});

test('an overdue sleep deadline wins over a suspended A/B loop at EOF', async ({ page }) => {
  await page.goto('/');
  await openCurrentPlayer(page);
  await button(page, '片段复听').click();
  await button(page, '开始复听').click();
  await expect(button(page, '退出复听')).toBeVisible();
  await expect.poll(() => clock(page)).toBeGreaterThan(.3);
  await button(page, '定时关闭').click();
  await button(page, '15 分钟后暂停').click();
  await expect(button(page, '退出复听')).toBeVisible();
  await page.evaluate(() => {
    const audio = window.listeningAudio.at(-1)!;
    const play = HTMLMediaElement.prototype.play;
    (window as any).__afterDeadline = 0;
    HTMLMediaElement.prototype.play = function () {
      (window as any).__afterDeadline++;
      return play.call(this);
    };
    // Simulate a delayed JS timer. The first event after suspension is EOF,
    // with no preceding playing tick to check the sleep deadline.
    const now = Date.now;
    Date.now = () => now() + 8 * 60 * 60_000;
    Object.defineProperty(audio, 'ended', { configurable: true, value: true });
    Object.defineProperty(audio, 'currentTime', { configurable: true, value: audio.duration });
    audio.dispatchEvent(new Event('timeupdate'));
  });
  await expect.poll(() => playingCount(page)).toBe(0);
  await button(page, '退出复听').click();
  await expect(button(page, '取消定时关闭')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__afterDeadline)).toBe(0);
  expect((await state(page)).currentId).toBe('demo-coast');
});

test('hidden lyrics and countdown stop polling while audio advances, then catch up on return', async ({ page }) => {
  await page.addInitScript(() => {
    const timers = new Map<number, number>();
    const every = window.setInterval.bind(window), clear = window.clearInterval.bind(window);
    window.setInterval = ((fn: TimerHandler, delay?: number, ...args: unknown[]) => {
      const id = every(fn, delay, ...args);
      timers.set(id, delay ?? 0);
      return id;
    }) as typeof window.setInterval;
    window.clearInterval = ((id?: number) => {
      if (id != null) timers.delete(id);
      clear(id);
    }) as typeof window.clearInterval;
    Object.assign(window, { visualTimers: () => [80, 1000].map(ms => [...timers.values()].filter(v => v === ms).length) });
  });
  await page.goto('/'); await openCurrentPlayer(page);
  await button(page, '定时关闭').click();
  await button(page, '15 分钟后暂停').click();
  await expect(button(page, '取消定时关闭')).toBeVisible();
  await page.getByRole('tab', { name: '播放器歌词', exact: true }).click();
  const choose = page.waitForEvent('filechooser');
  await button(page, '导入 LRC').click();
  await (await choose).setFiles({ name: 'lock.lrc', mimeType: 'text/plain',
    buffer: Buffer.from('[00:00]<00:00>海<00:12>风\n[00:25]归来') });
  const timers = () => page.evaluate(() => window.visualTimers());
  const visibility = (value: string) => page.evaluate(state => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
    document.dispatchEvent(new Event('visibilitychange'));
  }, value);
  await button(page, '开始播放').click();
  await expect(page.getByTestId('active-word')).toHaveText('海');
  await expect.poll(async () => (await timers())[0]).toBe(1);
  const visible = await timers();
  expect(visible[1]).toBeGreaterThan(0);
  await visibility('hidden');
  await expect.poll(async () => (await timers())[0]).toBe(0);
  expect((await timers())[1]).toBeLessThan(visible[1]);
  await page.evaluate(() => { window.listeningAudio.at(-1)!.currentTime = 14; });
  await expect.poll(() => clock(page)).toBeGreaterThan(14.8);
  await expect(page.getByTestId('active-word')).toHaveText('海');
  await visibility('visible');
  await expect(page.getByTestId('active-word')).toHaveText('风');
  await expect.poll(timers).toEqual(visible);
  for (let i = 0; i < 3; i++) {
    await visibility('hidden');
    await expect.poll(async () => (await timers())[0]).toBe(0);
    await visibility('visible');
    await expect.poll(timers).toEqual(visible);
  }
  await button(page, '暂停播放').click();
  await expect.poll(() => playingCount(page)).toBe(0);
  expect((await state(page)).position).toBeGreaterThan(14);
});
