// One run of the Outlook auto-join scheduler (Milestone 39), called every minute by ActionBrain's bot server.
//  1. For everyone who switched auto-join on: read the calendar around now and send a bot to each meeting that is starting.
//  2. For every auto-join bot that has left its meeting: fetch the transcript and save the notes into that user's Meetings.
// Everything it needs is passed in (database calls, bot server, Microsoft), so it can be tested without any network.

import type { GraphEvent } from "./microsoft.ts";
import { botRequest, cleanBotReply, minutesFromSegments, transcriptText, type Segment } from "./notetaker.ts";
import { eventsToJoin, type AutojoinMode } from "./outlook-autojoin.ts";

export type AutojoinUser = { user_id: string; encrypted_refresh_token: string; mode: string; time_zone: string };
export type OpenSession = { session_id: string; user_id: string; platform: string; native_meeting_id: string; sent_at: string };
type VexaReply = { ok: boolean; status: number; json: unknown };

export type TickDeps = {
  now: number;
  users(): Promise<AutojoinUser[]>;
  checked(user: string, encryptedToken: string | null, error: string | null): Promise<void>;
  start(user: string, eventId: string, platform: string, nativeId: string, title: string, startsAt: string, attendees: string): Promise<{ session_id: string | null; outcome: string }>;
  open(): Promise<OpenSession[]>;
  collect(session: string, minutes: number, ok: boolean, transcript: string): Promise<void>;
  vexa(method: string, path: string, body?: unknown): Promise<VexaReply>;
  /** Swaps the stored (encrypted) Microsoft sign-in for an access token; returns the new encrypted sign-in when Microsoft rotated it. */
  signIn(encrypted: string): Promise<{ accessToken: string; rotated: string | null }>;
  calendar(accessToken: string, from: Date, to: Date): Promise<GraphEvent[]>;
  /** Stop starting new work after this moment (the website gives a request about a minute). */
  deadline: number;
};

export type TickResult = { users: number; sent: number; collected: number; errors: number };

const MIN = 60_000;
const GRACE = 2 * MIN; // a bot that was just sent may not show up as running yet
const GIVE_UP = 6 * 60 * MIN; // a transcript that still cannot be fetched after 6 hours is recorded as failed

export async function runTick(d: TickDeps): Promise<TickResult> {
  const result: TickResult = { users: 0, sent: 0, collected: 0, errors: 0 };
  const users = await d.users();
  result.users = users.length;
  const zones = new Map(users.map((u) => [u.user_id, u.time_zone]));

  // 1. send bots
  for (const u of users) {
    if (Date.now() > d.deadline) break;
    try {
      const { accessToken, rotated } = await d.signIn(u.encrypted_refresh_token);
      const events = await d.calendar(accessToken, new Date(d.now - 3 * MIN), new Date(d.now + 2 * MIN));
      for (const ev of eventsToJoin(events, d.now, new Set(), u.mode as AutojoinMode)) {
        const s = await d.start(u.user_id, ev.id, ev.ref.platform, ev.ref.nativeId, ev.title, ev.start, ev.attendees.join(", "));
        if (s.outcome !== "sent" || !s.session_id) continue;
        const sent = await d.vexa("POST", "/bots", botRequest(ev.ref));
        if (sent.ok) result.sent++;
        else await d.collect(s.session_id, 0, false, ""); // not charged; shows as "could not join"
      }
      await d.checked(u.user_id, rotated, null);
    } catch (e) {
      result.errors++;
      await d.checked(u.user_id, null, e instanceof Error ? e.message.slice(0, 300) : "Could not read the calendar.").catch(() => {});
    }
  }

  // 2. collect bots that have left
  const open = await d.open();
  if (!open.length) return result;
  const status = await d.vexa("GET", "/bots/status");
  if (!status.ok) return result; // try again next minute
  const running = new Set(
    (cleanBotReply("status", status.json) as { running: { platform?: string; native_meeting_id?: string }[] }).running.map((r) => `${r.platform}/${r.native_meeting_id}`)
  );
  for (const o of open) {
    if (Date.now() > d.deadline) break;
    const age = d.now - Date.parse(o.sent_at);
    if (age < GRACE || running.has(`${o.platform}/${o.native_meeting_id}`)) continue;
    const tr = await d.vexa("GET", `/transcripts/${o.platform}/${encodeURIComponent(o.native_meeting_id)}`);
    if (!tr.ok) {
      if (age > GIVE_UP) await d.collect(o.session_id, 0, false, "");
      continue;
    }
    // a recurring meeting keeps the same ID: keep only what was said after this bot was sent
    const since = Date.parse(o.sent_at) - 5 * MIN;
    const segments = (cleanBotReply("transcript", tr.json) as { segments: Segment[] }).segments.filter((s) => {
      const t = typeof s.absolute_start_time === "string" ? Date.parse(s.absolute_start_time) : NaN;
      return Number.isNaN(t) || t >= since;
    });
    const text = transcriptText(segments, { timeZone: zones.get(o.user_id) || "UTC" });
    await d.collect(o.session_id, segments.length ? minutesFromSegments(segments) : 0, true, text);
    result.collected++;
  }
  return result;
}
