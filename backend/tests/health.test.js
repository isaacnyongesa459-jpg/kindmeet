import test from 'node:test';
import assert from 'node:assert/strict';

test('test runner is configured for KindMeet API', () => {
  assert.equal(typeof process.version, 'string');
});
