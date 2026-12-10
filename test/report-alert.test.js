import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reportAlertCopy } from '../supabase/functions/_shared/reportAlert.js';

// What an admin's phone says about new reports.

test('one new report says why, what and whose', () => {
  assert.deepEqual(reportAlertCopy({ targetType: 'dream', reason: 'Spam', username: 'sam', new: 1, waiting: 1 }), { title: 'New report: Spam', body: "It's about a dream by @sam." });
  assert.equal(reportAlertCopy({ targetType: 'comment', reason: 'Violence', username: 'sam', new: 1, waiting: 3 }).body, "It's about a comment by @sam. 3 reports are waiting.");
  assert.equal(reportAlertCopy({ targetType: 'user', reason: 'Spam', username: 'sam', new: 1, waiting: 1 }).body, "It's about @sam's profile.");
});

test('several at once are one push', () => {
  assert.deepEqual(reportAlertCopy({ targetType: 'dream', reason: 'Spam', username: 'sam', new: 4, waiting: 6 }), { title: '4 new reports', body: 'The latest is about a dream by @sam.' });
});

test('a missing name or an overlong reason still reads right', () => {
  assert.equal(reportAlertCopy({ targetType: 'dream', reason: 'Spam', username: null, new: 1, waiting: 1 }).body, "It's about a dream.");
  assert.equal(reportAlertCopy({ targetType: 'user', reason: '', username: null, new: 1, waiting: 1 }).title, 'New report');
  assert.equal(reportAlertCopy({ targetType: 'dream', reason: 'x'.repeat(160), new: 1, waiting: 1 }).title.length, 'New report: '.length + 60);
});
