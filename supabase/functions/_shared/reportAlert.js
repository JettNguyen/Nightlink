/**
 * What a push about new reports says. `alert` comes from take_report_alert in
 * supabase/rollout/reports-and-admins.sql. Plain JavaScript, so the unit tests
 * can load it too.
 */

const KINDS = { dream: 'dream', comment: 'comment', user: 'profile' };

export function reportAlertCopy({ targetType, reason, username, new: fresh = 1, waiting = 1 }) {
  const what = targetType === 'user' && username
    ? `@${username}'s profile`
    : `a ${KINDS[targetType] || 'post'}${username ? ` by @${username}` : ''}`;

  if (fresh > 1) return { title: `${fresh} new reports`, body: `The latest is about ${what}.` };
  // The app offers a short list of reasons, but the server takes any text.
  const why = Array.from(String(reason || '')).slice(0, 60).join('');
  return {
    title: why ? `New report: ${why}` : 'New report',
    body: `It's about ${what}.${waiting > 1 ? ` ${waiting} reports are waiting.` : ''}`,
  };
}
