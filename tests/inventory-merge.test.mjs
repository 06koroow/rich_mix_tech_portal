// Run with: npm test   (uses Node's built-in test runner, no dependencies)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = { RMTP: {} };
vm.createContext(ctx);
vm.runInContext(readFileSync(new URL('../js/inventory-merge.js', import.meta.url), 'utf8'), ctx);
const { findMergeTarget, openFaultItemIds } = ctx.RMTP.invMerge;

const line = (over) => Object.assign({ id: 'a', tag: 'MIC-58', status: 'in', location: 'Store A', condition: 'Good', qty: 2 }, over);

test('merges into a matching signed-in line at the destination', () => {
  const item = line({ id: 'src', location: 'Stage' });
  const target = line({ id: 'dst' });
  assert.equal(findMergeTarget([item, target], item, 'Store A', new Set()).id, 'dst');
});

test('never merges a line into itself', () => {
  const item = line({ id: 'src' });
  assert.equal(findMergeTarget([item], item, 'Store A', new Set()), null);
});

test('requires same location, condition and signed-in status', () => {
  const item = line({ id: 'src', location: 'Stage' });
  assert.equal(findMergeTarget([item, line({ id: 'x', location: 'Store B' })], item, 'Store A'), null);
  assert.equal(findMergeTarget([item, line({ id: 'x', condition: 'Damaged' })], item, 'Store A'), null);
  assert.equal(findMergeTarget([item, line({ id: 'x', status: 'out' })], item, 'Store A'), null);
});

test('missing condition on both lines still matches', () => {
  const item = line({ id: 'src', condition: undefined, location: 'Stage' });
  const target = line({ id: 'dst', condition: undefined });
  assert.equal(findMergeTarget([item, target], item, 'Store A').id, 'dst');
});

test('untagged lines never merge (blank tags are not the same kit)', () => {
  for (const tag of ['', '   ', null, undefined]) {
    const item = line({ id: 'src', tag, location: 'Stage' });
    const other = line({ id: 'dst', tag });
    assert.equal(findMergeTarget([item, other], item, 'Store A'), null, 'tag=' + JSON.stringify(tag));
  }
});

test('tags match exactly, ignoring surrounding spaces', () => {
  const item = line({ id: 'src', tag: ' MIC-58 ', location: 'Stage' });
  assert.equal(findMergeTarget([item, line({ id: 'dst' })], item, 'Store A').id, 'dst');
  assert.equal(findMergeTarget([item, line({ id: 'dst', tag: 'mic-58' })], item, 'Store A'), null);
});

test('a line with an open fault is never merged away (keeps the fault link)', () => {
  const item = line({ id: 'src', location: 'Stage' });
  const target = line({ id: 'dst' });
  const faults = openFaultItemIds([{ itemId: 'src', status: 'Open' }]);
  assert.equal(findMergeTarget([item, target], item, 'Store A', faults), null);
});

test('a line with an open fault never absorbs healthy kit', () => {
  const item = line({ id: 'src', location: 'Stage' });
  const flagged = line({ id: 'dst' });
  const clean = line({ id: 'dst2' });
  const faults = openFaultItemIds([{ itemId: 'dst', status: 'In Progress' }]);
  assert.equal(findMergeTarget([item, flagged], item, 'Store A', faults), null);
  assert.equal(findMergeTarget([item, flagged, clean], item, 'Store A', faults).id, 'dst2');
});

test('resolved faults do not block merging', () => {
  const faults = openFaultItemIds([{ itemId: 'src', status: 'Resolved' }, { itemId: '', status: 'Open' }, null]);
  assert.equal(faults.size, 0);
  const item = line({ id: 'src', location: 'Stage' });
  assert.equal(findMergeTarget([item, line({ id: 'dst' })], item, 'Store A', faults).id, 'dst');
});
