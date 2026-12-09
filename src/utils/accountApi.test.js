import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { askServerForPlan, CLIENT_SCHEMA, resolveAccountEndpoint, sendReport, signInWithUsername } from './accountApi.js';

const SAM = '6b0f8f8e-2d4c-4b8a-9f43-1c2d3e4f5a61';

const server = (answer, { ok = true } = {}) => {
  const sent = [];
  const fetchImpl = async (url, options) => {
    sent.push({ url, headers: options.headers, body: JSON.parse(options.body) });
    if (answer instanceof Error) throw answer;
    return { ok, json: async () => answer };
  };
  return { sent, fetchImpl };
};

test('the plan check says which version of it this app speaks, so the server can tell 1.3.2 apart', async () => {
  const { sent, fetchImpl } = server({ success: true, tier: 'premium', subscription: { tier: 'premium', sources: { web: { active: true } } } });
  const plan = await askServerForPlan({ accessToken: 'token', uid: SAM, refresh: true, endpoint: '/api/account', platform: 'ios', fetchImpl });

  assert.deepEqual(sent[0].body, { action: 'sync_subscription_tier', uid: SAM, clientSchema: CLIENT_SCHEMA, platform: 'ios', refresh: true });
  assert.equal(sent[0].headers.Authorization, 'Bearer token');
  assert.equal(CLIENT_SCHEMA, 2);
  assert.deepEqual(plan, { tier: 'premium', subscription: { tier: 'premium', sources: { web: { active: true } } } });
});

test('no answer is null, never free', async () => {
  const ask = (fake) => askServerForPlan({ accessToken: 'token', uid: SAM, endpoint: '/api/account', platform: 'web', fetchImpl: fake.fetchImpl });
  assert.equal(await ask(server(new Error('offline'))), null);
  assert.equal(await ask(server({ error: 'Failed to sync subscription tier.' }, { ok: false })), null);
  assert.equal(await ask(server({ success: true })), null);
  assert.equal(await askServerForPlan({ uid: SAM, fetchImpl: server({ tier: 'free' }).fetchImpl }), null, 'signed out');
  assert.deepEqual(await ask(server({ success: true, tier: 'free' })), { tier: 'free', subscription: null });
});

test('the account route is found the way every page found it before', () => {
  assert.equal(resolveAccountEndpoint({ VITE_ACCOUNT_ENDPOINT: ' https://example.com/x ' }, false), 'https://example.com/x');
  assert.equal(resolveAccountEndpoint({ VITE_API_BASE_URL: 'https://example.com/' }, true), 'https://example.com/api/account');
  assert.equal(resolveAccountEndpoint({}, true), 'https://www.nightlink.dev/api/account');
  assert.equal(resolveAccountEndpoint({}, false), '/api/account');
});

test('signing in with a username hands back the tokens, or the reason as the error', async () => {
  const answer = (status, payload) => async () => ({ ok: status === 200, status, json: async () => payload });
  const tokens = await signInWithUsername({
    username: 'sam', password: 'pw', endpoint: '/api/account',
    fetchImpl: answer(200, { session: { access_token: 'a', refresh_token: 'r' } }),
  });
  assert.deepEqual(tokens, { access_token: 'a', refresh_token: 'r' });

  const reason = async (fetchImpl) => signInWithUsername({ username: 'sam', password: 'pw', endpoint: '/api/account', fetchImpl })
    .then(() => 'signed in', (error) => error.message);
  assert.equal(await reason(answer(401, { code: 'invalid_credentials' })), 'invalid_credentials');
  assert.equal(await reason(answer(403, { code: 'email_not_confirmed' })), 'email_not_confirmed');
  assert.equal(await reason(answer(502, null)), 'try_again');
  assert.equal(await reason(async () => { throw new Error('offline'); }), 'try_again');
});

test('a report goes to the server, and only counts once the server says it saved', async () => {
  const report = { accessToken: 'token', uid: SAM, targetType: 'dream', targetId: 'd1', targetUserId: 'u1', reason: 'Spam', details: 'from the feed' };
  const saved = server({ success: true });
  await sendReport({ ...report, endpoint: resolveAccountEndpoint({}, true), fetchImpl: saved.fetchImpl });
  assert.equal(saved.sent[0].url, 'https://www.nightlink.dev/api/account', 'inside the apps');
  assert.equal(saved.sent[0].headers.Authorization, 'Bearer token');
  assert.deepEqual(saved.sent[0].body, {
    action: 'report_content', uid: SAM, targetType: 'dream', targetId: 'd1', targetUserId: 'u1', reason: 'Spam', details: 'from the feed',
  });

  const says = (fetchImpl, extra = {}) => sendReport({ ...report, ...extra, endpoint: '/api/account', fetchImpl }).then(() => 'sent', (error) => error.message);
  assert.match(await says(server(new Error('Load failed')).fetchImpl), /did not go through/);
  assert.match(await says(async () => ({ ok: true, json: async () => { throw new SyntaxError('<!doctype html>'); } })), /did not go through/, 'a page instead of an answer');
  assert.equal(await says(server({ error: 'Try later.' }, { ok: false }).fetchImpl), 'Try later.');
  assert.match(await says(saved.fetchImpl, { accessToken: undefined }), /sign in again/);
});

test('no page works out the account address for itself', () => {
  const pages = new URL('../pages/', import.meta.url);
  for (const name of readdirSync(pages).filter((file) => file.endsWith('.jsx'))) {
    assert.doesNotMatch(readFileSync(new URL(name, pages), 'utf8'), /\/api\/account/, name);
  }
});
