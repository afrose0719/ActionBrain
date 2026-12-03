import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

// Milestone 39 in a real Postgres (PGlite): Outlook auto-join runs with no signed-in user, so every step needs the server secret,
// touches only the user named, respects the month's minutes, and never sends two bots for one calendar event.
const A = "11111111-1111-1111-1111-111111111111";
const B = "22222222-2222-2222-2222-222222222222";
const SECRET = "test-secret-" + "x".repeat(40);

async function setup() {
  const db = new PGlite();
  await db.exec(`
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}'::jsonb);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.uid', true), '')::uuid $$;
    create role anon; create role authenticated;
    create table public.meetings (id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid(), title text not null,
      meeting_date timestamptz not null default now(), attendees text, transcript text not null, status text not null default 'new');
  `);
  await db.exec(readFileSync("supabase/milestone38-notetaker-minutes.sql", "utf8"));
  await db.exec(readFileSync("supabase/milestone39-outlook-autojoin.sql", "utf8"));
  await db.exec(readFileSync("supabase/milestone39-outlook-autojoin.sql", "utf8")); // safe to run twice
  await db.query(`insert into auth.users (id) values ($1), ($2)`, [A, B]);
  await db.query(`insert into notetaker_private.config (secret_hash) values (encode(sha256(convert_to($1, 'UTF8')), 'hex'))`, [SECRET]);
  await db.query(`insert into public.notetaker_autojoin (user_id, encrypted_refresh_token, mode, time_zone) values ($1, 'enc-a', 'all', 'Asia/Kolkata'), ($2, 'enc-b', 'off', 'UTC')`, [A, B]);
  const start = async (user = A, event = "ev1", secret = SECRET) =>
    (await db.query<{ session_id: string | null; outcome: string }>(`select * from public.notetaker_autojoin_start($1, $2, $3, 'teams', '475811871959004', 'Standup', now(), 'Deepak, Subathra')`, [secret, user, event])).rows[0];
  const collect = async (sid: string, minutes: number, ok: boolean, transcript: string) =>
    (await db.query<{ mid: string | null }>(`select public.notetaker_autojoin_collect($1, $2, $3, $4, $5) as mid`, [SECRET, sid, minutes, ok, transcript])).rows[0].mid;
  return { db, start, collect };
}

test("only users who switched it on are listed, and only with the secret", async () => {
  const t = await setup();
  await assert.rejects(t.db.query(`select * from public.notetaker_autojoin_users('guess')`), /not allowed/);
  const rows = (await t.db.query<{ user_id: string; time_zone: string }>(`select * from public.notetaker_autojoin_users($1)`, [SECRET])).rows;
  assert.deepEqual(rows.map((r) => [r.user_id, r.time_zone]), [[A, "Asia/Kolkata"]]);
});

test("one bot per calendar event; a user with auto-join off gets none; a wrong secret is refused", async () => {
  const t = await setup();
  await assert.rejects(t.start(A, "ev1", "guess"), /not allowed/);
  const first = await t.start();
  assert.equal(first.outcome, "sent");
  assert.ok(first.session_id);
  assert.deepEqual(await t.start(), { session_id: null, outcome: "duplicate" }, "the same event a minute later: already handled");
  await assert.rejects(t.start(B), /auto-join is off/);
  const s = (await t.db.query<{ user_id: string; status: string }>(`select user_id, status from public.notetaker_sessions`)).rows;
  assert.deepEqual(s, [{ user_id: A, status: "sent" }]);
});

test("when the bot leaves, the notes land in that user's Meetings and the minutes count; silence costs nothing", async () => {
  const t = await setup();
  const sid = (await t.start()).session_id!;
  const open = (await t.db.query<{ session_id: string }>(`select * from public.notetaker_autojoin_open($1)`, [SECRET])).rows;
  assert.deepEqual(open.map((o) => o.session_id), [sid]);
  const mid = await t.collect(sid, 42, true, "[10:41] Deepak: Status update first.");
  assert.ok(mid);
  const m = (await t.db.query<{ user_id: string; title: string; attendees: string; transcript: string }>(`select user_id, title, attendees, transcript from public.meetings`)).rows[0];
  assert.deepEqual(m, { user_id: A, title: "Standup", attendees: "Deepak, Subathra", transcript: "[10:41] Deepak: Status update first." });
  assert.equal((await t.db.query<{ minutes: number }>(`select minutes from public.notetaker_sessions`)).rows[0].minutes, 42);
  assert.equal(await t.collect(sid, 99, true, "again"), null, "collected once");
  assert.equal((await t.db.query(`select * from public.notetaker_autojoin_open($1)`, [SECRET])).rows.length, 0);

  const quiet = (await t.start(A, "ev2")).session_id!;
  assert.equal(await t.collect(quiet, 30, true, "  "), null);
  const row = (await t.db.query<{ minutes: number; status: string }>(`select minutes, status from public.notetaker_sessions where id = $1`, [quiet])).rows[0];
  assert.deepEqual(row, { minutes: 0, status: "failed" });
  const outcome = (await t.db.query<{ outcome: string }>(`select outcome from public.notetaker_autojoin_events where event_id = 'ev2'`)).rows[0].outcome;
  assert.equal(outcome, "nothing_heard");
});

test("no minutes left: refused once and remembered, so the scheduler does not retry every minute", async () => {
  const t = await setup();
  await t.db.query(`update notetaker_private.config set free_minutes = 0`);
  assert.deepEqual(await t.start(), { session_id: null, outcome: "no_minutes" });
  assert.equal((await t.start()).outcome, "duplicate");
  const outcome = (await t.db.query<{ outcome: string }>(`select outcome from public.notetaker_autojoin_events`)).rows[0].outcome;
  assert.equal(outcome, "no_minutes");
});

test("a fresh sign-in from Microsoft replaces the stored one; an empty one keeps it", async () => {
  const t = await setup();
  await t.db.query(`select public.notetaker_autojoin_checked($1, $2, 'enc-new', null)`, [SECRET, A]);
  await t.db.query(`select public.notetaker_autojoin_checked($1, $2, '', 'Microsoft asked to reconnect')`, [SECRET, A]);
  const r = (await t.db.query<{ encrypted_refresh_token: string; last_error: string }>(`select encrypted_refresh_token, last_error from public.notetaker_autojoin where user_id = $1`, [A])).rows[0];
  assert.deepEqual(r, { encrypted_refresh_token: "enc-new", last_error: "Microsoft asked to reconnect" });
});

test("users can manage only their own setting and can never write the event log", () => {
  const sql = readFileSync("supabase/milestone39-outlook-autojoin.sql", "utf8");
  assert.match(sql, /for update to authenticated using \(user_id = auth\.uid\(\)\) with check \(user_id = auth\.uid\(\)\)/);
  assert.match(sql, /revoke insert, update, delete on public\.notetaker_autojoin_events from authenticated/);
  for (const fn of ["notetaker_autojoin_users", "notetaker_autojoin_checked", "notetaker_autojoin_start", "notetaker_autojoin_open", "notetaker_autojoin_collect"]) {
    const body = sql.split(`function public.${fn}(`)[1].split("end $$;")[0];
    assert.match(body, /perform notetaker_private\.check_secret\(p_secret\);/, fn);
  }
});
