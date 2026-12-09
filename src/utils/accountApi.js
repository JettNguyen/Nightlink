import { Capacitor } from '@capacitor/core';

/**
 * The account route (api/account.js): plan checks, reports, deleting an
 * account.
 *
 * Only the server changes plans and AI credits. It hears about purchases from
 * Stripe and RevenueCat, and checks the comp list. The app asks it what the
 * plan is, and after a purchase asks it to check with RevenueCat right away.
 */

const DEFAULT_API_ORIGIN = 'https://www.nightlink.dev';

/** The configured endpoint, else the configured API host, else nightlink.dev from the iPhone app, else this site. */
export const resolveAccountEndpoint = (env = import.meta.env || {}, isNative = Capacitor.isNativePlatform()) => {
  const endpoint = (env.VITE_ACCOUNT_ENDPOINT || '').trim();
  if (endpoint) return endpoint;
  const base = (env.VITE_API_BASE_URL || '').trim();
  if (base) return `${base.replace(/\/$/, '')}/api/account`;
  if (isNative) return `${DEFAULT_API_ORIGIN}/api/account`;
  return '/api/account';
};

export const ACCOUNT_ENDPOINT = resolveAccountEndpoint();

/**
 * Which plan check this app speaks. The server notes apps that send none
 * (Nightlink 1.3.2, and website tabs from before), and step 3 of the profile
 * privacy rollout waits until there haven't been any for 14 days.
 */
export const CLIENT_SCHEMA = 2;

/**
 * Asks the server for this account's plan. `refresh` asks it to check with
 * RevenueCat now, as right after a purchase or a restore.
 *
 * Resolves { tier, subscription }, or null when there's no answer (offline,
 * signed out, or the check failed), which callers treat as "don't claim
 * anything about this account yet".
 */
export const askServerForPlan = async ({
  accessToken,
  uid,
  refresh = false,
  endpoint = ACCOUNT_ENDPOINT,
  platform = Capacitor.getPlatform(),
  fetchImpl = fetch,
} = {}) => {
  if (!accessToken || !uid) return null;
  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({
        action: 'sync_subscription_tier',
        uid,
        clientSchema: CLIENT_SCHEMA,
        platform,
        refresh: refresh === true,
      }),
    });
    if (!response.ok) return null;
    const payload = await response.json().catch(() => null);
    if (payload?.tier !== 'premium' && payload?.tier !== 'free') return null;
    const subscription = payload.subscription && typeof payload.subscription === 'object' ? payload.subscription : null;
    return { tier: payload.tier, subscription };
  } catch {
    return null;
  }
};

/**
 * Signs in with a username: the server finds the email that goes with it,
 * which the app can't read, and signs in. Resolves the session's tokens for
 * supabase.auth.setSession. Rejects with an Error whose message is the
 * server's code (invalid_credentials, email_not_confirmed,
 * account_suspended, not_set_up, try_again), or try_again when the server can't be reached.
 */
export const signInWithUsername = async ({ username, password, endpoint = ACCOUNT_ENDPOINT, fetchImpl = fetch }) => {
  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'sign_in_with_username', username, password }),
    });
  } catch {
    throw new Error('try_again');
  }
  const payload = await response.json().catch(() => null);
  const session = payload?.session;
  if (response.ok && session?.access_token && session?.refresh_token) {
    return { access_token: session.access_token, refresh_token: session.refresh_token };
  }
  throw new Error(payload?.code || 'try_again');
};

const REPORT_FAILED = 'Your report did not go through. Check your connection and try again.';

/**
 * Reports a dream, a comment or a person. Every report goes through here: the
 * feed and profile pages once worked out the address themselves and got it
 * wrong inside the iPhone and Android apps, where a bare /api/account is the
 * app's own files, so nothing reported from them ever arrived.
 *
 * Resolves once the server has saved it. Rejects with an Error whose message
 * can go on screen.
 */
export const sendReport = async ({
  accessToken,
  uid,
  targetType,
  targetId,
  targetUserId = null,
  reason,
  details = '',
  endpoint = ACCOUNT_ENDPOINT,
  fetchImpl = fetch,
}) => {
  if (!accessToken || !uid) throw new Error('Please sign in again before reporting.');
  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ action: 'report_content', uid, targetType, targetId, targetUserId, reason, details }),
    });
  } catch {
    throw new Error(REPORT_FAILED);
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.success) throw new Error(payload?.error || REPORT_FAILED);
};
