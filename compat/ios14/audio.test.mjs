import assert from 'node:assert/strict';
import vm from 'node:vm';
import { build } from '../../mobile/node_modules/esbuild/lib/main.js';
import { fileURLToPath } from 'node:url';

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('./module/audio.ts', import.meta.url))], bundle: true, write: false,
  platform: 'node', format: 'cjs', external: ['react', 'expo-asset', 'expo-modules-core'], logLevel: 'silent',
});
const calls = [], listeners = new Set(), assets = new Map(), seeks = [];
const native = { __expo_module_name__: 'YinxinleLegacy' };
for (const name of ['audioCreate', 'audioReplace', 'audioPlay', 'audioPause', 'audioEconomy', 'audioVolume', 'audioLockScreen', 'audioDispose', 'setAudioMode']) {
  native[name] = (...args) => { calls.push([name, ...args]); };
}
native.audioSeek = (...args) => { calls.push(['audioSeek', ...args]); return new Promise(resolve => seeks.push(resolve)); };
const module = { exports: {} };
const mocks = {
  react: { useEffect() {}, useState(fn) { return [fn(), () => {}]; }, useSyncExternalStore(_sub, get) { return get(); } },
  'expo-asset': { Asset: { fromModule(id) { const asset = assets.get(id); if (!asset) throw Error('bad asset'); return asset; } } },
  'expo-modules-core': {
    requireNativeModule(name) { assert.equal(name, 'YinxinleLegacy'); return native; },
    EventEmitter: class { addListener(name, fn) { assert.equal(name, 'audioStatus'); listeners.add(fn); return { remove() { listeners.delete(fn); } }; } },
  },
};
vm.runInNewContext(outputFiles[0].text, { module, exports: module.exports, require: name => mocks[name], console, Promise, Date, Set, Object, Number, Error });
const { LegacyAudioPlayer, setAudioModeAsync, useAudioPlayerStatus } = module.exports;
const flush = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };
let passed = 0;
async function test(name, fn) { await fn(); passed++; console.log('PASS ' + name); }
function emit(player, data = {}) {
  const event = { id: player.id, generation: player.currentStatus.generation, currentTime: 0, duration: 48, isLoaded: true, playing: false, didJustFinish: false, isBuffering: false, error: null, ...data };
  for (const fn of listeners) fn(event);
}
const player = new LegacyAudioPlayer({ updateInterval: 500 });
await test('commit-only creation and stable equal snapshots', async () => {
  assert.equal(calls.length, 0); player.mount(); assert.deepEqual(calls[0], ['audioCreate', player.id, 500]);
  emit(player); const first = player.currentStatus; emit(player); assert.equal(player.currentStatus, first); assert.equal(useAudioPlayerStatus(player), first);
});
await test('id and generation isolate replaced streams', async () => {
  player.replace('https://a.example/a.mp3'); const generation = player.currentStatus.generation;
  emit(player, { id: 'other', playing: true }); emit(player, { generation: generation - 1, playing: true }); assert.equal(player.isLoaded, false);
  emit(player, { currentTime: 12, playing: true }); assert.equal(player.currentTime, 12); assert.equal(player.playing, true);
});
await test('route loss reaches pending work and cannot stick to a later play request', async () => {
  player.setSoundPickEconomy(true);
  assert.deepEqual(calls.at(-1), ['audioEconomy', player.id, true]);
  emit(player, { soundPickInterrupted: true, soundPickRouteLost: true });
  assert.equal(player.currentStatus.soundPickRouteLost, true);
  const before = player.currentStatus;
  emit(player, { soundPickInterrupted: true, soundPickRouteLost: true });
  assert.notEqual(player.currentStatus, before);
  player.play();
  assert.equal(player.currentStatus.soundPickRouteLost, false);
  assert.equal(player.currentStatus.soundPickInterrupted, false);
  emit(player, { soundPickInterrupted: true, soundPickRouteLost: true, generation: before.generation - 1 });
  assert.equal(player.currentStatus.soundPickRouteLost, false);
  player.setSoundPickEconomy(false);
  player.pause();
});
await test('late Asset downloads cannot replace the new song', async () => {
  let releaseA, releaseB;
  assets.set(1, { uri: 'file:///a.wav', localUri: 'file:///a.wav', downloadAsync: () => new Promise(resolve => { releaseA = resolve; }) });
  assets.set(2, { uri: 'file:///b.wav', localUri: 'file:///b.wav', downloadAsync: () => new Promise(resolve => { releaseB = resolve; }) });
  player.replace(1); player.replace(2); releaseB(); await flush(); const before = calls.filter(call => call[0] === 'audioReplace').length;
  releaseA(); await flush(); assert.equal(calls.filter(call => call[0] === 'audioReplace').length, before); assert.equal(calls.filter(call => call[0] === 'audioReplace').at(-1)[2], 'file:///b.wav');
});
await test('old Asset failure does not poison replacement status', async () => {
  let rejectOld; assets.set(3, { uri: 'file:///old.wav', downloadAsync: () => new Promise((_resolve, reject) => { rejectOld = reject; }) });
  player.replace(3); player.replace('file:///new.wav'); emit(player, { currentTime: 7 }); rejectOld(Error('old failure')); await flush();
  assert.equal(player.currentStatus.error, null); assert.equal(player.currentTime, 7);
});
await test('seek promises reject superseded seek and preserve measured position', async () => {
  const old = player.seekTo(4), oldAssertion = assert.rejects(old, /取消/), current = player.seekTo(12);
  seeks.shift()(true); seeks.shift()(true); await oldAssertion; await current; assert.equal(player.currentTime, 7);
  const replaced = player.seekTo(20), replacedAssertion = assert.rejects(replaced, /取消/); player.replace('file:///after.wav'); seeks.shift()(true); await replacedAssertion;
});
await test('playback event, failure, volume and lock metadata surface', async () => {
  let observed; const subscription = player.addListener('playbackStatusUpdate', status => { observed = status; });
  emit(player, { playing: true, currentTime: 8, isBuffering: true }); assert.equal(observed.playing, true); player.pause(); assert.equal(player.playing, false);
  player.volume = 10; assert.equal(player.volume, 1); player.volume = NaN; assert.equal(player.volume, 1);
  player.setActiveForLockScreen(true, { title: 'x'.repeat(600), artist: 'artist' }); assert.equal(calls.at(-1)[3].title.length, 512);
  emit(player, { error: 'native failure', isLoaded: false, playing: false }); assert.equal(player.currentStatus.error, 'native failure'); subscription.remove();
});
await test('seek forwards millisecond tolerances, including zero for exact repeat', async () => {
  const seek = player.seekTo(9, 0, 0);
  assert.deepEqual(calls.at(-1), ['audioSeek', player.id, 9, 0, 0]);
  seeks.shift()(true); await seek;
  const flexible = player.seekTo(15, 80, 120);
  assert.deepEqual(calls.at(-1), ['audioSeek', player.id, 15, 80, 120]);
  seeks.shift()(true); await flexible;
});
await test('time control changes are observable without clock changes', async () => {
  emit(player, { isBuffering: true, timeControlStatus: 'waitingToPlayAtSpecifiedRate' });
  const waiting = player.currentStatus;
  assert.equal(waiting.timeControlStatus, 'waitingToPlayAtSpecifiedRate');
  emit(player, { isBuffering: true, timeControlStatus: 'paused' });
  assert.notEqual(player.currentStatus, waiting);
  assert.equal(player.currentStatus.timeControlStatus, 'paused');
  emit(player, { playing: true, timeControlStatus: 'playing' });
  player.pause();
  assert.equal(player.currentStatus.timeControlStatus, 'paused');
});
await test('metadata only refreshes an active session and cannot revive a replaced track', async () => {
  player.setActiveForLockScreen(true, { title: 'A' });
  player.updateLockScreenMetadata({ title: 'B', albumTitle: 'Album' });
  assert.equal(calls.at(-1)[3].title, 'B');
  assert.equal(calls.at(-1)[3].albumTitle, 'Album');
  player.setActiveForLockScreen(false);
  const inactive = calls.length;
  player.updateLockScreenMetadata({ title: 'C' });
  assert.equal(calls.length, inactive);
  player.setActiveForLockScreen(true);
  player.replace('file:///fresh.wav');
  const count = calls.length;
  player.updateLockScreenMetadata({ title: 'late' });
  assert.equal(calls.length, count);
});
await test('native rejected operation is reported without unhandled rejection', async () => {
  const play = native.audioPlay;
  try {
    native.audioPlay = () => Promise.reject(Error('session denied'));
    player.play(); await flush();
    assert.equal(player.currentStatus.error, 'session denied');
  } finally { native.audioPlay = play; }
});
await test('an interruption is delivered even when the engine is already paused', async () => {
  const probe = new LegacyAudioPlayer({ updateInterval: 500 });
  probe.mount();
  emit(probe);
  const observed = [];
  const sub = probe.addListener('playbackStatusUpdate', s => observed.push(s.soundPickInterrupted));
  emit(probe, { soundPickInterrupted: true });
  emit(probe, { soundPickInterrupted: true });
  emit(probe, { playing: true });
  assert.deepEqual(observed, [true, false]);
  sub.remove();
  probe.remove();
});
await test('route loss and manual pause preserve the item and measured position for explicit resume', async () => {
  const probe = new LegacyAudioPlayer({ updateInterval: 500 });
  probe.mount();
  probe.replace('file:///measured.wav');
  const generation = probe.currentStatus.generation;
  emit(probe, { currentTime: 19.625, playing: true });
  const start = calls.length;
  emit(probe, { currentTime: 19.625, soundPickInterrupted: true, soundPickRouteLost: true });
  probe.pause();
  assert.equal(probe.currentTime, 19.625);
  assert.equal(probe.playing, false);
  assert.equal(probe.currentStatus.generation, generation);
  probe.play();
  assert.deepEqual(calls.slice(start).map(c => c[0]), ['audioPause', 'audioPlay']);
  probe.remove();
});
await test('unmount cancels late seek and Asset while preserving saved progress', async () => {
  let finish; assets.set(4, { uri: 'file:///disposed.wav', downloadAsync: () => new Promise(resolve => { finish = resolve; }) });
  player.replace(4); emit(player, { currentTime: 11 }); const pending = player.seekTo(5), pendingAssertion = assert.rejects(pending, /取消/);
  player.remove(); const before = calls.filter(call => call[0] === 'audioReplace').length; finish(); seeks.shift()(true); await flush(); await pendingAssertion;
  assert.equal(player.currentTime, 11); assert.equal(listeners.size, 0); assert.equal(calls.filter(call => call[0] === 'audioReplace').length, before); assert.equal(calls.at(-1)[0], 'audioDispose');
});
await test('audio mode forwards the zero-argument SDK51 native function', async () => {
  await setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: true, interruptionMode: 'doNotMix' }); assert.deepEqual(calls.at(-1), ['setAudioMode']);
});
console.log(JSON.stringify({ passed, failed: 0 }));
