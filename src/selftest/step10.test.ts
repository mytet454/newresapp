/**
 * src/selftest/step10.test.ts
 * Node test wrapper executing Step 10 service acceptance tests (Tests 37-40)
 * plus confirming all Steps 1-10 tests (40/40) pass in sequence.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { runStep1SelfTests } from './runner';

test('All Steps 1-10 acceptance tests (Tests 1-40) pass on isolated snapshot', async () => {
  const results = await runStep1SelfTests();
  assert.equal(results.length, 40, `Expected 40 self-tests, got ${results.length}`);

  const failed = results.filter((r) => !r.passed);
  assert.equal(
    failed.length,
    0,
    `Failed self-tests: ${failed.map((f) => `${f.id}: ${f.error}`).join(' | ')}`
  );
});
