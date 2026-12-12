/// <reference types="node" />
import assert from 'node:assert/strict';
import test from 'node:test';
import { CatalogSearchError, searchCatalog, searchCatalogPage, SourcePlatform, toLibraryTrack } from './catalog-search';

const hash = '0123456789ABCDEF0123456789ABCDEF';
const highHash = 'ABCDEF0123456789ABCDEF0123456789';
const response = (body: unknown): typeof fetch => async () => new Response(JSON.stringify(body), { status: 200 });
const sample = {
  kw: { TOTAL: '1', abslist: [{ MUSICRID: 'MUSIC_123', SONGNAME: '<em>海风</em> &amp; 日落', ARTIST: '歌手', ALBUM: '夏日', ALBUMID: '12', DURATION: '181', N_MINFO: 'level:h,bitrate:128,format:mp3,size:4.39Mb;level:p,bitrate:2000,format:flac,size:20.1Mb;level:p,bitrate:2000,format:flac,size:20.1Mb' }] },
  kg: { status: 1, error_code: 0, data: { total: 1, lists: [{ Audioid: 123, OriSongName: '海风', SingerName: '歌手', AlbumName: '夏日', AlbumID: '12', Duration: 181, FileHash: hash, FileSize: 4000000, HQFileHash: highHash, HQFileSize: 10000000, SQFileHash: '', Image: 'http://imge.kugou.com/{size}/cover.jpg' }] } },
  tx: { code: 0, data: { song: { totalnum: 1, list: [{ songmid: 'SongMid', songid: 123, strMediaMid: 'MediaMid', albummid: 'AlbumMid', songname: '海风', singer: [{ name: '歌手甲' }, { name: '歌手乙' }], albumname: '夏日', interval: 181, size128: 4000000, size320: 0, sizeflac: 20000000 }] } } },
  wy: { code: 200, result: { songCount: 1, songs: [{ id: 123, name: '海风', artists: [{ name: '歌手' }], album: { id: 12, name: '夏日' }, duration: 181000 }] } },
  mg: { code: '000000', songResultData: { totalCount: '1', result: [{ id: 'unrelated-id', copyrightId: 'CopyrightId', contentId: 'ContentId', name: '海风', singers: [{ name: '歌手' }], albums: [{ id: '12', name: '夏日' }], imgItems: [{ img: 'https://music.example/cover.jpg' }], lyricUrl: 'https://music.example/lyrics.lrc', newRateFormats: [{ formatType: 'HQ', size: '10000000' }] }] } },
};

test('public responses preserve the platform identifiers required by LX scripts', async () => {
  for (const platform of ['kw', 'kg', 'tx', 'wy', 'mg'] as const) {
    const [track] = await searchCatalog(platform, ' 海风 ', { fetchImpl: response(sample[platform]) });
    assert.equal(track.platform, platform);
    assert.equal(track.musicInfo.source, platform);
    assert.match(track.id, /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/);
    assert.equal(track.musicInfo.name, track.title);
    assert.equal(track.musicInfo.singer, track.artist);
    assert.ok(Buffer.byteLength(JSON.stringify(track)) < 32 * 1024);
    assert.equal(track.duration, platform === 'mg' ? 0 : 181);
  }
  const [kw] = await searchCatalog('kw', '海风', { fetchImpl: response(sample.kw) });
  assert.equal(kw.musicInfo.songmid, '123');
  assert.equal(kw.title, '海风 & 日落');
  assert.deepEqual(kw.musicInfo.types, [{ type: '128k', size: '4.39Mb' }, { type: 'flac', size: '20.1Mb' }]);
  const [kg] = await searchCatalog('kg', '海风', { fetchImpl: response(sample.kg) });
  assert.equal(kg.musicInfo.songmid, 123);
  assert.equal(kg.musicInfo.hash, hash);
  assert.equal((kg.musicInfo._types as Record<string, { hash: string }>)['320k'].hash, highHash);
  assert.equal(kg.artwork, 'https://imge.kugou.com/400/cover.jpg');
  const [tx] = await searchCatalog('tx', '海风', { fetchImpl: response(sample.tx) });
  assert.equal(tx.musicInfo.songmid, 'SongMid');
  assert.equal(tx.musicInfo.songId, 123);
  assert.equal(tx.musicInfo.strMediaMid, 'MediaMid');
  assert.equal(tx.musicInfo.albumMid, 'AlbumMid');
  assert.equal(tx.artist, '歌手甲、歌手乙');
  const [wy] = await searchCatalog('wy', '海风', { fetchImpl: response(sample.wy) });
  assert.equal(wy.musicInfo.songmid, 123);
  assert.deepEqual(wy.musicInfo.types, []);
  const [mg] = await searchCatalog('mg', '海风', { fetchImpl: response(sample.mg) });
  assert.equal(mg.musicInfo.copyrightId, 'CopyrightId');
  assert.equal(mg.musicInfo.contentId, 'ContentId');
  assert.equal(mg.musicInfo.songmid, undefined, 'an unrelated catalogue id must not masquerade as songId');
  assert.equal(mg.musicInfo.interval, null);
});

test('Kuwo requests the full public catalogue and preserves its real album cover and recording ID', async () => {
  let requested = new URL('https://example.test');
  const [song] = await searchCatalog('kw', '张碧晨', { fetchImpl: async input => {
    requested = new URL(String(input));
    const complete = ['vipver', 'show_copyright_off', 'newver', 'vermerge', 'issubtitle'].every(key => requested.searchParams.get(key) === '1');
    const row = complete
      ? { MUSICRID: 'MUSIC_6521981', SONGNAME: '年轮', ARTIST: '张碧晨', ALBUM: '花千骨 电视剧原声带', DURATION: 274, web_albumpic_short: '120/s4s74/39/372390067.jpg' }
      : { MUSICRID: 'MUSIC_52624636', SONGNAME: '凉凉 (DJ版)', ARTIST: '杨宗纬&张碧晨', DURATION: 315 };
    return new Response(JSON.stringify({ TOTAL: '1', abslist: [row] }));
  } });
  assert.equal(requested.searchParams.get('ver'), 'kwplayer_ar_9.2.2.1');
  assert.equal(requested.searchParams.get('cluster'), '0');
  assert.equal(requested.searchParams.get('strategy'), '2012');
  assert.equal(requested.searchParams.has('uid'), false);
  assert.equal(song.title, '年轮'); assert.equal(song.musicInfo.songmid, '6521981');
  assert.equal(song.album, '花千骨 电视剧原声带'); assert.equal(song.duration, 274);
  assert.equal(song.artwork, 'https://img4.kuwo.cn/star/albumcover/120/s4s74/39/372390067.jpg');
  for (const short of ['//outside.test/a.jpg', '120/../../outside.jpg', '120/a.jpg?redirect=https://outside.test']) {
    const [invalid] = await searchCatalog('kw', '海风', { fetchImpl: response({ ...sample.kw, abslist: [{ ...sample.kw.abslist[0], web_albumpic_short: short }] }) });
    assert.equal(invalid.artwork, undefined);
  }
});

test('Kugou groups preserve distinct recordings and remove duplicate ids', async () => {
  const first = sample.kg.data.lists[0];
  const grouped = { ...first, Grp: [first, { ...first, Audioid: 124, OriSongName: '海风（现场）' }] };
  const result = await searchCatalog('kg', '海风', { fetchImpl: response({ ...sample.kg, data: { lists: [grouped, first] } }) });
  assert.deepEqual(result.map(track => track.id), ['catalog:kg:123', 'catalog:kg:124']);
});

test('queries use encoded HTTPS requests without credentials and allow custom transport', async () => {
  let requested = '';
  const fetchImpl: typeof fetch = async (url, init) => {
    requested = String(url);
    assert.equal(init?.method, 'GET');
    assert.equal(init?.credentials, 'omit');
    assert.ok(init?.signal);
    return new Response(JSON.stringify(sample.kw));
  };
  await searchCatalog('kw', ' 空格 & # ? ', { fetchImpl });
  assert.equal(new URL(requested).protocol, 'https:');
  assert.equal(new URL(requested).searchParams.get('all'), '空格 & # ?');
  assert.equal(new URL(requested).hash, '');
});

test('empty catalogues are different from malformed or failed responses', async () => {
  const empty: Record<SourcePlatform, unknown> = {
    kw: { TOTAL: '0' }, kg: { status: 1, data: { total: 0 } },
    tx: { code: 0, data: { song: { totalnum: 0 } } },
    wy: { code: 200, result: { songCount: 0 } },
    mg: { code: '000000', songResultData: { totalCount: '0' } },
  };
  for (const platform of Object.keys(empty) as SourcePlatform[]) {
    assert.deepEqual(await searchCatalog(platform, '不存在', { fetchImpl: response(empty[platform]) }), []);
    await assert.rejects(searchCatalog(platform, '海风', { fetchImpl: response({ code: 403 }) }), CatalogSearchError);
  }
  await assert.rejects(searchCatalog('wy', '海风', { fetchImpl: response({ code: 200, result: {} }) }), /数据格式已变化/);
  await assert.rejects(searchCatalog('kw', '海风', { fetchImpl: response({ TOTAL: 1, abslist: [{ SONGNAME: '缺失标识' }] }) }), /缺少歌曲标识/);
  await assert.rejects(searchCatalog('kw', '海风', { fetchImpl: async () => new Response('blocked', { status: 403 }) }), /HTTP 403/);
  await assert.rejects(searchCatalog('kw', '海风', { fetchImpl: async () => new Response('<html>Verification</html>') }), /有效的歌曲数据/);
});

test('invalid input, cancelled requests and network failures never become empty success', async () => {
  let called = false;
  const fetchImpl: typeof fetch = async () => { called = true; throw new TypeError('network failure'); };
  await assert.rejects(searchCatalog('kw', ' ', { fetchImpl }), /1–120/);
  await assert.rejects(searchCatalog('kw', '歌'.repeat(121), { fetchImpl }), /1–120/);
  assert.equal(called, false);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(searchCatalog('kw', '海风', { signal: controller.signal, fetchImpl }), { name: 'AbortError' });
  assert.equal(called, false);
  await assert.rejects(searchCatalog('kw', '海风', { fetchImpl }), error => error instanceof CatalogSearchError && error.code === 'network');
  const active = new AbortController();
  const pending = searchCatalog('kw', '海风', {
    signal: active.signal,
    fetchImpl: async (_url, init) => new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })),
  });
  active.abort();
  await assert.rejects(pending, { name: 'AbortError' });
});

test('untrusted oversized responses and unsafe artwork URLs are rejected or omitted', async () => {
  await assert.rejects(searchCatalog('kw', '海风', { fetchImpl: async () => new Response('{}', { headers: { 'content-length': '3000000' } }) }), /响应过大/);
  await assert.rejects(searchCatalog('kw', '海风', { fetchImpl: async () => new Response(' '.repeat(2 * 1024 * 1024 + 1)) }), /响应过大/);
  await assert.rejects(searchCatalog('kw', '海风', { fetchImpl: async () => new Response('歌'.repeat(700000)) }), /响应过大/);
  const row = { ...sample.kg.data.lists[0], Image: 'javascript:alert(1)' };
  const [track] = await searchCatalog('kg', '海风', { fetchImpl: response({ ...sample.kg, data: { lists: [row] } }) });
  assert.equal(track.artwork, undefined);
  assert.equal(track.musicInfo.img, null);
});

test('all providers request the correct second page and expose end-of-results metadata', async () => {
  const expected: Record<SourcePlatform, [string, string]> = { kw: ['pn', '1'], kg: ['page', '2'], tx: ['p', '2'], wy: ['offset', '20'], mg: ['pageNo', '2'] };
  for (const platform of Object.keys(expected) as SourcePlatform[]) {
    let requested = '';
    const fetchImpl: typeof fetch = async url => {
      if (new URL(String(url)).pathname === '/api/song/detail') return new Response('{"code":200,"songs":[]}');
      requested = String(url);
      return new Response(JSON.stringify(sample[platform]));
    };
    const page = await searchCatalogPage(platform, '海风', { page: 2, fetchImpl });
    assert.equal(new URL(requested).searchParams.get(expected[platform][0]), expected[platform][1]);
    assert.equal(page.page, 2); assert.equal(page.total, 1); assert.equal(page.hasMore, false);
  }
  const first = sample.kw.abslist[0];
  const more = await searchCatalogPage('kw', '海风', { fetchImpl: response({ TOTAL: 21, abslist: [first] }) });
  assert.equal(more.hasMore, true, 'provider totals, not adapted recording counts, determine the next page');
  const end = await searchCatalogPage('kw', '海风', { page: 3, fetchImpl: response({ TOTAL: 100, abslist: [] }) });
  assert.equal(end.hasMore, false, 'an empty response terminates even if the provider total is stale');
  const unknown = await searchCatalogPage('kg', '海风', { fetchImpl: response({ status: 1, data: { lists: Array.from({ length: 20 }, () => sample.kg.data.lists[0]) } }) });
  assert.equal(unknown.total, null); assert.equal(unknown.hasMore, true);
  await assert.rejects(searchCatalogPage('kw', '海风', { page: 0 }), /页码/);
  await assert.rejects(searchCatalogPage('kw', '海风', { page: 1.5 }), /页码/);
  await assert.rejects(searchCatalogPage('kw', '海风', { page: 501 }), /页码/);
});

test('NetEase search fills only missing covers by song ID and keeps the original search order', async () => {
  const searchRow = sample.wy.result.songs[0];
  const covers = { first: 'https://p1.music.126.net/first==/1.jpg?param=400y400', second: 'https://p2.music.126.net/second==/2.jpg?param=400y400' };
  const requested: URL[] = [];
  const fetchImpl: typeof fetch = async input => {
    const url = new URL(String(input));
    requested.push(url);
    if (url.pathname === '/api/song/detail') return new Response(JSON.stringify({ code: 200, songs: [
      { id: 456, album: { picUrl: 'https://p2.music.126.net/second==/2.jpg' } },
      { id: 999, album: { picUrl: 'https://p2.music.126.net/unrequested==/9.jpg' } },
      { id: 123, album: { picUrl: 'https://p2.music.126.net/not-requested==/8.jpg' } },
      { id: 789, al: { picUrl: 'https://p2.music.126.net.example.test/incorrect==/3.jpg' } },
    ] }));
    const songs = [
      { ...searchRow, album: { ...searchRow.album, picUrl: 'http://p1.music.126.net/first==/1.jpg' } },
      { ...searchRow, id: 456, album: { ...searchRow.album, picId: 2 } },
      { ...searchRow, id: 789 },
    ];
    return new Response(JSON.stringify({ code: 200, result: { songCount: 25, songs } }));
  };
  const result = await searchCatalogPage('wy', '海风', { fetchImpl });
  assert.equal(result.total, 25); assert.equal(result.hasMore, true);
  assert.deepEqual(result.tracks.map(track => track.id), ['catalog:wy:123', 'catalog:wy:456', 'catalog:wy:789']);
  assert.deepEqual(result.tracks.map(track => track.artwork), [covers.first, covers.second, undefined]);
  assert.equal(result.tracks[1].musicInfo.songmid, 456);
  assert.equal(result.tracks[1].musicInfo.img, covers.second);
  assert.equal(toLibraryTrack(result.tracks[1]).cover, covers.second);
  assert.equal(requested.length, 2);
  assert.deepEqual(JSON.parse(requested[1].searchParams.get('ids')!), ['456', '789']);
});

test('NetEase song search still returns songs when the artwork endpoint fails or the image is missing', async () => {
  const fetchImpl: typeof fetch = async input => new URL(String(input)).pathname === '/api/song/detail'
    ? new Response('unavailable', { status: 503 })
    : new Response(JSON.stringify(sample.wy));
  const [song] = await searchCatalog('wy', '海风', { fetchImpl });
  assert.equal(song.id, 'catalog:wy:123');
  assert.equal(song.artwork, undefined);
  assert.equal(song.musicInfo.img, null);
});

test('public row adapters can import more than a search page while preserving unique recordings', async () => {
  const { parseCatalogRows } = await import('./catalog-search');
  const rows = Array.from({ length: 65 }, (_, index) => ({ ...sample.kw.abslist[0], MUSICRID: `MUSIC_${index + 1}` }));
  assert.equal(parseCatalogRows('kw', [...rows, rows[0], { SONGNAME: '缺失标识' }]).length, 65);
});
