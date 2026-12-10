-- ============================================================================
-- Reports and admins
-- ============================================================================
--
-- Run in Supabase's SQL editor after step 2 of the profile privacy rollout.
-- Safe for every app version that is out, and safe to run twice. Don't run
-- step 2 again after it: that would put back the old add_safety_report.
--
-- Reports used to be a list on the reporter's own row, with nowhere to read
-- them. This gives them a table and gives admins a way to act on them, from
-- the Reports page in the app and on the website.
--
-- What it does
--
-- 1. reports holds one row per report, with a copy of what was reported as it
--    was then, so editing or deleting a post doesn't hide what it said. The
--    server still files them through add_safety_report. Reports older than 12
--    months are deleted as new ones come in, which is what the Privacy Policy
--    says.
--
-- 2. admins holds who can see and act on reports. It starts empty, and only
--    the SQL editor can change it:
--      insert into public.admins (user_id)
--      select id from public.profiles where normalized_username = '<username>';
--
-- 3. Taking a dream down makes it private and keeps it that way: its author
--    still has it in their journal, and can't share it again. It can be put
--    back the way it was. A comment is deleted for good; its report keeps the
--    text.
--
-- 4. Suspending an account is Supabase's own ban. The person can't sign in,
--    and a phone or browser already signed in stops working within an hour.
--    Nobody else sees their dreams or comments while it lasts, and their dreams
--    still waiting on a report are taken down, so those stay down if the person
--    is let back in.
--
-- 5. take_report_alert hands each new report to the report-alert function once,
--    which pushes it to the admins' iPhones.
--
-- Apps can't read or write any of these tables. Admins go through
-- admin_reports, admin_handle_report and admin_set_suspended, which check
-- the caller against admins every time.
-- ============================================================================

begin;

do $$
begin
  if to_regclass('public.profile_private') is null or not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'profile_private' and column_name = 'safety_reports'
  ) then
    raise exception 'Run steps 1 and 2 of the profile privacy rollout first. Nothing was changed.';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'auth' and table_name = 'users' and column_name = 'banned_until'
  ) then
    raise exception 'auth.users has no banned_until, which suspending an account needs. Nothing was changed.';
  end if;
end $$;

-- ── Tables only the functions below reach ────────────────────────────────────

create table if not exists public.admins (
  user_id  uuid primary key references public.profiles (id) on delete cascade,
  added_at timestamptz not null default now()
);

-- Whoever reported or was reported can delete their account; the report stays.
create table if not exists public.reports (
  id             uuid primary key default gen_random_uuid(),
  created_at     timestamptz not null default now(),
  reporter_id    uuid references public.profiles (id) on delete set null,
  target_type    text not null check (target_type in ('dream', 'comment', 'user')),
  target_id      uuid not null,
  target_user_id uuid references public.profiles (id) on delete set null,
  reason         text not null,
  details        text not null default '',
  snapshot       jsonb not null default '{}',
  status         text not null default 'open' check (status in ('open', 'closed')),
  outcome        text check (outcome in ('kept', 'removed', 'suspended')),
  handled_by     uuid references public.profiles (id) on delete set null,
  handled_at     timestamptz
);
-- When admins' phones were told about it.
alter table public.reports add column if not exists alerted_at timestamptz;

create index if not exists reports_target_idx on public.reports (target_type, target_id);
-- Reporting the same thing twice while it waits counts once.
create unique index if not exists reports_one_open_each_idx
  on public.reports (reporter_id, target_type, target_id) where status = 'open';

create table if not exists public.takedowns (
  dream_id          uuid primary key references public.dreams (id) on delete cascade,
  visibility_before text not null,
  taken_down_by     uuid references public.profiles (id) on delete set null,
  taken_down_at     timestamptz not null default now()
);

alter table public.admins    enable row level security;
alter table public.reports   enable row level security;
alter table public.takedowns enable row level security;
revoke all on public.admins, public.reports, public.takedowns from public, anon, authenticated;
grant all on public.admins, public.reports, public.takedowns to service_role;

-- ── Filing a report ──────────────────────────────────────────────────────────

-- Who a dream, comment or profile belongs to, and what it says right now. No
-- row when it doesn't exist.
create or replace function public.report_target(p_type text, p_id uuid)
returns table (person_id uuid, snapshot jsonb)
language sql
stable
security definer
set search_path = public
as $$
  select d.user_id, jsonb_build_object(
    'title', coalesce(nullif(btrim(d.title), ''), case when d.ai_generated then nullif(btrim(d.ai_title), '') end, ''),
    'content', d.content,
    'visibility', d.visibility)
  from public.dreams d where p_type = 'dream' and d.id = p_id
  union all
  select c.user_id, jsonb_build_object('content', c.content, 'title', coalesce(c.dream_title_snapshot, ''), 'dreamId', c.dream_id)
  from public.comments c where p_type = 'comment' and c.id = p_id
  union all
  select p.id, jsonb_build_object('title', coalesce(p.display_name, ''), 'content', coalesce(p.settings ->> 'bio', ''))
  from public.profiles p where p_type = 'user' and p.id = p_id
$$;

-- The server calls this with the report it built (api/account.js). Who it's
-- about is looked up here, not taken from the app.
create or replace function public.add_safety_report(p_user_id uuid, p_report jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_type   text := p_report ->> 'targetType';
  v_id     text := p_report ->> 'targetId';
  v_target record;
begin
  if v_type is null or v_type not in ('dream', 'comment', 'user')
    or v_id is null or v_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or not exists (select 1 from public.profiles where id = p_user_id) then
    return;
  end if;

  -- Already deleted: nothing left to look at.
  select * into v_target from public.report_target(v_type, v_id::uuid);
  if not found then
    return;
  end if;

  insert into public.reports (reporter_id, target_type, target_id, target_user_id, reason, details, snapshot)
  values (p_user_id, v_type, v_id::uuid, v_target.person_id,
          left(coalesce(p_report ->> 'reason', ''), 160), left(coalesce(p_report ->> 'details', ''), 400), v_target.snapshot)
  on conflict (reporter_id, target_type, target_id) where status = 'open' do nothing;

  delete from public.reports where created_at < now() - interval '12 months';
end;
$$;

-- The reports filed before this. Ones that don't name a real dream, comment or
-- person have nothing to act on and stay where they are.
do $$
declare
  r        record;
  v_target record;
begin
  for r in
    select pp.id as reporter_id, e.value as report
    from public.profile_private pp, jsonb_array_elements(pp.safety_reports) as e
    where jsonb_typeof(pp.safety_reports) = 'array'
      and e.value ->> 'targetType' in ('dream', 'comment', 'user')
      and e.value ->> 'targetId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      and not exists (
        select 1 from public.reports x
        where x.reporter_id = pp.id and x.target_type = e.value ->> 'targetType'
          and x.target_id::text = lower(e.value ->> 'targetId')
      )
  loop
    select * into v_target from public.report_target(r.report ->> 'targetType', (r.report ->> 'targetId')::uuid);
    if found then
      insert into public.reports (created_at, reporter_id, target_type, target_id, target_user_id, reason, details, snapshot)
      values (coalesce((r.report ->> 'createdAt')::timestamptz, now()), r.reporter_id, r.report ->> 'targetType',
              (r.report ->> 'targetId')::uuid, v_target.person_id, left(coalesce(r.report ->> 'reason', ''), 160),
              left(coalesce(r.report ->> 'details', ''), 400), v_target.snapshot)
      on conflict (reporter_id, target_type, target_id) where status = 'open' do nothing;
    end if;
  end loop;
end $$;

-- ── A dream that was taken down stays private ────────────────────────────────

create or replace function public.dreams_stay_taken_down()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.visibility <> 'private' and exists (select 1 from public.takedowns t where t.dream_id = new.id) then
    raise exception 'This dream was taken down after a report, so it stays private.';
  end if;
  return new;
end;
$$;

drop trigger if exists dreams_stay_taken_down on public.dreams;
create trigger dreams_stay_taken_down
before update of visibility on public.dreams
for each row execute function public.dreams_stay_taken_down();

-- Makes a dream private and keeps it that way. Only for the admin functions.
create or replace function public.take_down_dream(p_dream_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_visibility text;
begin
  select d.visibility into v_visibility from public.dreams d where d.id = p_dream_id for update;
  if found then
    insert into public.takedowns (dream_id, visibility_before, taken_down_by)
    values (p_dream_id, v_visibility, auth.uid())
    on conflict (dream_id) do nothing;
    update public.dreams set visibility = 'private' where id = p_dream_id;
  end if;
end;
$$;

-- ── What a suspended person posted is hidden ─────────────────────────────────

-- The row rules below call this for signed-out visitors too, so everyone may
-- run it.
create or replace function public.is_suspended(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from auth.users u where u.id = p_user and u.banned_until > now())
$$;

-- Restrictive, so these only ever take away from what the other read rules
-- allow, whichever version of those is in.
drop policy if exists dreams_hide_suspended on public.dreams;
create policy dreams_hide_suspended on public.dreams
  as restrictive for select
  using (auth.uid() = user_id or not public.is_suspended(user_id));

drop policy if exists comments_hide_suspended on public.comments;
create policy comments_hide_suspended on public.comments
  as restrictive for select
  using (auth.uid() = user_id or not public.is_suspended(user_id));

-- ── Telling admins' phones ───────────────────────────────────────────────────

-- What the next push should say, or null when there's nothing new to send.
-- Each report is handed out once, and more reports about something already
-- waiting don't buzz again. At most 10 pushes an hour, so someone reporting
-- everything in sight can't fill a phone; what's left goes in the next one.
create or replace function public.take_report_alert()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_new   integer;
  v_alert jsonb;
begin
  -- One at a time, so two reports at once can't both take the same ones.
  perform pg_advisory_xact_lock(hashtext('take_report_alert'));
  if (select count(distinct r.alerted_at) from public.reports r where r.alerted_at > now() - interval '1 hour') >= 10 then
    return null;
  end if;

  with taken as (
    update public.reports r set alerted_at = now()
    where r.status = 'open' and r.alerted_at is null
    returning r.target_type, r.target_id, r.target_user_id, r.reason, r.created_at
  ), fresh as (
    select t.* from taken t
    where not exists (
      select 1 from public.reports e
      where e.target_type = t.target_type and e.target_id = t.target_id and e.status = 'open' and e.alerted_at is not null
    )
  )
  select count(distinct (f.target_type, f.target_id)),
         (array_agg(jsonb_build_object(
           'targetType', f.target_type,
           'reason', f.reason,
           'username', (select p.username from public.profiles p where p.id = f.target_user_id)
         ) order by f.created_at desc))[1]
  into v_new, v_alert
  from fresh f;

  if v_new = 0 then
    return null;
  end if;
  return v_alert || jsonb_build_object(
    'new', v_new,
    'waiting', (select count(distinct (r.target_type, r.target_id)) from public.reports r where r.status = 'open'));
end;
$$;

-- ── For admins ───────────────────────────────────────────────────────────────

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.admins a where a.user_id = auth.uid())
$$;

-- How many dreams, comments and people are waiting to be looked at. Null for
-- everyone who isn't an admin, which is how the app knows to show nothing.
create or replace function public.open_report_count()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select case when public.is_admin() then (
    select count(distinct (r.target_type, r.target_id))::int from public.reports r where r.status = 'open'
  ) end
$$;

-- One entry per reported dream, comment or person, however many people
-- reported it, newest first. p_closed false gives the ones with a report still
-- open, true the ones that have been dealt with.
create or replace function public.admin_reports(p_closed boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can see reports.' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'targetType', g.target_type,
      'targetId',   g.target_id,
      'lastAt',     g.last_at,
      'reports',    g.reports,
      'snapshot',   g.snapshot,
      'outcome',    g.outcome,
      'handledAt',  g.handled_at,
      'exists',     exists (select 1 from public.report_target(g.target_type, g.target_id)),
      'visibility', (select d.visibility from public.dreams d where g.target_type = 'dream' and d.id = g.target_id),
      'takenDown',  exists (select 1 from public.takedowns t where g.target_type = 'dream' and t.dream_id = g.target_id),
      'person',     (
        select jsonb_build_object(
          'id', p.id, 'displayName', p.display_name, 'username', p.username, 'photoURL', p.photo_url,
          'avatarIcon', p.avatar_icon, 'avatarBackground', p.avatar_background, 'avatarColor', p.avatar_color,
          'suspended', coalesce((select u.banned_until > now() from auth.users u where u.id = p.id), false),
          'admin', exists (select 1 from public.admins a where a.user_id = p.id))
        from public.profiles p where p.id = g.person_id
      )
    ) order by g.last_at desc)
    from (
      select r.target_type, r.target_id,
             max(r.created_at) as last_at,
             (array_agg(r.target_user_id order by r.created_at desc))[1] as person_id,
             (array_agg(r.snapshot order by r.created_at desc))[1] as snapshot,
             (array_agg(r.outcome order by r.handled_at desc nulls last))[1] as outcome,
             max(r.handled_at) as handled_at,
             jsonb_agg(jsonb_build_object(
               'id', r.id, 'at', r.created_at, 'reason', r.reason,
               'reporter', (select p.username from public.profiles p where p.id = r.reporter_id)
             ) order by r.created_at desc) as reports
      from public.reports r
      group by r.target_type, r.target_id
      having bool_or(r.status = 'open') = not p_closed
      order by max(r.created_at) desc
      limit 100
    ) g
  ), '[]'::jsonb);
end;
$$;

-- What an admin decided about a dream, comment or person. Settles every report
-- about it.
--   keep      leave it as it is
--   remove    take a dream down, or delete a comment
--   put_back  undo a takedown
create or replace function public.admin_handle_report(p_target_type text, p_target_id uuid, p_action text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_visibility text;
begin
  if not public.is_admin() then
    raise exception 'Only admins can act on reports.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.reports r where r.target_type = p_target_type and r.target_id = p_target_id) then
    raise exception 'Nobody has reported that.';
  end if;

  if p_action = 'remove' and p_target_type = 'dream' then
    perform public.take_down_dream(p_target_id);
  elsif p_action = 'remove' and p_target_type = 'comment' then
    update public.comments set parent_comment_id = null, parent_comment_user_id = null where parent_comment_id = p_target_id;
    delete from public.activity where comment_id = p_target_id;
    delete from public.comments where id = p_target_id;
  elsif p_action = 'put_back' and p_target_type = 'dream' then
    delete from public.takedowns where dream_id = p_target_id returning visibility_before into v_visibility;
    if found then
      update public.dreams set visibility = v_visibility where id = p_target_id;
    end if;
  elsif p_action <> 'keep' or p_action is null then
    raise exception 'A % can''t be handled with %.', p_target_type, coalesce(p_action, 'nothing');
  end if;

  update public.reports
  set status = 'closed',
      outcome = case when p_action = 'remove' then 'removed' else 'kept' end,
      handled_by = auth.uid(),
      handled_at = now()
  where target_type = p_target_type and target_id = p_target_id;
end;
$$;

-- Suspends an account or lets it back in. Suspending settles every report about
-- the person and what they posted, and takes down their dreams that were still
-- waiting. Letting them back in brings back everything that wasn't taken down.
create or replace function public.admin_set_suspended(p_user_id uuid, p_suspended boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can suspend an account.' using errcode = '42501';
  end if;
  if p_suspended is null then
    raise exception 'Say whether to suspend the account or not.';
  end if;
  if p_suspended and exists (select 1 from public.admins a where a.user_id = p_user_id) then
    raise exception 'An admin can''t be suspended.';
  end if;

  update auth.users
  set banned_until = case when p_suspended then now() + interval '100 years' end
  where id = p_user_id;
  if not found then
    raise exception 'That account no longer exists.';
  end if;

  if not p_suspended then
    return;
  end if;

  perform public.take_down_dream(d.id)
  from public.dreams d
  where d.user_id = p_user_id and exists (
    select 1 from public.reports r where r.target_type = 'dream' and r.target_id = d.id and r.status = 'open'
  );

  update public.reports r
  set status = 'closed',
      outcome = case when exists (select 1 from public.takedowns t where r.target_type = 'dream' and t.dream_id = r.target_id)
        then 'removed' else 'suspended' end,
      handled_by = auth.uid(),
      handled_at = now()
  where (r.target_type = 'user' and r.target_id = p_user_id)
     or (r.target_user_id = p_user_id and r.status = 'open');
end;
$$;

revoke execute on function
  public.report_target(text, uuid),
  public.add_safety_report(uuid, jsonb),
  public.dreams_stay_taken_down(),
  public.take_down_dream(uuid),
  public.is_suspended(uuid),
  public.take_report_alert(),
  public.is_admin(),
  public.open_report_count(),
  public.admin_reports(boolean),
  public.admin_handle_report(text, uuid, text),
  public.admin_set_suspended(uuid, boolean)
from public, anon, authenticated;

grant execute on function
  public.report_target(text, uuid),
  public.add_safety_report(uuid, jsonb),
  public.take_report_alert()
to service_role;
grant execute on function public.is_suspended(uuid) to anon, authenticated, service_role;
grant execute on function
  public.is_admin(),
  public.open_report_count(),
  public.admin_reports(boolean),
  public.admin_handle_report(text, uuid, text),
  public.admin_set_suspended(uuid, boolean)
to authenticated;

commit;

-- PostgREST answers for the new functions once it reloads.
notify pgrst, 'reload schema';
