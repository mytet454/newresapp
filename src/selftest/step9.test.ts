import test from 'node:test';
import assert from 'node:assert/strict';
import { runStep1SelfTests } from './runner';

test('Full self-test suite (Tests 1–36) passes including Step 9 Advanced Accounting Part 2', async () => {
  const results = await runStep1SelfTests();
  assert.equal(results.length, 36, `Expected 36 self-tests, got ${results.length}`);

  const failures = results.filter((r) => !r.passed);
  assert.equal(
    failures.length,
    0,
    `Failed tests:\n${failures.map((f) => `- ${f.id}: ${f.error || f.details.join('; ')}`).join('\n')}`
  );
});
