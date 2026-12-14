import assert from 'node:assert/strict';
import test from 'node:test';
import { zipSync, strToU8 } from 'fflate';
import { mergeSourceArchive } from './source-archive';
import { parseSource, decodeStoredSources, SOURCE_COUNT_LIMIT } from './sources';

const script = (name: string, version = '1') => '/**\n * @name ' + name + '\n * @version ' + version + '\n */\nthrow Error("must never run")';
const archive = (count: number) => zipSync(Object.fromEntries(Array.from({ length: count }, (_, i) => [i + '.js', strToU8(script('源' + i))])));
test('ZIP merge preserves installed version, deduplicates names and content, ignores non-scripts', () => {
  const original = parseSource(script('本地', '2'), 'a.js');
  const zip = zipSync({ 'a.js': strToU8(script('本地')), 'folder/b.js': strToU8(script('New')), 'c.js': strToU8(script('New')), 'd.js': strToU8(script('new')), 'bad.js': strToU8('bad'), 'note.txt': strToU8('skip') });
  const { scripts, added, duplicates, invalid } = mergeSourceArchive([original], zip);
  assert.deepEqual([added, duplicates, invalid], [1, 3, 1]);
  assert.equal(scripts[0], original);
  assert.equal(mergeSourceArchive(scripts, zip).added, 0);
});
test('expanded sources round-trip with active ID and overflow leaves existing scripts intact', () => {
  const { scripts } = mergeSourceArchive([], archive(SOURCE_COUNT_LIMIT));
  const activeId = scripts[12].id;
  assert.deepEqual(decodeStoredSources(JSON.stringify({ scripts, activeId, version: 1 })), { scripts, activeId });
  assert.throws(() => mergeSourceArchive(scripts, archive(SOURCE_COUNT_LIMIT + 1)), /超过/);
  assert.equal(scripts.length, SOURCE_COUNT_LIMIT);
});
test('empty, damaged and oversized archives fail without importing', () => {
  assert.throws(() => mergeSourceArchive([], new Uint8Array(1)));
  assert.throws(() => mergeSourceArchive([], zipSync({ 'large.js': new Uint8Array(2097153) })), /限制/);
  assert.throws(() => mergeSourceArchive([], zipSync({ 'x.js': strToU8('bad') })), /没有/);
});
