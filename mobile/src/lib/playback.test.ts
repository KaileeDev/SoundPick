import test from 'node:test';
import assert from 'node:assert/strict';
import { canSlowProgress, decodePlayerSnapshot, incompleteAudioError, IncompleteAudioError, PlaybackStallMonitor, PlayingClock, progressSaveInterval, previousPlayed, pushPlayHistory, waitForPlayback } from './playback';
import { Track } from './model';
const tracks: Track[] = ['a', 'b', 'c'].map(id => ({ id, title: id, artist: '', album: '', duration: 48, source: 'demo', cover: 'coast' }));
test('playback restoration preserves queue/order/progress and discards missing tracks and corrupt state', () => {
  const raw = { version: 1, currentId: 'b', queueIds: ['c', 'b', 'deleted', 'b'], position: 23.5, mode: 'shuffle', volume: .3, historyIds: ['a','deleted'], updatedAt: 1 };
  const state = decodePlayerSnapshot(JSON.stringify(raw), tracks)!;
  assert.deepEqual(state.queueIds, ['c','b']); assert.deepEqual(state.historyIds, ['a']); assert.equal(state.position, 23.5);
  assert.equal(state.lastPlayedId, 'b');
  assert.equal(decodePlayerSnapshot(JSON.stringify({...raw,lastPlayedId:'a'}), tracks)?.lastPlayedId, 'a');
  assert.equal(decodePlayerSnapshot(JSON.stringify({...raw,lastPlayedId:null}), tracks)?.lastPlayedId, null);
  assert.equal(decodePlayerSnapshot(JSON.stringify({...raw,nextTrackId:'c'}), tracks)?.nextTrackId, 'c');
  for (const nextTrackId of ['deleted', 'a', 'b', null]) assert.equal(decodePlayerSnapshot(JSON.stringify({...raw,nextTrackId}), tracks)?.nextTrackId, null);
  for (const patch of [{currentId:'missing'}, {position:-1}, {volume:2}, {mode:'invalid'}, {queueIds:'bad'}]) assert.equal(decodePlayerSnapshot(JSON.stringify({...raw,...patch}), tracks), null);
});
test('previous in shuffle follows actual history, including after a deleted song', () => {
  let history = pushPlayHistory([], 'a', 'c'); history = pushPlayHistory(history, 'c', 'b');
  const previous = previousPlayed(history, 'b', tracks)!;
  assert.equal(previous.track.id, 'c'); assert.deepEqual(previous.history, ['a']);
  assert.equal(previousPlayed([...history, 'deleted'], 'b', tracks)?.track.id, 'c');
  assert.equal(previousPlayed([], 'a', tracks), null);
  assert.deepEqual(pushPlayHistory(['a'], 'a', 'c'), ['a'], 'canceled targets never duplicate the last successfully played song');
});
test('private playback snapshots keep unplayed online queue entries without adding them to the library', () => {
  const online: Track = { id: 'catalog:kg:unplayed', title: '未播放的下一首', artist: '许嵩', album: '', cover: 'coast', duration: 238, source: 'custom', platform: 'kg', musicInfo: { songmid: 'unplayed' } };
  const raw = { version: 1, currentId: 'a', queueIds: ['a', online.id], queueTracks: [online, { ...online, id: 'invalid', source: 'url', url: 'javascript:alert(1)' }], position: 12, mode: 'order', volume: .5, historyIds: [], updatedAt: 1 };
  const state = decodePlayerSnapshot(JSON.stringify(raw), tracks)!;
  assert.deepEqual(state.queueIds, ['a', online.id]); assert.deepEqual(state.queueTracks, [online]);
  assert.equal(tracks.length, 3);
  assert.deepEqual(decodePlayerSnapshot(JSON.stringify(raw), tracks, new Set([online.id]))?.queueIds, ['a']);
  assert.equal(decodePlayerSnapshot(JSON.stringify({ ...raw, currentId: online.id }), tracks, new Set([online.id])), null);
  assert.equal(decodePlayerSnapshot(JSON.stringify({ ...raw, queueTracks: {} }), tracks), null);
  assert.equal(decodePlayerSnapshot(JSON.stringify({ ...raw, queueTracks: Array(10001).fill(online) }), tracks), null);
});
test('loading is not playing; canceled old waits cannot complete a newer play request', async () => {
  const old = new AbortController(); const state = { isLoaded: false, playing: false, isBuffering: true };
  const result = waitForPlayback(() => state, old.signal, 'playing', 1000);
  old.abort(); await assert.rejects(result, {name:'AbortError'});
  state.isLoaded = true;
  await assert.rejects(waitForPlayback(() => state, new AbortController().signal, 'playing', 20), /超时/);
  state.playing = true; state.isBuffering = false;
  await waitForPlayback(() => state, new AbortController().signal, 'playing', 20);
});

test('a stale buffering flag does not keep advancing audio in startup forever', async () => {
  let time = 0;
  await waitForPlayback(() => ({ isLoaded: true, playing: true, isBuffering: true, currentTime: time += .2 }), new AbortController().signal, 'playing', 500);
});

test('short previews fail before playback success while legitimate short recordings remain playable', async () => {
  for (const actual of [11, 29, 60, 120]) {
    assert.ok(incompleteAudioError(274, actual) instanceof IncompleteAudioError);
    await assert.rejects(waitForPlayback(() => ({ isLoaded: true, playing: true, duration: actual }), new AbortController().signal, 'loaded', 1000, 274), /不完整音频/);
  }
  for (const [expected, actual] of [[274, 274.5], [274, 270], [29, 29], [48, 48], [274, 0], [274, Infinity], [0, 29]]) assert.equal(incompleteAudioError(expected, actual), null);
  await waitForPlayback(() => ({ isLoaded: true, duration: 29 }), new AbortController().signal, 'loaded', 1000, 29);
  let reads = 0;
  await assert.rejects(waitForPlayback(() => ({ isLoaded: true, duration: ++reads > 1 ? 29 : 0 }), new AbortController().signal, 'loaded', 1000, 274), /只返回 29 秒/);
  await assert.rejects(waitForPlayback(() => ({ isLoaded: true, playing: true, duration: 0 }), new AbortController().signal, 'playing', 20, 274), /超时/);
});

test('buffering only appears after a sustained stall and recovery uses actual clock progress', () => {
  const monitor = new PlaybackStallMonitor();
  const status = { isLoaded: true, playing: true, isBuffering: true, currentTime: 10 };
  assert.equal(monitor.sample(status, true, 0).buffering, false);
  assert.equal(monitor.sample(status, true, 749).buffering, false);
  assert.equal(monitor.sample(status, true, 750).buffering, true);
  assert.equal(monitor.sample(status, true, 7999).timedOut, false);
  assert.equal(monitor.sample(status, true, 8000).timedOut, true);
  status.currentTime = 10.5;
  assert.equal(monitor.sample(status, true, 8100).buffering, false);
  for (let i = 1; i <= 20; i++) {
    status.currentTime += .5;
    assert.equal(monitor.sample(status, true, 8100 + i * 500).timedOut, false);
  }
  assert.equal(monitor.sample(status, false, 30_000).buffering, false, 'pause/cancel cannot leave a buffering warning');
  assert.equal(monitor.sample(status, true, 30_001).buffering, false, 'a new attempt gets its own stall interval');
  assert.equal(monitor.sample({ ...status, error: 'failed' }, true, 40_000).buffering, false);
});

test('a time mix can stop on completion after reopening, only for its own ordered queue', () => {
  const raw = { version: 1, currentId: 'b', queueIds: ['a','b'], position: 2, mode: 'order', volume: .8, historyIds: [], playOnce: true };
  const decode = (patch: object) => decodePlayerSnapshot(JSON.stringify({ ...raw, ...patch }), tracks);
  assert.equal(decode({})?.playOnce, true);
  for (const patch of [{ playOnce: 'true' }, { playOnce: undefined }, { mode: 'repeat' }, { queueIds: ['a'] }]) {
    assert.equal(decode(patch)?.playOnce, undefined);
  }
});

test('background readiness can arrive before the next JS timer tick and releases listeners', async () => {
  const state = { isLoaded: false, playing: false };
  const listeners = new Set<() => void>();
  const subscribe = (check: () => void) => {
    listeners.add(check);
    return { remove: () => { listeners.delete(check); } };
  };
  const controller = new AbortController();
  const loaded = waitForPlayback(() => state, controller.signal, 'loaded', 1000, 0, subscribe);
  assert.equal(listeners.size, 1);
  state.isLoaded = true;
  listeners.forEach(fn => fn());
  assert.equal(listeners.size, 0);
  await loaded;
  const play = waitForPlayback(() => state, controller.signal, 'playing', 1000, 0, subscribe);
  controller.abort();
  await assert.rejects(play, { name: 'AbortError' });
  assert.equal(listeners.size, 0);
});

test('Android mid-song rebuffering is monitored even when the decoder temporarily drops isLoaded', () => {
  const monitor = new PlaybackStallMonitor();
  const stalled = { isLoaded: false, playing: true, isBuffering: true, currentTime: 15 };
  monitor.sample(stalled, true, 0);
  assert.equal(monitor.sample(stalled, true, 8000).timedOut, true);
  assert.equal(monitor.sample({ ...stalled, currentTime: 16 }, true, 8100).buffering, false);
  assert.equal(monitor.sample({ ...stalled, playing: false }, true, 18000).timedOut, false);
});

test('iOS buffering while paused cannot cause a timeout, genuine waiting can recover', () => {
  const monitor = new PlaybackStallMonitor();
  const paused = { isLoaded: true, playing: false, timeControlStatus: 'paused', isBuffering: true, currentTime: 12 };
  const waiting = { ...paused, timeControlStatus: 'waitingToPlayAtSpecifiedRate' };
  monitor.sample(waiting, true, 0);
  assert.equal(monitor.sample(paused, true, 9000).timedOut, false);
  monitor.sample(waiting, true, 10000);
  assert.equal(monitor.sample(waiting, true, 18000).timedOut, true);
  assert.equal(monitor.sample(waiting, false, 19000).buffering, false);
});

test('a ready decoder reporting playback must actually advance before the clock deadline', () => {
  const clock = new PlayingClock();
  const ready = { currentTime: 39.646, isLoaded: true, playing: true };
  for (const time of [0, 1500, 3000, 4500, 5999]) assert.equal(clock.frozen(ready, time), false);
  assert.equal(clock.frozen(ready, 6000), true);
  assert.equal(clock.frozen({ ...ready, currentTime: 39.72 }, 6001), false);
  for (let i = 1; i <= 1000; i++) {
    assert.equal(clock.frozen({ ...ready, currentTime: 39.72 + i * .06 }, 6001 + i * 1500), false);
  }
});

test('suspended JS, seeks, manual pause, focus loss and buffering never count as a frozen decoder', () => {
  const ready = { currentTime: 17, isLoaded: true, playing: true };
  for (const interruption of [{ playing: false }, { isLoaded: false }, { isBuffering: true },
    { timeControlStatus: 'paused' }, { error: 'failed' }, { currentTime: 15 }, { currentTime: NaN }]) {
    const clock = new PlayingClock();
    for (const at of [0, 2000, 4000]) assert.equal(clock.frozen(ready, at), false);
    assert.equal(clock.frozen({ ...ready, ...interruption }, 6000), false);
    assert.equal(clock.frozen(ready, 7000), false);
    assert.equal(clock.frozen(ready, 60000), false);
    assert.equal(clock.frozen(ready, 60001), false);
    assert.equal(clock.frozen(ready, 42), false);
  }
});

test('only active background playback reduces the periodic persistence rate', () => {
  assert.equal(progressSaveInterval(false, true), 5000);
  assert.equal(progressSaveInterval(true, true), 10000);
  assert.equal(progressSaveInterval(true, false), 5000);
});

test('twelve simulated hours of background progress retain freeze detection after many wraps and suspension', () => {
  const clock = new PlayingClock();
  const sample = { isLoaded: true, playing: true, currentTime: 0 };
  let now = 0, checkpoints = 0, lastSave = 0;
  for (let i = 0; i < 900; i++) {
    for (let position = 0; position < 48; position += 2) {
      sample.currentTime = position;
      if (i === 480 && position === 8) now += 30_000;
      assert.equal(clock.frozen(sample, now), false);
      if (now - lastSave >= progressSaveInterval(true, true)) {
        lastSave = now; checkpoints++;
      }
      now += 2000;
    }
    clock.reset();
  }
  assert.equal(now, 12 * 3600_000 + 30_000);
  assert.ok(checkpoints >= 4319 && checkpoints <= 4321);
  for (const dt of [0, 2000, 4000]) assert.equal(clock.frozen(sample, now + dt), false);
  assert.equal(clock.frozen(sample, now + 6000), true);
  assert.equal(clock.frozen({ ...sample, playing: false }, now + 8000), false);
});

test('timed sleep uses fewer background ticks but restores precision before expiry', () => {
  for (const duration of [900000, 1800000, 3600000]) {
    let ticks = 0;
    for (let ms = 0; ms < duration; ticks++) ms += canSlowProgress('background', false, duration, ms) ? 2000 : 500;
    assert.equal(ticks, (duration - 12000) / 2000 + 24);
    assert.equal(canSlowProgress('background', false, duration, duration - 12000), false);
    assert.equal(canSlowProgress('background', false, duration, duration), false);
  }
  assert.equal(canSlowProgress('background', false, null, 1), true);
  assert.equal(canSlowProgress('background', true, null, 1), false);
  assert.equal(canSlowProgress('active', false, 60000, 1), false);
  assert.equal(canSlowProgress('inactive', false, 60000, 1), false);
});

test('a paused clock jump and delayed callbacks do not confirm startup', async () => {
  let emit!: () => void, reads = 0, removed = 0;
  const state = { isLoaded: true, playing: false, timeControlStatus: 'paused', currentTime: 1 };
  const pending = waitForPlayback(() => { reads++; return state; }, new AbortController().signal,
    'playing', 1000, 0, fn => { emit = fn; return { remove: () => { removed++; } }; });
  state.currentTime = 1.75;
  emit();
  assert.equal(removed, 0);
  state.timeControlStatus = 'playing'; state.playing = true;
  emit(); await pending; emit();
  assert.deepEqual([removed, reads], [1, 3]);
});

test('a lost ready notification still resolves through polling and removes its listener', async () => {
  let removed = 0, reads = 0;
  await waitForPlayback(() => ({ isLoaded: ++reads >= 3 }), new AbortController().signal,
    'loaded', 1200, 0, () => ({ remove: () => { removed++; } }));
  assert.deepEqual([removed, reads], [1, 3]);
});

test('unavailable native listener falls back to polling and repeated events cannot postpone timeout', async () => {
  let reads = 0, removed = 0;
  await waitForPlayback(() => ({ isLoaded: ++reads === 2 }), new AbortController().signal, 'loaded', 800, 0,
    () => { throw new Error('unavailable'); });
  let emit!: () => void;
  const pending = waitForPlayback(() => ({ isLoaded: false }), new AbortController().signal, 'loaded', 120, 0,
    fn => { emit = fn; return { remove: () => { removed++; } }; });
  const interval = setInterval(() => emit(), 15);
  try { await assert.rejects(pending, /超时/); } finally { clearInterval(interval); }
  assert.equal(removed, 1);
});
