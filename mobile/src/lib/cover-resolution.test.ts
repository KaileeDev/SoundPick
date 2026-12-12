import assert from 'node:assert/strict';
import test from 'node:test';
import { highResolutionCover, playerCoverChoices } from './cover-resolution';

test('large Kuwo and Kugou artwork retains the exact image identity while requesting 1000px', () => {
  assert.equal(highResolutionCover('https://img4.kuwo.cn/star/albumcover/120/s4s74/39/372390067.jpg'), 'https://img4.kuwo.cn/star/albumcover/1000/s4s74/39/372390067.jpg');
  assert.equal(highResolutionCover('https://img3.kuwo.cn/star/albumcover/500/a/b.jpg?x=1'), 'https://img3.kuwo.cn/star/albumcover/1000/a/b.jpg?x=1');
  assert.equal(highResolutionCover('https://imge.kugou.com/stdmusic/400/20250207/cover.jpg'), 'https://imge.kugou.com/stdmusic/1000/20250207/cover.jpg');
  assert.equal(highResolutionCover('https://imgessl.kugou.com/stdmusic/120/cover.jpg'), 'https://imgessl.kugou.com/stdmusic/1000/cover.jpg');
});

test('NetEase album artwork upgrades the same CDN image for a large player', () => {
  const image = 'https://p2.music.126.net/album==/2899412164997218.jpg';
  assert.equal(highResolutionCover(image + '?param=400y400'), image + '?param=1000y1000');
  assert.equal(highResolutionCover(image), image);
});

test('Retina-sized players request 1500px for the same artwork without downgrading large images', () => {
  const kugou = 'https://imge.kugou.com/stdmusic/400/20250125/20250125121806952929.jpg';
  const netease = 'https://p2.music.126.net/album==/2899412164997218.jpg?param=1000y1000';
  assert.equal(highResolutionCover(kugou, 1277), kugou.replace('/400/', '/1500/'));
  assert.equal(highResolutionCover(netease, 1277), netease.replace('1000y1000', '1500y1500'));
  assert.equal(highResolutionCover(kugou.replace('/400/', '/2000/'), 1277), kugou.replace('/400/', '/2000/'));
});

test('originals, local assets and unrecognized hosts or image paths are never rewritten', () => {
  for (const cover of ['coast', '', 'data:image/jpeg;base64,aGVsbG8=', 'file:///tmp/album.jpg', 'https://img4.kuwo.cn/star/albumcover/1000/a.jpg', 'https://imge.kugou.com/stdmusic/2000/a.jpg', 'https://img4.kuwo.cn/wmvpic/120/a.jpg', 'https://img4.kuwo.cn.evil.test/star/albumcover/120/a.jpg', 'https://user:password@img4.kuwo.cn/star/albumcover/120/a.jpg', 'https://images.example.test/120/a.jpg']) assert.equal(highResolutionCover(cover), cover);
});

test('player starts with the largest useful image and never tries a fallback twice', () => {
  const small = 'https://img4.kuwo.cn/star/albumcover/120/a.jpg?version=1';
  const large = small.replace('/120/', '/1000/'), retina = small.replace('/120/', '/1500/');
  assert.deepEqual(playerCoverChoices(small, 1000), [large, small]);
  assert.deepEqual(playerCoverChoices(small, 1001), [retina, large, small]);
  assert.deepEqual(playerCoverChoices(large, 1200), [retina, large]);
  for (const cover of [retina, 'forest', 'data:image/jpeg;base64,aGVsbG8=', 'https://example.org/120/album.jpg']) {
    assert.deepEqual(playerCoverChoices(cover, 1200), [cover]);
  }
});
