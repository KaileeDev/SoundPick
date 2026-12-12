/// <reference types="node" />
import assert from 'node:assert/strict';
import test from 'node:test';
import { libraryAlbums } from './albums';
import { Track } from './model';
const track = (id: string, album: string, artist = '歌手甲', info?: Record<string, unknown>): Track => ({ id, album, artist, title: id, cover: 'coast', source: 'demo', duration: 48, musicInfo: info });

test('album grouping keeps different artists separate and maintains the real track order', () => {
  const tracks = [track('a', ' 同名专辑 '), track('b', '同名专辑', '歌手乙'), track('c', '同名专辑')];
  const albums = libraryAlbums(tracks);
  assert.equal(albums.length, 2);
  assert.deepEqual(albums[0].trackIds, ['a', 'c']);
  assert.deepEqual(albums[1].trackIds, ['b']);
  assert.equal(tracks[0].album, ' 同名专辑 ');
});

test('compilation album artists group tracks without changing the individual performers', () => {
  const albums = libraryAlbums([track('a', '合辑', '歌手甲', { albumArtist: '群星' }), track('b', '合辑', '歌手乙', { albumArtist: '群星' })]);
  assert.equal(albums.length, 1);
  assert.equal(albums[0].artist, '群星');
  assert.deepEqual(albums[0].tracks.map(t => t.artist), ['歌手甲', '歌手乙']);
});

test('album links survive track reordering and missing tags stay readable without combining unrelated artists', () => {
  const tracks = [track('a', '', '歌手甲'), track('b', 'Ｓｏｕｎｄ', '歌手乙'), track('c', 'Sound', '歌手乙'), track('d', '', '歌手乙')];
  const albums = libraryAlbums(tracks), reversed = libraryAlbums([...tracks].reverse());
  assert.equal(albums.length, 3);
  assert.equal(albums[0].name, '未知专辑');
  assert.equal(albums[1].tracks.length, 2);
  assert.deepEqual(new Set(albums.map(a => a.id)), new Set(reversed.map(a => a.id)));
  assert.equal(libraryAlbums(tracks.filter(t => t.id !== 'b' && t.id !== 'c')).length, 2);
});
