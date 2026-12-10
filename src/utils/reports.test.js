import { test } from 'node:test';
import assert from 'node:assert/strict';
import { confirmFor, doneMessage, outcomeLabel, reasonSummary, reporterSummary, reportActions } from './reports.js';

const sam = { id: 'sam-id', username: 'sam', suspended: false, admin: false };
const dream = { targetType: 'dream', targetId: 'd1', exists: true, takenDown: false, visibility: 'public', person: sam, reports: [] };
const labels = (entry, closed) => reportActions(entry, closed).map((a) => a.label);

test('a reported dream can be left up or taken down, and its author suspended', () => {
  assert.deepEqual(labels(dream), ['Leave it up', 'Take it down', 'Suspend account']);
  assert.deepEqual(labels({ ...dream, targetType: 'comment' }), ['Leave it up', 'Delete comment', 'Suspend account']);
  assert.deepEqual(labels({ ...dream, targetType: 'user' }), ['No action', 'Suspend account']);
});

test('a decision can be changed later', () => {
  assert.deepEqual(labels({ ...dream, takenDown: true, outcome: 'removed' }, true), ['Put it back', 'Suspend account']);
  assert.deepEqual(labels({ ...dream, outcome: 'kept' }, true), ['Take it down', 'Suspend account']);
  assert.deepEqual(labels({ ...dream, targetType: 'user', person: { ...sam, suspended: true } }, true), ['Let them back in']);
});

test('something already gone only needs marking as done, and an admin is never offered for suspension', () => {
  assert.deepEqual(labels({ ...dream, exists: false, person: null }), ['Mark as done']);
  assert.deepEqual(labels({ ...dream, exists: false, person: null }, true), []);
  assert.deepEqual(labels({ ...dream, person: { ...sam, admin: true } }), ['Leave it up', 'Take it down']);
  assert.deepEqual(labels({ ...dream, person: { ...sam, suspended: true } }), ['Mark as done', 'Take it down', 'Let them back in']);
});

test('anything other people notice is asked about first', () => {
  assert.match(confirmFor(dream, 'remove').message, /@sam .*can put it back/);
  assert.match(confirmFor({ ...dream, targetType: 'comment' }, 'remove').message, /can't be brought back/);
  assert.match(confirmFor(dream, 'suspend').title, /@sam/);
  assert.match(confirmFor(dream, 'suspend').message, /hidden from everyone else.*waiting here is taken down.*hidden posts come back/);
  for (const action of ['keep', 'put_back', 'restore']) assert.equal(confirmFor(dream, action), null);
});

test('reasons and reporters read as one line', () => {
  const reports = [{ reason: 'Spam', reporter: 'ellen' }, { reason: 'Harassment', reporter: 'dana' }, { reason: 'Spam', reporter: null }];
  assert.equal(reasonSummary(reports), 'Spam (2), Harassment');
  assert.equal(reporterSummary(reports), '@ellen, @dana and 1 more');
  assert.equal(reporterSummary(reports.slice(1)), '@dana and a deleted account');
});

test('how it ended says what is true now', () => {
  assert.equal(outcomeLabel({ ...dream, outcome: 'removed' }), 'Taken down');
  assert.equal(outcomeLabel({ ...dream, outcome: 'kept' }), 'Left up');
  assert.equal(outcomeLabel({ ...dream, targetType: 'user', outcome: 'suspended', person: { ...sam, suspended: true } }), 'Account suspended');
  assert.equal(outcomeLabel({ ...dream, outcome: 'kept', person: { ...sam, suspended: true } }), 'Hidden while the account is suspended');
  assert.equal(outcomeLabel({ ...dream, outcome: 'removed', takenDown: true, person: { ...sam, suspended: true } }), 'Taken down');
  assert.equal(outcomeLabel({ ...dream, targetType: 'comment', outcome: 'suspended' }), 'Account let back in');
  assert.equal(doneMessage({ ...dream, targetType: 'comment' }, 'remove'), 'Comment deleted.');
});
