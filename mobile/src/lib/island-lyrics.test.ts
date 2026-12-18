/// <reference types="node" />
import assert from 'node:assert/strict';
import test from 'node:test';
import { parseLrc } from './lyrics';
import { islandTimeline } from './media-lyrics';

test('NiceAperture receives one primary line per cue, preserving blank breaks and original lyrics', () => {
  const lyrics = parseLrc('[00:01]一行\n[00:01]translation\n[00:03]\n[00:06]末行');
  assert.deepEqual(islandTimeline(lyrics, 0), { times: [1, 3, 6], lines: ['一行', '', '末行'] });
  assert.equal(lyrics.lines[0].text, '一行\ntranslation');
});
test('user delay and LRC offsets apply once, pre-roll collapses to last applicable line', () => {
  const lyrics = parseLrc('[offset:+250]\n[00:00.500]甲\n[00:01.000]乙\n[00:01.567]丙');
  assert.deepEqual(islandTimeline(lyrics, -1), { times: [0, .317], lines: ['乙', '丙'] });
  assert.deepEqual(islandTimeline(lyrics, .5).times, [.75, 1.25, 1.817]);
});
test('disabled, missing and unsynced lyrics clear the subtitle override', () => {
  for (const document of [undefined, parseLrc('纯文本歌词')]) {
    assert.deepEqual(islandTimeline(document, 0), { times: [], lines: [] });
  }
});
test('length cap does not split non-BMP characters', () => {
  assert.equal(islandTimeline(parseLrc('[00:00]' + '🎵'.repeat(270)), 0).lines[0], '🎵'.repeat(256));
});
