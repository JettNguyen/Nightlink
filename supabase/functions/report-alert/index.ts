/**
 * report-alert: tells the admins' iPhones about reports they haven't been told
 * about yet.
 *
 * api/account.js calls this after saving a report, with the reporter's own
 * sign in. Nothing in the request is used: take_report_alert says what's new,
 * hands each report out once and caps how often, so calling this directly
 * sends nothing that wasn't going out anyway.
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { sendApns } from '../_shared/apns.ts';
import { reportAlertCopy } from '../_shared/reportAlert.js';

const SUPABASE_URL     = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('SERVICE_ROLE_KEY')!;

// What Apple answers for a phone that no longer has the app, or never did.
const GONE = ['BadDeviceToken', 'Unregistered'];

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);

  const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

  const { data: admins, error: adminsError } = await db.from('admins').select('profiles(id, fcm_tokens, settings)');
  if (adminsError) return failed('reading admins', adminsError.message);

  const people = (admins ?? [])
    .map((row) => row.profiles as unknown as { id: string; fcm_tokens: string[] | null; settings: Record<string, unknown> | null })
    .filter((person) => person?.fcm_tokens?.length && person.settings?.notificationsEnabled);
  // Nobody to tell yet, so the reports stay new until there is.
  if (!people.length) return json({ ok: true, skipped: 'no_phones' });

  const { data: alert, error: alertError } = await db.rpc('take_report_alert');
  if (alertError) return failed('taking the alert', alertError.message);
  if (!alert) return json({ ok: true, skipped: 'nothing_new' });

  const { title, body } = reportAlertCopy(alert);
  for (const person of people) {
    const tokens = person.fcm_tokens ?? [];
    const results = await Promise.all(tokens.map((token) => sendApns(token, title, body, { type: 'report' })));
    for (const { ok, error } of results) if (!ok) console.error('A report alert did not send:', error);

    const gone = results.filter((r) => GONE.includes(r.error ?? '')).map((r) => r.token);
    if (gone.length) {
      await db.from('profiles').update({ fcm_tokens: tokens.filter((t) => !gone.includes(t)) }).eq('id', person.id);
    }
  }

  // Not how many went out or to whom: whoever filed the report can see this.
  return json({ ok: true });
});

function failed(doing: string, message: string) {
  console.error(`report-alert failed while ${doing}:`, message);
  return json({ ok: false }, 500);
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
}
