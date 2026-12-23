import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSessionCatchUp, PLAN_RECHECK_MS } from './sessionCatchUp.js';

const SAM = { user: { id: 'sam' } };
const DANA = { user: { id: 'dana' } };

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const setUp = ({ planAnswers = [], profileFails = false } = {}) => {
  const calls = { profile: 0, plan: 0, errors: 0 };
  let clock = 0;
  const catchUp = createSessionCatchUp({
    checkProfile: async () => {
      calls.profile += 1;
      if (profileFails) throw new Error('offline');
    },
    askForPlan: async () => {
      const answered = planAnswers[calls.plan] ?? true;
      calls.plan += 1;
      return answered;
    },
    now: () => clock,
    logError: () => { calls.errors += 1; },
  });
  return { calls, catchUp, wait: (ms) => { clock += ms; } };
};

test('the three reports of one app start check the profile and ask for the plan once', async () => {
  const { calls, catchUp } = setUp();
  catchUp(SAM);
  catchUp(SAM);
  catchUp(SAM);
  await settle();
  assert.deepEqual(calls, { profile: 1, plan: 1, errors: 0 });
});

test('coming back to the app after a while asks for the plan again, not the profile', async () => {
  const { calls, catchUp, wait } = setUp();
  catchUp(SAM);
  await settle();
  wait(PLAN_RECHECK_MS - 1);
  catchUp(SAM);
  await settle();
  assert.equal(calls.plan, 1, 'too soon');
  wait(1);
  catchUp(SAM);
  await settle();
  assert.deepEqual(calls, { profile: 1, plan: 2, errors: 0 });
});

test('when the server gives no answer, the next report asks again', async () => {
  const { calls, catchUp } = setUp({ planAnswers: [false, true] });
  catchUp(SAM);
  await settle();
  catchUp(SAM);
  await settle();
  catchUp(SAM);
  await settle();
  assert.equal(calls.plan, 2);
});

test('when the profile check fails, the next report tries it again', async () => {
  const { calls, catchUp } = setUp({ profileFails: true });
  catchUp(SAM);
  await settle();
  catchUp(SAM);
  await settle();
  assert.equal(calls.profile, 2);
  assert.equal(calls.errors, 2);
});

test('signing out and in as someone else does both again', async () => {
  const { calls, catchUp } = setUp();
  catchUp(SAM);
  await settle();
  catchUp(null);
  catchUp(DANA);
  await settle();
  assert.deepEqual(calls, { profile: 2, plan: 2, errors: 0 });
});

test('signing out and back in as the same person does both again', async () => {
  const { calls, catchUp } = setUp();
  catchUp(SAM);
  await settle();
  catchUp(null);
  catchUp(SAM);
  await settle();
  assert.deepEqual(calls, { profile: 2, plan: 2, errors: 0 });
});
