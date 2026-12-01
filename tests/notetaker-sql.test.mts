import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

// Milestone 38 in a real Postgres (PGlite): free minutes per month, limit enforced in the database, server-only writes.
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
  `);
  await db.exec(readFileSync("supabase/milestone38-notetaker-minutes.sql", "utf8"));
  await db.exec(readFileSync("supabase/milestone38-notetaker-minutes.sql", "utf8")); // safe to run twice
  await db.query(`insert into auth.users (id) values ($1), ($2)`, [A, B]);
  await db.query(`insert into notetaker_private.config (secret_hash) values (encode(sha256(convert_to($1, 'UTF8')), 'hex'))`, [SECRET]);
  const as = async (user: string) => db.query(`select set_config('request.uid', $1, false)`, [user]);
  const usage = async () => (await db.query<{ used: number; allowed: number; free: number; extra: number }>(`select * from public.notetaker_usage()`)).rows[0];
  const start = async (secret = SECRET, id = "abc-defg-hij") =>
    (await db.query<{ session_id: string; minutes_left: number }>(`select * from public.notetaker_start($1, 'google_meet', $2, 'Standup')`, [secret, id])).rows[0];
  const finish = (sid: string, mins: number, secret = SECRET) => db.query(`select public.notetaker_finish($1, $2, $3, true)`, [secret, sid, mins]);
  return { db, as, usage, start, finish };
}

test("every user starts the month with 300 free minutes", async () => {
  const t = await setup();
  await t.as(A);
  const u = await t.usage();
  assert.equal(u.used, 0);
  assert.equal(u.allowed, 300);
  assert.equal(u.free, 300);
  assert.equal(u.extra, 0);
});

test("sending a bot needs the server secret; a wrong or missing secret is refused", async () => {
  const t = await setup();
  await t.as(A);
  await assert.rejects(t.start("guess"), /not allowed/);
  await assert.rejects(t.start(""), /not allowed/);
  const ok = await t.start();
  assert.equal(ok.minutes_left, 300);
});

test("minutes add up; when 300 are used the next bot is refused (NO_MINUTES); other users are unaffected", async () => {
  const t = await setup();
  await t.as(A);
  const s1 = await t.start();
  await t.finish(s1.session_id, 120);
  const s2 = await t.start(SECRET, "bcd-efgh-ijk");
  assert.equal(s2.minutes_left, 180);
  await t.finish(s2.session_id, 120);
  const s3 = await t.start(SECRET, "cde-fghi-jkl");
  await t.finish(s3.session_id, 60);
  assert.equal((await t.usage()).used, 300);
  await assert.rejects(t.start(SECRET, "def-ghij-klm"), /NO_MINUTES/);
  await t.as(B);
  assert.equal((await t.usage()).used, 0, "B has its own 300");
  assert.equal((await t.start()).minutes_left, 300);
});

test("a meeting counts at most 120 minutes; negative minutes count as 0; a session is finished once", async () => {
  const t = await setup();
  await t.as(A);
  const s = await t.start();
  await t.finish(s.session_id, 500);
  assert.equal((await t.usage()).used, 120);
  await t.finish(s.session_id, 5); // already finished: ignored
  assert.equal((await t.usage()).used, 120);
  const s2 = await t.start(SECRET, "bcd-efgh-ijk");
  await t.finish(s2.session_id, -40);
  assert.equal((await t.usage()).used, 120);
});

test("a user cannot finish another user's session", async () => {
  const t = await setup();
  await t.as(A);
  const s = await t.start();
  await t.as(B);
  await t.finish(s.session_id, 999);
  await t.as(A);
  assert.equal((await t.usage()).used, 0);
});

test("paid top-ups add minutes for that month only", async () => {
  const t = await setup();
  await t.as(A);
  await t.db.query(`insert into public.notetaker_topups (user_id, month, minutes) values ($1, notetaker_private.month_of(now()), 300)`, [A]);
  await t.db.query(`insert into public.notetaker_topups (user_id, month, minutes) values ($1, notetaker_private.month_of(now() - interval '40 days'), 999)`, [A]);
  const u = await t.usage();
  assert.equal(u.allowed, 600);
  assert.equal(u.extra, 300);
});

test("last month's minutes do not count this month (free minutes refill every month)", async () => {
  const t = await setup();
  await t.as(A);
  const s = await t.start();
  await t.finish(s.session_id, 120);
  await t.db.query(`update public.notetaker_sessions set created_at = now() - interval '40 days'`);
  assert.equal((await t.usage()).used, 0);
});

test("users can read but never write their sessions, top-ups or the private config", async () => {
  const sql = readFileSync("supabase/milestone38-notetaker-minutes.sql", "utf8");
  assert.match(sql, /revoke insert, update, delete on public\.notetaker_sessions from anon, authenticated/);
  assert.match(sql, /revoke insert, update, delete on public\.notetaker_topups from anon, authenticated/);
  assert.match(sql, /revoke all on all tables in schema notetaker_private from public, anon, authenticated/);
  assert.match(sql, /create policy "own sessions: read" on public\.notetaker_sessions for select to authenticated using \(user_id = auth\.uid\(\)\)/);
  assert.ok(!/grant usage on schema notetaker_private/.test(sql));
});
