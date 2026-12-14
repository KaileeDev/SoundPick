import { expect, test } from '@playwright/test';
import path from 'node:path';

const audio = path.resolve('assets/audio/coast.wav');
test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    const NativeAudio = window.Audio;
    (window as any).__switchAudios = [];
    window.Audio = class extends NativeAudio {
      constructor(src?: string) {
        super(src);
        (window as any).__switchAudios.push(this);
        // Reproduce a decoder whose readiness flag lags behind real playback.
        if (src?.includes('sticky.wav')) Object.defineProperty(this, 'readyState', { get: () => 2 });
      }
    };
    const tracks = ['slow', 'fast', 'last', 'sticky'].map((id, index) => ({ id: `${index}-${id}`, title: `切歌 ${index} ${id}`, artist: '测试', album: '切歌回归', cover: 'coast', duration: 48, source: 'url', url: `https://audio.example.test/${id}.wav` }));
    localStorage.setItem('yinxinle.library.v1', JSON.stringify({ version: 2, history: [], records: tracks.map(data => ({ id: `track:${data.id}`, kind: 'track', data, updatedAt: 1, deleted: false })) }));
  });
});

test('slow switches show a compact status without moving the player and canceled audio never resumes', async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('https://audio.example.test/*.wav', async route => {
    if (route.request().url().includes('/slow.wav')) await held;
    await route.fulfill({ path: audio, contentType: 'audio/wav' }).catch(() => {});
  });
  await page.goto('/library?filter=tracks');
  const bar = page.getByTestId('player-bar');
  const before = await bar.boundingBox();
  await page.getByRole('button', { name: '播放 切歌 0 slow', exact: true }).click();
  await expect(bar.getByTestId('playback-feedback')).toContainText('缓冲中');
  expect((await bar.boundingBox())!.height).toBe(before!.height);
  await bar.getByRole('button', { name: '打开播放器，切歌 0 slow', exact: true }).click();
  const full = page.getByTestId('full-player');
  const feedback = full.getByTestId('playback-feedback');
  await expect(feedback).toBeVisible();
  const badge = await feedback.boundingBox();
  expect(badge!.height).toBeLessThan(30); expect(badge!.width).toBeLessThanOrEqual(240);
  await page.getByRole('button', { name: '下一首', exact: true }).click();
  await page.getByRole('button', { name: '下一首', exact: true }).click();
  release();
  await expect(full.getByRole('heading', { name: '切歌 2 last', exact: true })).toBeVisible();
  await expect(full.getByRole('button', { name: '暂停播放', exact: true })).toBeVisible();
  await expect(full.getByTestId('playback-feedback')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => (window as any).__switchAudios.at(-1).currentTime)).toBeGreaterThan(.5);
  expect(await page.evaluate(() => (window as any).__switchAudios.filter((a: HTMLAudioElement) => !a.paused).length)).toBe(1);
  await full.getByRole('button', { name: '暂停播放', exact: true }).click();
});

test('an advancing stream with a stale buffering flag becomes playable and pause clears the warning', async ({ page }) => {
  await page.route('https://audio.example.test/*.wav', route => route.fulfill({ path: audio, contentType: 'audio/wav' }));
  await page.goto('/library?filter=tracks');
  await page.getByRole('button', { name: '播放 切歌 3 sticky', exact: true }).click();
  const bar = page.getByTestId('player-bar');
  await expect(bar.getByRole('button', { name: '暂停播放', exact: true })).toBeVisible({ timeout: 3000 });
  await expect.poll(() => page.evaluate(() => (window as any).__switchAudios.at(-1).currentTime)).toBeGreaterThan(1.5);
  await expect(bar.getByTestId('playback-feedback')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__switchAudios.filter((a: HTMLAudioElement) => a.src.includes('sticky.wav')).length)).toBe(1);
  await bar.getByRole('button', { name: '暂停播放', exact: true }).click();
  await expect(bar.getByTestId('playback-feedback')).toHaveCount(0);
});

test('returning to a song reuses its recent URL and an expired media URL is resolved again', async ({ page }) => {
  let resolutions = 0, rejectCachedURL = false;
  await page.addInitScript(() => {
    const tracks = ['a', 'b'].map(id => ({ id: `catalog:kg:${id}`, title: `缓存 ${id}`, artist: '测试', album: '缓存回归', cover: 'coast', duration: 48, source: 'custom', platform: 'kg', musicInfo: { songmid: id } }));
    localStorage.setItem('yinxinle.library.v1', JSON.stringify({ version: 2, history: [], records: tracks.map(data => ({ id: `track:${data.id}`, kind: 'track', data, updatedAt: 1, deleted: false })) }));
  });
  await page.route('http://127.0.0.1:8788/request', async route => {
    const request = route.request().postDataJSON();
    if (new URL(request.url).hostname !== 'source.example.test') { await route.fulfill({ json: { statusCode: 200, headers: {}, body: '{"code":0,"data":{"song":{"list":[]}}}' } }); return; }
    const id = new URL(request.url).searchParams.get('id');
    resolutions++;
    await route.fulfill({ json: { statusCode: 200, headers: {}, body: JSON.stringify({ url: `https://audio.example.test/cache-${id}-${resolutions}.wav` }) } });
  });
  await page.route('https://audio.example.test/*.wav', async route => {
    if (rejectCachedURL && route.request().url().includes('cache-a-1.wav')) await route.fulfill({ status: 403 });
    else await route.fulfill({ path: audio, contentType: 'audio/wav' });
  });
  await page.goto('/settings');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '导入 .js 音源', exact: true }).click();
  await (await chooser).setFiles({ name: 'switch-cache.js', mimeType: 'application/javascript', buffer: Buffer.from(`/** @name 切歌缓存回归 */
lx.on('request', ({info}) => new Promise((resolve,reject) => lx.request('https://source.example.test/resolve?id='+info.musicInfo.songmid, {}, (error,response)=>error?reject(error):resolve(response.body.url))));
lx.send('inited',{sources:{kg:{type:'music',actions:['musicUrl'],qualitys:['320k']}}});`) });
  await expect(page.getByText('初始化成功', { exact: true })).toBeVisible();
  await page.goto('/library?filter=tracks');
  const play = async (id: string) => {
    await page.getByRole('button', { name: `播放 缓存 ${id}`, exact: true }).click();
    await expect(page.getByTestId('player-bar').getByRole('button', { name: '暂停播放', exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(() => (window as any).__switchAudios.at(-1).currentTime)).toBeGreaterThan(.2);
  };
  await play('a');
  await expect.poll(() => resolutions).toBe(2); // The next URL is prepared while A keeps playing.
  await play('b'); await play('a');
  expect(resolutions).toBe(2);
  await play('b'); rejectCachedURL = true; await play('a');
  expect(resolutions).toBe(3);
  await page.getByTestId('player-bar').getByRole('button', { name: '暂停播放', exact: true }).click();
});

test('an external pause and a late transport error never restart audio on foreground', async ({ page }) => {
  await page.route('https://audio.example.test/*.wav', route => route.fulfill({ path: audio, contentType: 'audio/wav' }));
  await page.goto('/library?filter=tracks');
  await page.getByRole('button', { name: '播放 切歌 1 fast', exact: true }).click();
  const bar = page.getByTestId('player-bar');
  await expect(bar.getByRole('button', { name: '暂停播放', exact: true })).toBeVisible();
  const count = await page.evaluate(() => {
    const audios = (window as any).__switchAudios as HTMLAudioElement[];
    audios.at(-1)!.pause();
    return audios.length;
  });
  await expect(bar.getByRole('button', { name: '开始播放', exact: true })).toBeVisible();
  await page.evaluate(() => {
    const audios = (window as any).__switchAudios as HTMLAudioElement[];
    for (const value of ['hidden', 'visible', 'hidden', 'visible']) {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value });
      document.dispatchEvent(new Event('visibilitychange'));
    }
    audios.at(-1)!.dispatchEvent(new Event('error'));
  });
  // Allow the old retry path enough time to create another HTMLAudioElement.
  await page.waitForTimeout(900);
  expect(await page.evaluate(() => (window as any).__switchAudios.length)).toBe(count);
  expect(await page.evaluate(() => (window as any).__switchAudios.every((a: HTMLAudioElement) => a.paused))).toBe(true);
  await expect(bar.getByRole('button', { name: '开始播放', exact: true })).toBeVisible();
});

test('a sleep deadline reached during a slow transition prevents even the first play call', async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('https://audio.example.test/slow.wav', async route => {
    await held;
    await route.fulfill({ path: audio, contentType: 'audio/wav' });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/library?filter=tracks');
  await page.getByRole('button', { name: '播放 切歌 0 slow', exact: true }).click();
  await page.getByRole('button', { name: '打开播放器，切歌 0 slow', exact: true }).click();
  const full = page.getByTestId('full-player');
  try {
    await full.getByRole('button', { name: '定时关闭', exact: true }).click();
    await page.getByRole('button', { name: '15 分钟后暂停', exact: true }).click();
    await expect(full.getByRole('button', { name: '取消定时关闭', exact: true })).toBeVisible();
    await page.evaluate(() => {
      const original = HTMLMediaElement.prototype.play;
      (window as any).__lateStarts = 0;
      HTMLMediaElement.prototype.play = function () { (window as any).__lateStarts++; return original.call(this); };
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
      const now = Date.now;
      Date.now = () => now() + 16 * 60_000;
    });
  } finally { release(); }
  await expect(full.getByRole('button', { name: '开始播放', exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as any).__lateStarts)).toBe(0);
  await expect(full.getByRole('button', { name: '取消定时关闭', exact: true })).toHaveCount(0);
});

test('a stalled stream retries once from the last advancing position and stops after another failure', async ({ page }) => {
  const body = await (await import('node:fs/promises')).readFile(audio);
  await page.route('https://audio.example.test/fast.wav', route => {
    const start = Number(route.request().headers().range?.match(/bytes=(\d+)/)?.[1] || 0);
    return route.fulfill({ status: 206, body: body.subarray(start), contentType: 'audio/wav',
      headers: { 'Accept-Ranges': 'bytes', 'Content-Range': 'bytes ' + start + '-' + (body.length - 1) + '/' + body.length } });
  });
  await page.goto('/library?filter=tracks');
  await page.getByRole('button', { name: '播放 切歌 1 fast', exact: true }).click();
  const bar = page.getByTestId('player-bar');
  await expect(bar.getByRole('button', { name: '暂停播放', exact: true })).toBeVisible();
  const count = await page.evaluate(() => {
    const audios = (window as any).__switchAudios as HTMLAudioElement[];
    audios.at(-1)!.currentTime = 13;
    return audios.length;
  });
  await expect.poll(() => page.evaluate(() => (window as any).__switchAudios.at(-1).currentTime)).toBeGreaterThan(13.5);
  await page.evaluate(() => {
    const a = (window as any).__switchAudios.at(-1) as HTMLAudioElement;
    Object.defineProperty(a, 'readyState', { configurable: true, get: () => 2 });
    Object.defineProperty(a, 'currentTime', { configurable: true, value: 14 });
  });
  await expect(bar.getByTestId('playback-feedback')).toContainText('缓冲中');
  await page.evaluate(() => {
    // Advance the same monotonic clock used by the stall monitor.
    // A wall-clock adjustment alone must not restart the transport.
    const now = performance.now.bind(performance);
    performance.now = () => now() + 9000;
  });
  await expect.poll(() => page.evaluate(() => (window as any).__switchAudios.length)).toBe(count + 1);
  await expect.poll(() => page.evaluate(() => (window as any).__switchAudios.at(-1).currentTime)).toBeGreaterThan(14);
  await expect(bar.getByRole('button', { name: '暂停播放', exact: true })).toBeVisible();
  await page.evaluate(() => {
    const a = (window as any).__switchAudios.at(-1) as HTMLAudioElement;
    // Capture even a transient zero written before React commits the failure.
    const write = Storage.prototype.setItem;
    const writes: number[] = (window as any).__errorWrites = [];
    Storage.prototype.setItem = function (key, value) {
      if (key === 'yinxinle.player.v1') writes.push(JSON.parse(value).position);
      write.call(this, key, value);
    };
    Object.defineProperty(a, 'currentTime', { configurable: true, value: 0 });
    a.dispatchEvent(new Event('error'));
  });
  await expect(bar.getByRole('button', { name: '查看播放错误', exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as any).__switchAudios.length)).toBe(count + 1);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('yinxinle.player.v1')!).position)).toBeGreaterThanOrEqual(14);
  expect(await page.evaluate(() => (window as any).__errorWrites)).not.toContain(0);
  await page.reload();
  await expect(bar.getByRole('button', { name: '打开播放器，切歌 1 fast', exact: true })).toBeVisible();
  await expect(bar.getByRole('button', { name: '开始播放', exact: true })).toBeVisible();
  await bar.getByRole('button', { name: '开始播放', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__switchAudios.at(-1).currentTime)).toBeGreaterThan(14);
});

test('the cover stays put through buffering, failure and recovery on a small screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  let offline = true, attempts = 0, release!: () => void;
  const stalled = new Promise<void>(resolve => { release = resolve; });
  await page.route('https://audio.example.test/*.wav', async route => {
    if (offline && route.request().url().endsWith('/fast.wav')) {
      attempts++;
      await stalled;
      await route.abort('internetdisconnected');
    } else await route.fulfill({ path: audio, contentType: 'audio/wav' });
  });
  await page.goto('/library?filter=tracks');
  await page.getByRole('button', { name: '播放 切歌 0 slow', exact: true }).click();
  const bar = page.getByTestId('player-bar');
  await expect(bar.getByRole('button', { name: '暂停播放', exact: true })).toBeVisible();
  const height = (await bar.boundingBox())!.height;
  await bar.getByRole('button', { name: '打开播放器，切歌 0 slow', exact: true }).click();
  const full = page.getByTestId('full-player');
  const art = full.getByTestId('swipe-artwork');
  await expect(art).toBeVisible();
  await full.getByRole('button', { name: '下一首', exact: true }).click();
  const feedback = full.getByTestId('playback-feedback');
  await expect(feedback).toContainText('缓冲中');
  const waiting = await art.boundingBox();
  release();
  const error = full.getByRole('button', { name: '查看播放错误', exact: true });
  await expect(error).toBeVisible();
  expect(attempts).toBe(2);
  expect(await art.boundingBox()).toEqual(waiting);
  expect((await bar.boundingBox())!.height).toBe(height);
  await error.click();
  await expect(page.getByText('播放遇到问题', { exact: true })).toBeVisible();
  offline = false;
  await page.getByRole('button', { name: '重试播放', exact: true }).click();
  await expect(full.getByRole('button', { name: '暂停播放', exact: true })).toBeVisible();
  await expect(feedback).toHaveCount(0);
  expect(await art.boundingBox()).toEqual(waiting);
  await expect.poll(() => page.evaluate(() => (window as any).__switchAudios.at(-1).currentTime)).toBeGreaterThan(.5);
});

test('a ready but frozen clock recovers the same song once, then keeps progress on failure', async ({ page }) => {
  const body = await (await import('node:fs/promises')).readFile(audio);
  await page.route('https://audio.example.test/fast.wav', route => {
    const start = Number(route.request().headers().range?.match(/bytes=(\d+)/)?.[1] || 0);
    return route.fulfill({ status: 206, body: body.subarray(start), contentType: 'audio/wav',
      headers: { 'Accept-Ranges': 'bytes', 'Content-Range': 'bytes ' + start + '-' + (body.length - 1) + '/' + body.length } });
  });
  await page.goto('/library?filter=tracks');
  await page.getByRole('button', { name: '播放 切歌 1 fast', exact: true }).click();
  const bar = page.getByTestId('player-bar');
  const position = () => page.evaluate(() => (window as any).__switchAudios.at(-1).currentTime as number);
  const freeze = (at: number) => page.evaluate(value => {
    const players = (window as any).__switchAudios as HTMLAudioElement[];
    const current = players.at(-1)!;
    if (current.paused || current.readyState <= 2) throw new Error('Must freeze a ready, playing decoder');
    Object.defineProperty(current, 'currentTime', { configurable: true, value });
    current.dispatchEvent(new Event('timeupdate'));
    return players.length;
  }, at);
  await expect.poll(position).toBeGreaterThan(.4);
  const count = await freeze(24);
  await expect.poll(() => page.evaluate(() => (window as any).__switchAudios.length), { timeout: 12000 }).toBe(count + 1);
  await expect.poll(position).toBeGreaterThan(24.1);
  expect(await freeze(25)).toBe(count + 1);
  await expect(bar.getByRole('button', { name: '查看播放错误', exact: true })).toBeVisible({ timeout: 12000 });
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('yinxinle.player.v1')!).position)).toBe(25);
  expect(await page.evaluate(() => (window as any).__switchAudios.length)).toBe(count + 1);
  await expect(bar.getByRole('button', { name: '打开播放器，切歌 1 fast', exact: true })).toBeVisible();
});

test('pausing during a ready clock stall cancels automatic recovery', async ({ page }) => {
  await page.route('https://audio.example.test/fast.wav', route => route.fulfill({ path: audio, contentType: 'audio/wav' }));
  await page.goto('/library?filter=tracks');
  await page.getByRole('button', { name: '播放 切歌 1 fast', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__switchAudios.at(-1).currentTime)).toBeGreaterThan(.3);
  const count = await page.evaluate(() => {
    const audios = (window as any).__switchAudios as HTMLAudioElement[];
    Object.defineProperty(audios.at(-1)!, 'currentTime', { configurable: true, value: 12 });
    return audios.length;
  });
  await page.waitForTimeout(1000);
  await page.getByTestId('player-bar').getByRole('button', { name: '暂停播放', exact: true }).click();
  await page.waitForTimeout(6200);
  expect(await page.evaluate(() => (window as any).__switchAudios.length)).toBe(count);
  expect(await page.evaluate(() => (window as any).__switchAudios.every((a: HTMLAudioElement) => a.paused))).toBe(true);
});
