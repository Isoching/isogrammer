import test from 'node:test';
import assert from 'node:assert/strict';
import { createRelease } from '../src/release.js';

test('the same files identify a release across restarts, aliases and preview mode', () => {
  const files = ['index.html', 'styles.css', 'updates.js'];
  const current = createRelease(files);
  const restarted = createRelease(['updates.js', 'styles.css', 'index.html', 'index.html']);
  assert.deepEqual(restarted.info(), current.info());
  assert.deepEqual(createRelease(files, true).info(), current.info());
  assert.equal(current.asset('index.html').toString(), restarted.asset('index.html').toString());
  assert.equal(current.asset('index.html').toString().includes('__ISOGRAMMER_'), false);
});

test('including new assets changes the release even without changing the package version', () => {
  const before = createRelease(['index.html', 'updates.js']);
  const after = createRelease(['index.html', 'updates.js', 'translation-terms.js']);
  assert.equal(before.info().version, after.info().version);
  assert.notEqual(before.info().revision, after.info().revision);
  assert.ok(after.asset('index.html').toString().includes(after.info().revision));
  assert.equal(before.asset('translation-terms.js'), undefined);
});
