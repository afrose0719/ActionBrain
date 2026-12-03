-- Run in Supabase -> SQL Editor -> New query -> Run   (safe to run more than once; needs milestone38 first)

-- ---------------------------------------------------------------
-- Milestone 39: the notetaker joins the meetings in your Outlook calendar by itself, even when ActionBrain is closed.
--  * The user signs in with Microsoft once, asking ONLY to read the calendar (Calendars.Read). The refresh token is stored encrypted
--    (AES-256-GCM, key only on the website's server), so this table alone cannot be used to read anyone's calendar.
--  * ActionBrain's bot server calls the website every minute; the website reads each user's calendar, sends bots to meetings that are
--    starting, and saves the notes into the user's Meetings when the bot leaves.
--  * Those background steps have no signed-in user. They go through the functions below, which need the same server secret as
--    milestone38 (NOTETAKER_SECRET; only its hash is in the database) and touch only the user named. No service-role key.
--  * The month's minutes are checked in the database before every bot, exactly like a bot sent by hand.
-- ---------------------------------------------------------------

create table if not exists public.notetaker_autojoin (
  user_id uuid primary key references auth.users (id) on delete cascade,
  encrypted_refresh_token text not null,
  account text check (length(account) <= 200),
  mode text not null default 'all' check (mode in ('off', 'all', 'mine')),
  time_zone text not null default 'UTC' check (length(time_zone) <= 64),
  connected_at timestamptz not null default now(),
  checked_at timestamptz,
  last_error text check (length(last_error) <= 300)
);
alter table public.notetaker_autojoin enable row level security;
drop policy if exists "own autojoin: read" on public.notetaker_autojoin;
drop policy if exists "own autojoin: insert" on public.notetaker_autojoin;
drop policy if exists "own autojoin: update" on public.notetaker_autojoin;
drop policy if exists "own autojoin: delete" on public.notetaker_autojoin;
create policy "own autojoin: read" on public.notetaker_autojoin for select to authenticated using (user_id = auth.uid());
create policy "own autojoin: insert" on public.notetaker_autojoin for insert to authenticated with check (user_id = auth.uid());
create policy "own autojoin: update" on public.notetaker_autojoin for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own autojoin: delete" on public.notetaker_autojoin for delete to authenticated using (user_id = auth.uid());
revoke all on public.notetaker_autojoin from anon;
grant select, insert, update, delete on public.notetaker_autojoin to authenticated;

-- one row per calendar event a bot was sent to (so the same event never gets two bots), with what happened
create table if not exists public.notetaker_autojoin_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  event_id text not null check (length(event_id) <= 400),
  session_id uuid references public.notetaker_sessions (id) on delete set null,
  title text not null default 'Meeting' check (length(title) <= 200),
  starts_at timestamptz not null,
  attendees text check (length(attendees) <= 2000),
  outcome text not null default 'sent' check (outcome in ('sent', 'saved', 'nothing_heard', 'no_minutes', 'failed')),
  meeting_id uuid references public.meetings (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (user_id, event_id)
);
alter table public.notetaker_autojoin_events enable row level security;
drop policy if exists "own autojoin events: read" on public.notetaker_autojoin_events;
create policy "own autojoin events: read" on public.notetaker_autojoin_events for select to authenticated using (user_id = auth.uid());
revoke all on public.notetaker_autojoin_events from anon;
revoke insert, update, delete on public.notetaker_autojoin_events from authenticated;
grant select on public.notetaker_autojoin_events to authenticated;

-- minutes used and allowed this month for ONE user (milestone38's notetaker_usage() does the same for the signed-in user)
create or replace function notetaker_private.usage_for(u uuid, out used integer, out allowed integer)
language sql stable security definer set search_path = '' as $$
  select
    coalesce((select sum(s.minutes)::integer from public.notetaker_sessions s
              where s.user_id = u and notetaker_private.month_of(s.created_at) = notetaker_private.month_of(now())), 0),
    coalesce((select free_minutes from notetaker_private.config where id), 300)
      + coalesce((select sum(t.minutes)::integer from public.notetaker_topups t
              where t.user_id = u and t.month = notetaker_private.month_of(now())), 0)
$$;

-- Server only: everyone who switched auto-join on, with their encrypted sign-in.
create or replace function public.notetaker_autojoin_users(p_secret text)
returns table (user_id uuid, encrypted_refresh_token text, mode text, time_zone text)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform notetaker_private.check_secret(p_secret);
  return query select a.user_id, a.encrypted_refresh_token, a.mode, a.time_zone from public.notetaker_autojoin a where a.mode <> 'off';
end $$;

-- Server only: after reading a calendar. Microsoft may hand out a new sign-in each time (p_token, already encrypted); p_error explains a failure.
create or replace function public.notetaker_autojoin_checked(p_secret text, p_user uuid, p_token text, p_error text)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform notetaker_private.check_secret(p_secret);
  update public.notetaker_autojoin
     set encrypted_refresh_token = coalesce(nullif(p_token, ''), encrypted_refresh_token),
         checked_at = now(),
         last_error = left(nullif(p_error, ''), 300)
   where user_id = p_user;
end $$;

-- Server only: a calendar meeting is starting. Returns the new notetaker session and 'sent'; or no session and 'duplicate' (this event
-- was already handled) or 'no_minutes' (the month's minutes are used up; remembered, so it is not retried every minute).
-- A changed return type cannot be replaced in place, so an older version is dropped first.
drop function if exists public.notetaker_autojoin_start(text, uuid, text, text, text, text, timestamptz, text);
create or replace function public.notetaker_autojoin_start(
  p_secret text, p_user uuid, p_event_id text, p_platform text, p_native_id text, p_title text, p_starts_at timestamptz, p_attendees text)
returns table (session_id uuid, outcome text)
language plpgsql security definer set search_path = '' as $$
declare used integer; allowed integer; sid uuid; t text := coalesce(nullif(left(p_title, 200), ''), 'Meeting');
begin
  perform notetaker_private.check_secret(p_secret);
  if not exists (select 1 from public.notetaker_autojoin a where a.user_id = p_user and a.mode <> 'off') then
    raise exception 'auto-join is off' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('notetaker:' || p_user::text));
  if exists (select 1 from public.notetaker_autojoin_events e where e.user_id = p_user and e.event_id = p_event_id) then
    return query select null::uuid, 'duplicate'::text; return;
  end if;
  select x.used, x.allowed into used, allowed from notetaker_private.usage_for(p_user) x;
  if used >= allowed then
    insert into public.notetaker_autojoin_events (user_id, event_id, title, starts_at, outcome)
    values (p_user, p_event_id, t, p_starts_at, 'no_minutes');
    return query select null::uuid, 'no_minutes'::text; return;
  end if;
  insert into public.notetaker_sessions (user_id, platform, native_meeting_id, title)
  values (p_user, p_platform, p_native_id, t) returning id into sid;
  insert into public.notetaker_autojoin_events (user_id, event_id, session_id, title, starts_at, attendees)
  values (p_user, p_event_id, sid, t, p_starts_at, left(p_attendees, 2000));
  return query select sid, 'sent'::text;
end $$;

-- Server only: auto-join bots that are still out (the website checks whether each has left the meeting).
create or replace function public.notetaker_autojoin_open(p_secret text)
returns table (session_id uuid, user_id uuid, platform text, native_meeting_id text, sent_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform notetaker_private.check_secret(p_secret);
  return query
    select s.id, s.user_id, s.platform, s.native_meeting_id, s.created_at
      from public.notetaker_autojoin_events e join public.notetaker_sessions s on s.id = e.session_id
     where e.outcome = 'sent' and s.status = 'sent'
     order by s.created_at limit 50;
end $$;

-- Server only: the bot has left. Records the minutes (capped, like notetaker_finish) and, when it heard something, saves the notes
-- into that user's Meetings. p_ok = false with p_transcript empty means the bot could not be sent or heard nothing (0 minutes).
create or replace function public.notetaker_autojoin_collect(p_secret text, p_session uuid, p_minutes integer, p_ok boolean, p_transcript text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare cap integer; e public.notetaker_autojoin_events%rowtype; mid uuid; heard boolean := p_ok and coalesce(length(trim(p_transcript)), 0) > 0;
begin
  perform notetaker_private.check_secret(p_secret);
  select * into e from public.notetaker_autojoin_events where session_id = p_session and outcome = 'sent' for update;
  if not found then return null; end if;
  select max_meeting_minutes into cap from notetaker_private.config where id;
  update public.notetaker_sessions
     set minutes = case when heard then least(greatest(coalesce(p_minutes, 0), 0), coalesce(cap, 120)) else 0 end,
         status = case when heard then 'collected' else 'failed' end,
         finished_at = now()
   where id = p_session and status = 'sent';
  if heard then
    insert into public.meetings (user_id, title, meeting_date, attendees, transcript)
    values (e.user_id, e.title, e.starts_at, e.attendees, left(p_transcript, 500000)) returning id into mid;
  end if;
  update public.notetaker_autojoin_events
     set outcome = case when heard then 'saved' when p_ok then 'nothing_heard' else 'failed' end, meeting_id = mid
   where id = e.id;
  return mid;
end $$;

revoke all on function notetaker_private.usage_for(uuid) from public, anon, authenticated;
revoke all on function public.notetaker_autojoin_users(text) from public;
revoke all on function public.notetaker_autojoin_checked(text, uuid, text, text) from public;
revoke all on function public.notetaker_autojoin_start(text, uuid, text, text, text, text, timestamptz, text) from public;
revoke all on function public.notetaker_autojoin_open(text) from public;
revoke all on function public.notetaker_autojoin_collect(text, uuid, integer, boolean, text) from public;
-- the scheduler has no signed-in user, so it calls these as "anon"; every one of them checks the server secret first
grant execute on function public.notetaker_autojoin_users(text) to anon;
grant execute on function public.notetaker_autojoin_checked(text, uuid, text, text) to anon;
grant execute on function public.notetaker_autojoin_start(text, uuid, text, text, text, text, timestamptz, text) to anon;
grant execute on function public.notetaker_autojoin_open(text) to anon;
grant execute on function public.notetaker_autojoin_collect(text, uuid, integer, boolean, text) to anon;
revoke all on all tables in schema notetaker_private from public, anon, authenticated;
