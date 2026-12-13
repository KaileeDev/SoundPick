import { expect, Page, test } from '@playwright/test';
import path from 'node:path';

function wav(seconds: number) {
  const data = Buffer.alloc(44 + seconds * 8000 * 2);
  data.write('RIFF'); data.writeUInt32LE(data.length - 8, 4); data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22);
  data.writeUInt32LE(8000, 24); data.writeUInt32LE(16000, 28); data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34);
  data.write('data', 36); data.writeUInt32LE(data.length - 44, 40); return data;
}
const row = (id: number, title: string, singer = '测试歌手', duration = 240) => ({ Audioid: id, OriSongName: title, SingerName: singer, Duration: duration, AlbumName: '真实目录', FileHash: String(id).padStart(32, '0'), AlbumImage: 'https://imge.kugou.com/stdmusic/400/proof.jpg' });
async function prepare(page: Page, options: { platforms?: string[]; versionsOnly?: boolean; short?: boolean; fallback?: boolean } = {}) {
  const { platforms = ['kw', 'kg'], versionsOnly = false, short = false, fallback = false } = options;
  const requests: { source: string; id: string }[] = [], searches: string[] = [];
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    const tracks = ['旧推荐甲', '旧推荐乙'].map((title, index) => ({ id: `catalog:kw:old${index}`, title, artist: '测试歌手', album: '', cover: 'coast', duration: 240, source: 'custom', platform: 'kw', musicInfo: { songmid: `old${index}` } }));
    localStorage.setItem('soundpick.music-profile.v1', JSON.stringify({ name: '听众', avatar: '', artists: [], mix: tracks, generatedAt: 1 }));
    localStorage.setItem('yinxinle.library.v1', JSON.stringify({ version: 2, history: [], records: tracks.map(data => ({ id: `track:${data.id}`, kind: 'track', data, updatedAt: 1, deleted: false })) }));
    localStorage.setItem('yinxinle.search.v1', JSON.stringify({ platform: 'kw', query: '', history: [] }));
    const Original = window.Audio; (window as any).__preferredAudios = [];
    window.Audio = class extends Original { constructor(src?: string) { super(src); (window as any).__preferredAudios.push(this); } };
  });
  await page.route('https://imge.kugou.com/**', route => route.fulfill({ path: path.resolve('assets/covers/coast.jpg'), contentType: 'image/jpeg' }));
  await page.route('http://127.0.0.1:8788/request', route => {
    const url = new URL(route.request().postDataJSON().url);
    if (url.hostname === 'source.example.test') {
      const source = url.searchParams.get('source')!, id = url.searchParams.get('id')!; requests.push({ source, id });
      return route.fulfill({ json: { statusCode: 200, headers: {}, body: JSON.stringify({ url: `https://audio.example.test/preferred-${source}-${id}.wav` }) } });
    }
    if (url.hostname === 'songsearch.kugou.com') {
      const keyword = url.searchParams.get('keyword') || ''; searches.push(keyword);
      const title = keyword.startsWith('旧推荐乙') ? '旧推荐乙' : '旧推荐甲', id = title === '旧推荐甲' ? 11 : 12;
      const lists = versionsOnly ? [row(id, `${title} (Live)`), row(id + 10, title, '别的歌手'), row(id + 20, title, '测试歌手????', 29)] : [row(id, title)];
      return route.fulfill({ json: { statusCode: 200, headers: {}, body: JSON.stringify({ status: 1, data: { total: lists.length, lists } }) } });
    }
    if (url.hostname === 'music.163.com' && url.searchParams.has('s')) {
      const title = url.searchParams.get('s')?.startsWith('旧推荐乙') ? '旧推荐乙' : '旧推荐甲';
      const body = { code: 200, result: { songCount: 1, songs: [{ id: 21, name: title, artists: [{ name: '测试歌手' }], duration: 240000 }] } };
      return route.fulfill({ json: { statusCode: 200, headers: {}, body: JSON.stringify(body) } });
    }
    return route.fulfill({ json: { statusCode: 200, headers: {}, body: '{"code":0,"data":{"song":{"list":[]}}}' } });
  });
  await page.route('https://audio.example.test/*.wav', route => {
    const url = route.request().url();
    if (fallback && url.includes('preferred-kw-')) return route.fulfill({ status: 404 });
    return route.fulfill({ body: wav(short || fallback && url.includes('preferred-kg-') ? 29 : 240), contentType: 'audio/wav' });
  });
  await page.goto('/settings');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '导入 .js 音源', exact: true }).click();
  await (await chooser).setFiles({ name: 'preferred-proof.js', mimeType: 'application/javascript', buffer: Buffer.from(`/** @name 平台回退验证 */
lx.on('request', ({source,info}) => new Promise((resolve,reject) => lx.request('https://source.example.test/resolve?source='+source+'&id='+info.musicInfo.songmid,{},(error,response)=>error?reject(error):resolve(response.body.url))));
lx.send('inited',{sources:Object.fromEntries(${JSON.stringify(platforms)}.map(source=>[source,{type:'music',actions:['musicUrl'],qualitys:['128k']}]))});`) });
  await expect(page.getByText('初始化成功', { exact: true })).toBeVisible();
  return { requests, searches };
}

test('legacy Kuwo tracks and next-track warming use Kuwo without replacing queue entries', async ({ page }) => {
  const { requests } = await prepare(page);
  await page.goto('/');
  await page.getByRole('button', { name: '开始收听 旧推荐甲', exact: true }).click();
  await page.getByRole('button', { name: '打开播放器，旧推荐甲', exact: true }).click();
  await expect(page.getByTestId('full-player').getByText('酷我音乐', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '暂停播放', exact: true }).last()).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as any).__preferredAudios.at(-1).currentTime)).toBeGreaterThan(.3);
  await expect.poll(() => requests).toEqual([{ source: 'kw', id: 'old0' }, { source: 'kw', id: 'old1' }]);
  await page.getByRole('button', { name: '下一首', exact: true }).click();
  await expect(page.getByTestId('full-player').getByRole('heading', { name: '旧推荐乙', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('yinxinle.player.v1')!).queueIds)).toEqual(['catalog:kw:old0', 'catalog:kw:old1']);
  await expect.poll(() => page.evaluate(() => (window as any).__preferredAudios.at(-1).currentTime)).toBeGreaterThan(.3);
  expect(requests).toHaveLength(2);
  const records = await page.evaluate(() => JSON.parse(localStorage.getItem('yinxinle.library.v1')!).records);
  expect(records.some((r: any) => r.id === 'track:catalog:kw:old0' && !r.deleted)).toBe(true);
  await page.getByRole('button', { name: '暂停播放', exact: true }).last().click();
  await page.getByRole('button', { name: '关闭播放器', exact: true }).click();
  await page.getByRole('tab', { name: '搜索', exact: true }).click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('yinxinle.search.v1')!).platform)).toBe('kw');
});

test('29-second preview is stopped before success and is never marked as a completed play', async ({ page }) => {
  const { requests } = await prepare(page, { platforms: ['kw'], short: true });
  await page.goto('/'); await page.getByRole('button', { name: '开始收听 旧推荐甲', exact: true }).click();
  await page.getByRole('button', { name: '打开播放器，旧推荐甲', exact: true }).click();
  await expect(page.getByTestId('full-player')).toContainText('音源只返回 29 秒');
  expect(requests).toEqual([{ source: 'kw', id: 'old0' }]);
  expect(await page.evaluate(() => (window as any).__preferredAudios.every((audio: HTMLAudioElement) => audio.paused))).toBe(true);
  const history = await page.evaluate(() => JSON.parse(localStorage.getItem('yinxinle.library.v1')!).history);
  expect(history).toHaveLength(0);
  const checks = await page.evaluate(() => JSON.parse(localStorage.getItem('yinxinle.source-checks.v1') || '[]'));
  expect(checks.some((c: any) => c.stage === 'playback' && c.ok)).toBe(false);
});

test('rematching rejects wrong singers, short bogus artists and Live substitutions without ever resolving Kuwo', async ({ page }) => {
  const { requests } = await prepare(page, { platforms: ['kg'], versionsOnly: true });
  await page.goto('/'); await page.getByRole('button', { name: '开始收听 旧推荐甲', exact: true }).click();
  await page.getByRole('button', { name: '打开播放器，旧推荐甲', exact: true }).click();
  await expect(page.getByTestId('full-player')).toContainText('酷狗未找到同歌手、同版本的歌曲');
  expect(requests).toHaveLength(0);
  expect(await page.evaluate(() => (window as any).__preferredAudios.every((audio: HTMLAudioElement) => audio.paused))).toBe(true);
});

test('failed Kuwo media and a Kugou preview fall through in order to the full Netease recording', async ({ page }) => {
  const { requests } = await prepare(page, { platforms: ['kw', 'kg', 'wy'], fallback: true });
  await page.goto('/');
  await page.getByRole('button', { name: '开始收听 旧推荐甲', exact: true }).click();
  await page.getByRole('button', { name: '打开播放器，旧推荐甲', exact: true }).click();
  await expect(page.getByTestId('full-player').getByText('网易云音乐', { exact: true })).toBeVisible({ timeout: 25_000 });
  await expect.poll(() => page.evaluate(() => (window as any).__preferredAudios.at(-1).currentTime)).toBeGreaterThan(.3);
  expect(requests.slice(0, 3)).toEqual([{ source: 'kw', id: 'old0' }, { source: 'kg', id: '11' }, { source: 'wy', id: '21' }]);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('yinxinle.player.v1')!).currentId)).toBe('catalog:kw:old0');
});

test('skipping into an unfinished next-track resolution consumes it once', async ({ page }) => {
  const { requests } = await prepare(page);
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let started = 0;
  await page.route('http://127.0.0.1:8788/request', async route => {
    const url = new URL(route.request().postDataJSON().url);
    if (url.hostname === 'source.example.test' && url.searchParams.get('id') === 'old1') {
      started++;
      await held;
    }
    await route.fallback();
  });
  await page.goto('/');
  await page.getByRole('button', { name: '开始收听 旧推荐甲', exact: true }).click();
  await page.getByRole('button', { name: '打开播放器，旧推荐甲', exact: true }).click();
  const full = page.getByTestId('full-player');
  try {
    await expect.poll(() => started).toBe(1);
    await full.getByRole('button', { name: '下一首', exact: true }).click();
    await expect(full.getByTestId('playback-feedback')).toContainText('解析中');
    expect(started).toBe(1);
  } finally { release(); }
  await expect(full.getByRole('heading', { name: '旧推荐乙', exact: true })).toBeVisible();
  await expect(full.getByRole('button', { name: '暂停播放', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as any).__preferredAudios.at(-1).currentTime)).toBeGreaterThan(.3);
  expect(requests.filter(r => r.id === 'old1')).toHaveLength(1);
  expect(started).toBe(1);
});

test('a slow alternate catalogue lookup is shared across a skip and preserves the original queue id', async ({ page }) => {
  const { searches, requests } = await prepare(page, { platforms: ['kg'] });
  let release!: () => void, matches = 0;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('http://127.0.0.1:8788/request', async route => {
    const url = new URL(route.request().postDataJSON().url);
    if (url.hostname === 'songsearch.kugou.com' && url.searchParams.get('keyword')?.startsWith('旧推荐乙')) {
      matches++;
      await held;
    }
    await route.fallback();
  });
  await page.goto('/');
  await page.getByRole('button', { name: '开始收听 旧推荐甲', exact: true }).click();
  await page.getByRole('button', { name: '打开播放器，旧推荐甲', exact: true }).click();
  const full = page.getByTestId('full-player');
  try {
    await expect.poll(() => matches).toBe(1);
    await full.getByRole('button', { name: '下一首', exact: true }).click();
    await expect(full.getByTestId('playback-feedback')).toContainText('匹配');
    expect(matches).toBe(1);
  } finally { release(); }
  await expect(full.getByRole('button', { name: '暂停播放', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('yinxinle.player.v1')!).lastPlayedId)).toBe('catalog:kw:old1');
  expect(searches.filter(q => q.startsWith('旧推荐乙'))).toHaveLength(1);
  expect(requests.filter(r => r.source === 'kg' && r.id === '12')).toHaveLength(1);
});

test('canceling a promoted prefetch cannot restart playback or cache its late result', async ({ page }) => {
  await prepare(page);
  let release!: () => void, resolutions = 0;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('http://127.0.0.1:8788/request', async route => {
    const url = new URL(route.request().postDataJSON().url);
    if (url.hostname === 'source.example.test' && url.searchParams.get('id') === 'old1') {
      resolutions++;
      if (resolutions === 1) await held;
    }
    await route.fallback();
  });
  await page.goto('/');
  await page.getByRole('button', { name: '开始收听 旧推荐甲', exact: true }).click();
  await page.getByRole('button', { name: '打开播放器，旧推荐甲', exact: true }).click();
  const full = page.getByTestId('full-player');
  try {
    await expect.poll(() => resolutions).toBe(1);
    await full.getByRole('button', { name: '下一首', exact: true }).click();
    await expect(full.getByTestId('playback-feedback')).toContainText('解析中');
    await full.getByRole('button', { name: '取消加载', exact: true }).click();
  } finally { release(); }
  const resume = full.getByRole('button', { name: '开始播放', exact: true });
  await expect(resume).toBeVisible();
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => (window as any).__preferredAudios.every((a: HTMLAudioElement) => a.paused))).toBe(true);
  expect(resolutions).toBe(1);
  await resume.click();
  await expect(full.getByRole('button', { name: '暂停播放', exact: true })).toBeVisible();
  expect(resolutions).toBe(2);
});

for (const refresh of ['ready', 'held'] as const) {
  test(`a near-expiry next URL uses the ${refresh === 'ready' ? 'refreshed address' : 'still valid fallback'} on a skip`, async ({ page }) => {
    await prepare(page, { platforms: ['kw'] });
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    let resolutions = 0;
    const decoded: string[] = [];
    await page.route('http://127.0.0.1:8788/request', async route => {
      const url = new URL(route.request().postDataJSON().url);
      if (url.hostname !== 'source.example.test' || url.searchParams.get('id') !== 'old1') return route.fallback();
      const sequence = ++resolutions;
      if (sequence === 2) await held;
      await route.fulfill({ json: { statusCode: 200, headers: {}, body: JSON.stringify({
        url: `https://audio.example.test/next-${sequence}.wav`,
      }) } }).catch(() => {});
    });
    await page.route('https://audio.example.test/next-*.wav', route => {
      decoded.push(new URL(route.request().url()).pathname);
      return route.fallback();
    });
    await page.goto('/');
    await page.getByRole('button', { name: '开始收听 旧推荐甲', exact: true }).click();
    await page.getByRole('button', { name: '打开播放器，旧推荐甲', exact: true }).click();
    const full = page.getByTestId('full-player');
    try {
      await expect.poll(() => resolutions).toBe(1);
      await page.waitForTimeout(300);
      await page.evaluate(() => {
        // Move the cache clock ahead 45 s and inject a position 14 s before EOF.
        const now = Date.now;
        Date.now = () => now() + 45_000;
        const audio = (window as any).__preferredAudios.at(-1) as HTMLAudioElement;
        Object.defineProperty(audio, 'currentTime', { configurable: true, value: 226 });
        audio.dispatchEvent(new Event('timeupdate'));
      });
      await expect.poll(() => resolutions).toBe(2);
      expect(decoded).toEqual([]);
      await full.getByRole('button', { name: '下一首', exact: true }).click();
      // Fast paths can complete before the debounced feedback is visible.
      // Assert which address actually reaches the decoder instead.
      if (refresh === 'ready') release();
      await expect.poll(() => decoded[0], { timeout: 4000 }).toBe(refresh === 'ready' ? '/next-2.wav' : '/next-1.wav');
      await expect.poll(() => page.evaluate(() => (window as any).__preferredAudios.at(-1).currentTime)).toBeGreaterThan(.3);
    } finally { release(); }
    await expect(full.getByRole('heading', { name: '旧推荐乙', exact: true })).toBeVisible();
    await expect(full.getByRole('button', { name: '暂停播放', exact: true })).toBeVisible();
    expect(resolutions).toBe(2);
    expect(new Set(decoded).size).toBe(1);
  });
}
