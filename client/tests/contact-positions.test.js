import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contactPositions } from '../src/contactPositions.js';

test('legacy and duplicate positions do not overlap or masquerade as persisted positions', () => {
  const legacy = [{ id: 1 }, { id: 2 }];
  const layout = contactPositions(legacy);
  assert.equal(layout.supported, false);
  assert.deepEqual(layout.contacts.map(({ column, row }) => [column, row]), [[0, 0], [1, 0]]);
  assert.deepEqual(legacy, [{ id: 1 }, { id: 2 }]);
  const duplicate = contactPositions([{ id: 1, column: 0, row: 0 }, { id: 2, column: 0, row: 0 }]);
  assert.equal(duplicate.supported, false);
  assert.equal(duplicate.contacts[1].column, 1);
  const valid = [{ id: 1, column: 3, row: 2 }, { id: 2, column: 0, row: 0 }];
  assert.deepEqual(contactPositions(valid), { contacts: valid, supported: true });
  const mixed = contactPositions([{ id: 1 }, { id: 2, column: 0, row: 0 }]);
  assert.equal(mixed.contacts[0].column, 1);
  assert.equal(mixed.contacts[1].column, 0);
});
