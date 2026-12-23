/**
 * Does the work a sign-in needs once, however often Supabase reports it.
 *
 * Supabase reports the same sign-in several times. As the app starts there is
 * getSession, then INITIAL_SESSION, then SIGNED_IN or TOKEN_REFRESHED from
 * restoring the saved session, and it reports SIGNED_IN again each time the app
 * comes back to the front. App.jsx checked the profile row and asked the server
 * for the plan on every one of these, so each app open sent three of each.
 *
 * The profile row only needs checking once per account per run. The plan is
 * asked for at most once every few minutes, so coming back to the app after a
 * while still lets the comp list and the App Store catch up (api/account.js).
 * When either one fails, the next report tries again.
 */
export const PLAN_RECHECK_MS = 5 * 60 * 1000;

/**
 * `checkProfile(session)` makes the profile row if it is missing.
 * `askForPlan(session)` resolves true when the server answered.
 * Returns the function to call with every session Supabase reports, including
 * null when signed out.
 */
export const createSessionCatchUp = ({
  checkProfile,
  askForPlan,
  now = Date.now,
  logError = console.error,
}) => {
  let profileCheckedFor = null;
  let planAskedFor = null;
  let planAskedAt = 0;

  return (session) => {
    const uid = session?.user?.id;
    if (!uid) {
      profileCheckedFor = null;
      planAskedFor = null;
      return;
    }

    if (profileCheckedFor !== uid) {
      profileCheckedFor = uid;
      Promise.resolve()
        .then(() => checkProfile(session))
        .catch((error) => {
          if (profileCheckedFor === uid) profileCheckedFor = null;
          logError(error);
        });
    }

    if (planAskedFor === uid && now() - planAskedAt < PLAN_RECHECK_MS) return;
    planAskedFor = uid;
    planAskedAt = now();
    Promise.resolve()
      .then(() => askForPlan(session))
      .then((answered) => answered === true, (error) => {
        logError(error);
        return false;
      })
      .then((answered) => {
        if (!answered && planAskedFor === uid) planAskedFor = null;
      });
  };
};
