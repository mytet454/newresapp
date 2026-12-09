/**
 * src/selftest/step12.test.ts
 * Verifies all 46 acceptance tests (Steps 1-12) pass in Node isolated mode.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { runStep1SelfTests } from './runner.ts';

test('Step 1-12 self-tests (46/46) all pass cleanly', async () => {
  const results = await runStep1SelfTests();
  const failed = results.filter((r) => !r.passed);
  if (failed.length > 0) {
    console.error('Failed tests:', failed);
  }
  assert.equal(results.length, 46, `Expected 46 self-tests, got ${results.length}`);
  assert.equal(
    failed.length,
    0,
    `Failed self-tests: ${failed.map((f) => `${f.id}: ${f.error}`).join('; ')}`
  );
});
