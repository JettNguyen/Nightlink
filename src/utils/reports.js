/**
 * What the Reports page says about a reported dream, comment or person, and
 * what an admin can do about it. The entries come from admin_reports in
 * supabase/rollout/reports-and-admins.sql, which is also what checks that the
 * person asking is an admin.
 */

const KINDS = { dream: 'Dream', comment: 'Comment', user: 'Person' };

export const reportKind = (entry) => KINDS[entry.targetType] || 'Report';

/** "Spam (2), Harassment": each reason once, with how many gave it. */
export const reasonSummary = (reports = []) => {
  const counts = new Map();
  reports.forEach(({ reason }) => {
    const label = reason || 'No reason given';
    counts.set(label, (counts.get(label) || 0) + 1);
  });
  return [...counts].map(([label, n]) => (n > 1 ? `${label} (${n})` : label)).join(', ');
};

/** "@ellen and @dana". Someone who has since deleted their account has no name. */
export const reporterSummary = (reports = []) => {
  const names = [...new Set(reports.map(({ reporter }) => (reporter ? `@${reporter}` : 'a deleted account')))];
  if (names.length <= 2) return names.join(' and ');
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
};

/** How a report that's been dealt with ended, as it stands now. */
export const outcomeLabel = (entry) => {
  if (entry.outcome === 'suspended') return entry.person?.suspended ? 'Account suspended' : 'Account let back in';
  if (entry.outcome === 'removed') return entry.targetType === 'comment' ? 'Comment deleted' : 'Taken down';
  if (entry.person?.suspended && entry.exists && entry.targetType !== 'user') return 'Hidden while the account is suspended';
  return entry.targetType === 'user' ? 'No action taken' : 'Left up';
};

/**
 * The buttons for an entry. `action` is what admin_handle_report takes, or
 * suspend and restore for admin_set_suspended.
 */
export const reportActions = (entry, closed = false) => {
  const actions = [];
  const { targetType, person } = entry;

  if (targetType === 'user') {
    if (!closed) actions.push({ action: 'keep', label: 'No action' });
  } else if (!entry.exists) {
    if (!closed) actions.push({ action: 'keep', label: 'Mark as done' });
  } else if (entry.takenDown) {
    actions.push({ action: 'put_back', label: 'Put it back' });
    // Reported again by someone who still had it open.
    if (!closed) actions.push({ action: 'remove', label: 'Keep it down' });
  } else {
    if (!closed) actions.push({ action: 'keep', label: person?.suspended ? 'Mark as done' : 'Leave it up' });
    actions.push({ action: 'remove', label: targetType === 'comment' ? 'Delete comment' : 'Take it down', danger: true });
  }

  if (person?.suspended) actions.push({ action: 'restore', label: 'Let them back in' });
  else if (person && !person.admin) actions.push({ action: 'suspend', label: 'Suspend account', danger: true });
  return actions;
};

/** What to ask before doing something other people will notice, or null to just do it. */
export const confirmFor = (entry, action) => {
  const who = entry.person?.username ? `@${entry.person.username}` : 'This person';
  if (action === 'remove' && entry.targetType === 'comment') {
    return { title: 'Delete this comment?', message: "It's gone for everyone and can't be brought back. The report keeps a copy of what it said.", confirmLabel: 'Delete comment' };
  }
  if (action === 'remove' && !entry.takenDown) {
    return { title: 'Take this dream down?', message: `Only ${who} will still see it, in their journal, and they can't share it again. You can put it back later.`, confirmLabel: 'Take it down' };
  }
  if (action === 'suspend') {
    return { title: `Suspend ${who}?`, message: "Everything they've posted is hidden from everyone else right away, and any dream of theirs waiting here is taken down. They're signed out within an hour and can't sign back in. If you let them back in later, the hidden posts come back.", confirmLabel: 'Suspend account' };
  }
  return null;
};

const DONE_MESSAGES = {
  keep: 'Marked as done.',
  put_back: "It's back up.",
  suspend: 'Account suspended and posts hidden.',
  restore: 'They can sign in again. Anything you took down stays down.',
};

export const doneMessage = (entry, action) => (
  action === 'remove' ? (entry.targetType === 'comment' ? 'Comment deleted.' : 'Taken down.') : DONE_MESSAGES[action]
);
