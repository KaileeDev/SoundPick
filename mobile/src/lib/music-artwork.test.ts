import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { artworkSongName, fetchMusicArtwork, isMusicArtworkURL } from './music-artwork';
const response = (rows: unknown[]) => (async () => new Response(JSON.stringify({ code: 0, data: { song: { list: rows } } }))) as typeof fetch;
test('artist portraits match the requested singer rather than the first collaborator', async () => {
  const rows = [{ singer: [{ name: '其他人', mid: '000OTHER0000' }, { name: 'G-DRAGON (权志龙)', mid: '000t2qd13dLpae' }] }];
  assert.equal(await fetchMusicArtwork({ kind: 'artist', name: 'G-DRAGON' }, response(rows)), 'https://y.gtimg.cn/music/photo_new/T001R500x500M000000t2qd13dLpae.jpg');
  assert.equal(await fetchMusicArtwork({ kind: 'artist', name: '邓紫棋' }, response(rows)), '');
  assert.equal(await fetchMusicArtwork({ kind: 'artist', name: '鄧紫棋' }, response([{ singer: [{ name: 'G.E.M.邓紫棋', mid: '001fNHEf1SFEFN' }] }])), 'https://y.gtimg.cn/music/photo_new/T001R500x500M000001fNHEf1SFEFN.jpg');
});
test('album artwork keeps song/artist identity and ignores explanatory theme-song suffixes', async () => {
  const rows = [{ songname: '诗画中国', albummid: '000ALBUM0000', singer: [{ name: '许嵩' }, { name: '谭维维' }] }];
  assert.equal(await fetchMusicArtwork({ kind: 'album', name: '诗画中国-《诗画中国》节目主题曲', artist: '许嵩&谭维维' }, response(rows)), 'https://y.gtimg.cn/music/photo_new/T002R500x500M000000ALBUM0000.jpg');
  assert.equal(await fetchMusicArtwork({ kind: 'album', name: '诗画中国', artist: '其他人' }, response(rows)), '');
  assert.equal(await fetchMusicArtwork({ kind: 'album', name: '诗画中国 (Live)', artist: '许嵩' }, response(rows)), '');
});
test('artwork lookup rejects oversized responses and never follows a metadata image URL', async () => {
  const huge = (async () => new Response('{}', { headers: { 'content-length': '600000' } })) as typeof fetch;
  await assert.rejects(fetchMusicArtwork({ kind: 'artist', name: '许嵩' }, huge), /过大/);
  assert.equal(await fetchMusicArtwork({ kind: 'artist', name: '许嵩' }, response([{ singer: [{ name: '许嵩', mid: 'https://private.invalid/image.jpg' }] }])), '');
});

test('missing QQ artwork falls back to matching Kugou metadata without using another singer or recording', async () => {
  const wanted = 'https://imge.kugou.com/stdmusic/400/20240101/wanted.jpg';
  const calls: string[] = [];
  const fetcher = (async input => {
    const url = new URL(String(input)); calls.push(url.href);
    if (url.hostname === 'c.y.qq.com') return new Response(JSON.stringify({ code: 0, data: { song: { list: [{ songname: '同名歌曲', albummid: 'WRONGALBUM', singer: [{ name: '甲' }] }] } } }));
    const rows = [
      { title: '同名歌曲', artist: '丙', cover: 'https://imge.kugou.com/stdmusic/400/wrong.jpg' },
      { title: '同名歌曲 (Live)', artist: '甲、乙', cover: 'https://imge.kugou.com/stdmusic/400/live.jpg' },
      { title: '同名歌曲', artist: '甲、乙', cover: wanted },
    ];
    return new Response(JSON.stringify({ status: 1, data: { total: 3, lists: rows.map((row, index) => ({ Audioid: index + 1, FileHash: String(index + 1).padStart(32, '0'), OriSongName: row.title, SingerName: row.artist, Image: row.cover })) } }));
  }) as typeof fetch;
  assert.equal(await fetchMusicArtwork({ kind: 'album', name: '同名歌曲', artist: '甲&乙' }, fetcher), wanted);
  assert.equal(calls.length, 2);
  assert.equal(await fetchMusicArtwork({ kind: 'album', name: '同名歌曲', artist: '甲&乙' }, fetcher, [wanted]), '');
  assert.notEqual(artworkSongName('同名歌曲'), artworkSongName('同名歌曲 (Live)'));
});

test('artist recovery accepts the requested singer portrait rather than an album from a collaborator', async () => {
  const cover = 'https://singerimg.kugou.com/uploadpic/softhead/400/20240325/singer.jpg';
  const fetcher = (async input => new URL(String(input)).hostname === 'c.y.qq.com'
    ? new Response('{}', { status: 503 })
    : new Response(JSON.stringify({ status: 1, data: { total: 1, lists: [{ Audioid: 1, FileHash: '0'.repeat(32), OriSongName: '其他歌曲', SingerName: '甲', Image: cover }] } }))) as typeof fetch;
  assert.equal(await fetchMusicArtwork({ kind: 'artist', name: '甲' }, fetcher), cover);
  assert.equal(await fetchMusicArtwork({ kind: 'artist', name: '乙' }, fetcher), '');
  assert.equal(isMusicArtworkURL(cover), true);
  assert.equal(isMusicArtworkURL('https://singerimg.kugou.com.evil.test/uploadpic/softhead/400/a.jpg'), false);
  assert.equal(isMusicArtworkURL('https://localhost/private.jpg'), false);
});
