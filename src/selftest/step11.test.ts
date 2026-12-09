/**
 * src/selftest/step11.test.ts
 * Node test wrapper executing Step 11 Advanced Inventory acceptance tests (Tests 41-43)
 * plus confirming all Steps 1-11 tests (43/43) pass in sequence.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { runStep1SelfTests } from './runner';

test('All Steps 1-11 acceptance tests (Tests 1-43) pass on isolated snapshot', async () => {
  const results = await runStep1SelfTests();
  assert.equal(results.length, 43, `Expected 43 self-tests, got ${results.length}`);

  const failed = results.filter((r) => !r.passed);
  assert.equal(
    failed.length,
    0,
    `Failed self-tests: ${failed.map((f) => `${f.id}: ${f.error}`).join(' | ')}`
  );
});
