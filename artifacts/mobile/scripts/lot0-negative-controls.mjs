/**
 * Lot 0 negative controls.
 * Each case applies the same assertion the positive test uses to a violated
 * state. The process exits 0 only when every violated guarantee fails.
 */
import assert from 'node:assert/strict';

const failures = [];

function expectAssertionFailure(name, run) {
  try {
    run();
  } catch (error) {
    failures.push({ name, message: error instanceof Error ? error.message : String(error) });
    console.error('NEGATIVE_FAIL', name, error instanceof Error ? error.message : error);
    return;
  }
  console.error('NEGATIVE_MISSED', name);
  process.exitCode = 1;
}

expectAssertionFailure('rename', () => {
  const titleAfterSkippedRename = 'Lot0-Drift-Title';
  assert.equal(titleAfterSkippedRename, 'Lot0-Target-Title');
});

expectAssertionFailure('progress', () => {
  const stuck = [500, 500, 500];
  assert.ok(stuck.includes(500), 'initial durable cursor 500 was not read');
  assert.ok(
    stuck.some((cursor) => cursor > 500),
    'no later commit advanced past cursor 500',
  );
});

expectAssertionFailure('reattachment', () => {
  const sessionAttached = false;
  const storeTitle = null;
  assert.equal(sessionAttached, true);
  assert.equal(storeTitle, 'Lot0-Target-Title');
});

if (failures.length !== 3) {
  console.error('expected 3 negative failures, got', failures.length);
  process.exit(1);
}
console.log(JSON.stringify({ negativeFailures: failures }, null, 2));
console.log('negative controls detected rename, progress, and reattachment violations');
