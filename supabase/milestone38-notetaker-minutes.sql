-- Run in Supabase -> SQL Editor -> New query -> Run   (safe to run more than once)
-- Then set the server secret ONCE (bottom of this file) and put the same value in Vercel as NOTETAKER_SECRET.

-- ---------------------------------------------------------------
-- Milestone 38: ActionBrain's own meeting notetaker, with free minutes every month.
--  * Every user gets FREE minutes each calendar month (300 by default), for life. Paid top-ups add extra minutes for one month.
--  * Users can READ their own sessions and usage, but cannot write them: minutes are recorded only by ActionBrain's server, which
--    proves itself with a secret that is never in the browser (only its SHA-256 hash is stored here, in a private schema).
--  * The limit is checked inside the database when a bot is sent, so a modified page cannot skip it.
-- ---------------------------------------------------------------

create schema if not exists notetaker_private;
revoke all on schema notetaker_private from public, anon, authenticated;

create table if not exists notetaker_private.config (
  id boolean primary key default true check (id),
  secret_hash text not null,
  free_minutes integer not null default 300 check (free_minutes >= 0),
  max_meeting_minutes integer not null default 120 check (max_meeting_minutes > 0)
);
revoke all on notetaker_private.config from public, anon, authenticated;

-- one row per bot sent into a meeting
create table if not exists public.notetaker_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  platform text not null check (platform in ('google_meet', 'teams', 'zoom')),
  native_meeting_id text not null check (length(native_meeting_id) between 1 and 60),
  title text not null default 'Meeting' check (length(title) <= 200),
  status text not null default 'sent' check (status in ('sent', 'collected', 'failed')),
  minutes integer not null default 0 check (minutes >= 0),
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists notetaker_sessions_user_month on public.notetaker_sessions (user_id, created_at);
alter table public.notetaker_sessions enable row level security;
drop policy if exists "own sessions: read" on public.notetaker_sessions;
create policy "own sessions: read" on public.notetaker_sessions for select to authenticated using (user_id = auth.uid());
revoke insert, update, delete on public.notetaker_sessions from anon, authenticated;
grant select on public.notetaker_sessions to authenticated;

-- paid extra minutes (written by the payment step later; the month they count for)
create table if not exists public.notetaker_topups (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  month date not null,
  minutes integer not null check (minutes > 0),
  payment_ref text,
  created_at timestamptz not null default now()
);
alter table public.notetaker_topups enable row level security;
drop policy if exists "own topups: read" on public.notetaker_topups;
create policy "own topups: read" on public.notetaker_topups for select to authenticated using (user_id = auth.uid());
revoke insert, update, delete on public.notetaker_topups from anon, authenticated;
grant select on public.notetaker_topups to authenticated;

-- the calendar month (UTC) a moment belongs to
create or replace function notetaker_private.month_of(t timestamptz) returns date
language sql immutable as $$ select (date_trunc('month', t at time zone 'UTC'))::date $$;

create or replace function notetaker_private.check_secret(p_secret text) returns void
language plpgsql stable security definer set search_path = '' as $$
declare h text;
begin
  select secret_hash into h from notetaker_private.config where id;
  if h is null or p_secret is null or encode(sha256(convert_to(p_secret, 'UTF8')), 'hex') <> h then
    raise exception 'not allowed' using errcode = '42501';
  end if;
end $$;

-- What the signed-in user has used and may use this month. Anyone signed in may call it, for themselves only.
create or replace function public.notetaker_usage()
returns table (used integer, allowed integer, free integer, extra integer, resets_on date)
language sql stable security definer set search_path = '' as $$
  with m as (select notetaker_private.month_of(now()) as month),
  c as (select coalesce((select free_minutes from notetaker_private.config where id), 300) as free_minutes)
  select
    coalesce((select sum(s.minutes)::integer from public.notetaker_sessions s, m
              where s.user_id = auth.uid() and notetaker_private.month_of(s.created_at) = m.month), 0),
    (select free_minutes from c) + coalesce((select sum(t.minutes)::integer from public.notetaker_topups t, m
              where t.user_id = auth.uid() and t.month = m.month), 0),
    (select free_minutes from c),
    coalesce((select sum(t.minutes)::integer from public.notetaker_topups t, m where t.user_id = auth.uid() and t.month = m.month), 0),
    ((select month from m) + interval '1 month')::date
$$;

-- Server only: a bot is about to be sent. Refuses when the month's minutes are used up. Returns the session id and the minutes left.
create or replace function public.notetaker_start(p_secret text, p_platform text, p_native_id text, p_title text)
returns table (session_id uuid, minutes_left integer)
language plpgsql security definer set search_path = '' as $$
declare u uuid := auth.uid(); used integer; allowed integer; sid uuid;
begin
  perform notetaker_private.check_secret(p_secret);
  if u is null then raise exception 'not signed in' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('notetaker:' || u::text)); -- two sends at once cannot both use the last minutes
  select x.used, x.allowed into used, allowed from public.notetaker_usage() x;
  if used >= allowed then raise exception 'NO_MINUTES' using errcode = 'P0001'; end if;
  insert into public.notetaker_sessions (user_id, platform, native_meeting_id, title)
  values (u, p_platform, p_native_id, coalesce(nullif(left(p_title, 200), ''), 'Meeting'))
  returning id into sid;
  return query select sid, allowed - used;
end $$;

-- Server only: the bot left; record how long it was in the meeting (capped per meeting).
create or replace function public.notetaker_finish(p_secret text, p_session uuid, p_minutes integer, p_ok boolean)
returns void
language plpgsql security definer set search_path = '' as $$
declare cap integer;
begin
  perform notetaker_private.check_secret(p_secret);
  select max_meeting_minutes into cap from notetaker_private.config where id;
  update public.notetaker_sessions
     set minutes = least(greatest(coalesce(p_minutes, 0), 0), coalesce(cap, 120)),
         status = case when p_ok then 'collected' else 'failed' end,
         finished_at = now()
   where id = p_session and user_id = auth.uid() and status = 'sent';
end $$;

revoke all on function notetaker_private.check_secret(text) from public, anon, authenticated;
revoke all on function public.notetaker_usage() from public, anon;
revoke all on function public.notetaker_start(text, text, text, text) from public, anon;
revoke all on function public.notetaker_finish(text, uuid, integer, boolean) from public, anon;
grant execute on function public.notetaker_usage() to authenticated;
grant execute on function public.notetaker_start(text, text, text, text) to authenticated;
grant execute on function public.notetaker_finish(text, uuid, integer, boolean) to authenticated;
revoke all on all tables in schema notetaker_private from public, anon, authenticated; -- the definer functions run as the owner

-- ---------------------------------------------------------------
-- ONCE, by the owner: set the server secret (choose a long random value; use the SAME value in Vercel as NOTETAKER_SECRET).
--   insert into notetaker_private.config (secret_hash)
--   values (encode(sha256(convert_to('PASTE-THE-SECRET-HERE', 'UTF8')), 'hex'))
--   on conflict (id) do update set secret_hash = excluded.secret_hash;
-- Change the free minutes later with:  update notetaker_private.config set free_minutes = 300;
-- ---------------------------------------------------------------
