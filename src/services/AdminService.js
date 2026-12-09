import { supabase } from '../supabase';

// The database checks every one of these against its list of admins
// (supabase/rollout/reports-and-admins.sql). Nothing here decides who is one.

const call = async (name, args) => {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw error;
  return data;
};

/** How many reported things are waiting, or null for anyone who isn't an admin. */
export const fetchOpenReportCount = async () => {
  try {
    const count = await call('open_report_count');
    return Number.isInteger(count) ? count : null;
  } catch {
    return null;
  }
};

export const fetchReports = async ({ closed = false } = {}) => (await call('admin_reports', { p_closed: closed })) || [];

/** Does what one of reportActions' buttons says (src/utils/reports.js). */
export const actOnReport = (entry, action) => {
  if (action === 'suspend' || action === 'restore') {
    return call('admin_set_suspended', { p_user_id: entry.person?.id, p_suspended: action === 'suspend' });
  }
  return call('admin_handle_report', { p_target_type: entry.targetType, p_target_id: entry.targetId, p_action: action });
};
