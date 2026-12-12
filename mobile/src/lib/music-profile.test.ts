import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { decodeProfile, matchesArtist, personalMix } from './music-profile';
import { Track } from './model';
const song = (id: string, artist: string, title = id): Track => ({ id, artist, title, album: '', cover: 'coast', duration: 48, source: 'demo' });
test('taste mix deduplicates recordings and mixes artists without changing library order', () => {
  const tracks = [song('a', '甲'), song('a-other', '甲', 'a'), song('b', '甲'), song('c', '乙'), song('d', '丙')];
  const mix = personalMix(tracks, new Set(['c']), ['c'], [{ id: 'artist-a', name: '甲', image: '', addedAt: 1 }]);
  assert.equal(mix[0].artist, '甲');
  assert.notEqual(mix[1].artist, '甲');
  assert.equal(mix.filter(t => t.title === 'a').length, 1);
  assert.equal(tracks.length, 5);
  assert.equal(matchesArtist(song('collab', '许嵩、何曼婷'), '何曼婷'), true);
  assert.equal(matchesArtist(song('other', '张国荣翻唱合集'), '张国荣'), false);
});
test('damaged profile is recoverable and duplicate artists are collapsed', () => {
  assert.deepEqual(decodeProfile('not-json').artists, []);
  assert.deepEqual(decodeProfile('null').artists, []);
  const restored = decodeProfile(JSON.stringify({ name: '听众', avatar: '', artists: [{ id: 'a', name: 'G-DRAGON', image: '', addedAt: 1 }, { id: 'b', name: 'G DRAGON', addedAt: 2 }], mix: [null] }));
  assert.equal(restored.artists.length, 1);
  assert.equal(restored.name, '听众');
  assert.equal(restored.mix.length, 0);
});
