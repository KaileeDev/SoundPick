import test from 'node:test';
import assert from 'node:assert/strict';
import { afterUnavailable, canStageNext } from './continuation';
import type { Track } from './model';

const queue = ['a','b','c','d','e'].map(id => ({ id } as Track));
test('automatic recovery is bounded and respects the end of a one-shot queue', () => {
  assert.equal(afterUnavailable(queue, 'b', ['a'], false)?.id, 'c');
  assert.equal(afterUnavailable(queue, 'c', ['a','b'], false)?.id, 'd');
  assert.equal(afterUnavailable(queue, 'd', ['a','b','c'], false), undefined);
  assert.equal(afterUnavailable(queue, 'e', ['d'], true), undefined);
  assert.equal(afterUnavailable(queue, 'e', ['d'], false)?.id, 'a');
  assert.equal(afterUnavailable(queue, 'e', ['a'], false), undefined);
  assert.equal(afterUnavailable(queue, 'gone', ['a'], false), undefined);
});
test('preparation never crosses sleep timer or an unknown duration', () => {
  assert.equal(canStageNext(200, 178, false, null, 0), true);
  assert.equal(canStageNext(200, 175, false, null, 0), false);
  assert.equal(canStageNext(200, 190, true, null, 0), false);
  assert.equal(canStageNext(200, 190, false, 11000, 1000), false);
  assert.equal(canStageNext(200, 190, false, 14000, 1000), true);
  assert.equal(canStageNext(0, 0, false, null, 0), false);
});
