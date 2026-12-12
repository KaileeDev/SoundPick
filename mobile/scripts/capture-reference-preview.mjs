// Isolated UI preview: production components, reference-like sample library, no user storage.
import { chromium } from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const output = path.join(root, 'docs/screenshots/soundpick-preview');
const cdn = (kind, mid) => `https://y.gtimg.cn/music/photo_new/T00${kind}R500x500M000${mid}.jpg`;
const artists = [
  ['张国荣', '0001v4XU1cZxPy'], ['G-DRAGON', '000t2qd13dLpae'],
  ['BIGBANG', '004AlfUb0cVkN1'], ['邓紫棋', '001fNHEf1SFEFN'],
  ['Taylor Swift', '000qrPik2w6lDr'], ['林俊杰', '001BLpXF2DyJe2'], ['周杰伦', '0025NhlN2yWrP4'],
].map(([name, mid], i) => ({ id: `reference-artist-${i}`, name, image: cdn(1, mid), addedAt: 20 - i }));
const mix = [
  ['每天爱你多一些', '张学友', '情不禁', '000SfiAY3OkjWJ'],
  ['情人', 'Beyond', '乐与怒', '002qcJuX3lO3EZ'],
  ['富士山下', '陈奕迅', "What's Going On...?", '004Z85XP1c25b7'],
  ['当年情', '张国荣', '哥哥的歌', '0015hVFk2xN2Mn'],
  ['风继续吹', '张国荣', '哥哥的歌', '0015hVFk2xN2Mn'],
  ['Monica', '张国荣', '哥哥的歌', '0015hVFk2xN2Mn'],
].map(([title, artist, album, mid], i) => ({ id: `reference-mix-${i}`, title, artist, album, cover: cdn(2, mid), source: 'url', url: `https://audio.example.test/reference-${i}.wav`, duration: 240 }));
const recent = [artists[0], artists[3], null, artists[1], artists[2], ...artists.slice(4)].map((artist, i) => artist
  ? { id: `reference-recent-${i}`, title: `${artist.name}的歌曲`, artist: artist.name, album: '未知专辑', cover: artist.image, source: 'url', url: `https://audio.example.test/recent-${i}.wav`, duration: 240 }
  : { ...mix[3], id: 'reference-recent-album' });
const tracks = [...mix, ...recent];
const library = { version: 2, history: recent.map(t => t.id), records: [
  ...tracks.map(data => ({ id: `track:${data.id}`, kind: 'track', data, updatedAt: 1, deleted: false })),
  { id: `favorite:${mix[0].id}`, kind: 'favorite', data: { trackId: mix[0].id }, updatedAt: 1, deleted: false },
] };
const profile = { name: '音乐爱好者', avatar: artists[0].image, artists, mix, generatedAt: 1 };
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 430, height: 839 }, deviceScaleFactor: 3, reducedMotion: 'reduce' });
  await context.addInitScript(({ library, profile }) => {
    localStorage.setItem('yinxinle.library.v1', JSON.stringify(library));
    localStorage.setItem('soundpick.music-profile.v1', JSON.stringify(profile));
    localStorage.setItem('yinxinle.appearance.v1', JSON.stringify({ theme: 'dark', textSize: 'normal' }));
  }, { library, profile });
  // Real public pictures load normally through the production image components.
  const page = await context.newPage();
  await page.goto('http://localhost:8081/');
  await page.getByTestId('listening-page-0').waitFor();
  await page.evaluate(async () => {
    const images = Array.from(document.images);
    await Promise.all(images.map(image => image.complete ? Promise.resolve() : new Promise(resolve => { image.onload = image.onerror = resolve; })));
    await document.fonts.ready;
  });
  await fs.mkdir(output, { recursive: true });
  const capture = async name => {
    const avatar = page.getByRole('button', { name: '编辑个人资料和头像', exact: true });
    await avatar.waitFor({ state: 'visible' });
    await page.evaluate(async () => {
      const images = Array.from(document.images).filter(i => i.checkVisibility());
      await Promise.all(images.map(i => i.decode().catch(() => {})));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    await page.screenshot({ path: path.join(output, `${name}-reference-2026-11-09.png`) });
    console.log(name, { avatar: await avatar.boundingBox(), ...await page.evaluate(() => ({ width: innerWidth, overflow: document.documentElement.scrollWidth > innerWidth, imagesLoaded: Array.from(document.images).filter(i => i.checkVisibility()).every(i => i.complete && i.naturalWidth > 0) })) });
  };
  // Allow lazy public metadata/image work to settle without changing the app styles.
  await page.waitForTimeout(3000);
  await capture('home');
  await page.getByRole('tab', { name: '音乐库', exact: true }).click();
  await page.getByTestId('library-hub').waitFor();
  await page.waitForTimeout(1500);
  await capture('library');
  await page.getByRole('tab', { name: '搜索', exact: true }).click();
  await page.getByTestId('music-search-field').waitFor();
  await capture('search');
  await context.close();
  if (process.argv[2]) {
    const reference = await fs.readFile(process.argv[2]);
    const current = await fs.readFile(path.join(output, 'home-reference-2026-11-09.png'));
    const comparison = await browser.newPage({ viewport: { width: 1290, height: 1259 } });
    // Align the supplied 1290×2796 phone reference to its app content (59pt top, 34pt bottom safe area).
    await comparison.setContent(`<style>*{box-sizing:border-box}html,body{margin:0;background:#111}body{display:flex}.col{width:645px;height:1259px;overflow:hidden;position:relative}img{width:645px;display:block}.ref{position:absolute;top:-88.5px}</style><div class="col"><img class="ref" src="data:image/png;base64,${reference.toString('base64')}"></div><div class="col"><img src="data:image/png;base64,${current.toString('base64')}"></div>`);
    await comparison.evaluate(() => Promise.all(Array.from(document.images).map(i => i.decode())));
    await comparison.screenshot({ path: path.join(output, 'home-comparison-2026-11-09.png') });
    await comparison.close();
  }
} finally { await browser.close(); }
