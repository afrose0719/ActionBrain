import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { eventsToJoin, isTimeZone, meetingRefFromEvent } from "../src/lib/outlook-autojoin.ts";
import { runTick, type TickDeps } from "../src/lib/autojoin-tick.ts";
import { buildAuthUrl, CALENDAR_SCOPES, exchangeCode, type GraphEvent } from "../src/lib/microsoft.ts";

const INVITE = `________________________________________________________________________________
Microsoft Teams meeting
Join: https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc%40thread.v2/0?context=%7b%7d
Meeting ID: 475 811 871 959 004
Passcode: sR4mKH
________________________________________________________________________________`;

test("Outlook invitation: the short Teams ID and passcode are used when Outlook stores the classic link", () => {
  const ref = meetingRefFromEvent({ onlineMeeting: { joinUrl: "https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc%40thread.v2/0?context=%7b%7d" }, body: { content: INVITE } });
  assert.equal(ref?.platform, "teams");
  assert.equal(ref?.nativeId, "475811871959004");
  assert.equal(ref?.passcode, "sR4mKH");
});

test("Outlook invitation: a new-style join link wins; Meet and Zoom links in the text or location work; nothing else does", () => {
  assert.equal(meetingRefFromEvent({ onlineMeeting: { joinUrl: "https://teams.microsoft.com/meet/397421056486982?p=X8" } })?.nativeId, "397421056486982");
  assert.equal(meetingRefFromEvent({ body: { content: "Join at https://meet.google.com/abc-defg-hij." } })?.nativeId, "abc-defg-hij");
  assert.equal(meetingRefFromEvent({ location: { displayName: "https://us02web.zoom.us/j/81234567890?pwd=abc" } })?.platform, "zoom");
  assert.equal(meetingRefFromEvent({ body: { content: "Room 4B, bring the laptop. Meeting ID: 123 456 789 012" } }), null, "an ID without Teams is not guessed");
  assert.equal(meetingRefFromEvent({ body: { content: "https://example.com/call" } }), null);
  assert.equal(meetingRefFromEvent({}), null);
});

const ev = (id: string, start: string, extra: Partial<GraphEvent> = {}): GraphEvent => ({
  id,
  subject: id,
  start: { dateTime: start, timeZone: "UTC" },
  onlineMeeting: { joinUrl: "https://teams.microsoft.com/meet/397421056486982?p=X8" },
  isOrganizer: false,
  ...extra,
});

test("which calendar meetings get a bot: starting now, not cancelled, not declined; 'mine' = only ones I organise; one bot per meeting", () => {
  const now = Date.parse("2026-12-03T04:30:00Z");
  const events = [
    ev("now", "2026-12-03T04:30:00.0000000"),
    ev("same-meeting-twice", "2026-12-03T04:30:00.0000000"),
    ev("cancelled", "2026-12-03T04:30:00.0000000", { isCancelled: true, onlineMeeting: { joinUrl: "https://meet.google.com/abc-defg-hij" } }),
    ev("declined", "2026-12-03T04:30:00.0000000", { responseStatus: { response: "declined" }, onlineMeeting: { joinUrl: "https://meet.google.com/bcd-efgh-ijk" } }),
    ev("later", "2026-12-03T04:45:00.0000000", { onlineMeeting: { joinUrl: "https://meet.google.com/cde-fghi-jkl" } }),
    ev("mine", "2026-12-03T04:29:00.0000000", { isOrganizer: true, onlineMeeting: { joinUrl: "https://meet.google.com/def-ghij-klm" }, attendees: [{ emailAddress: { name: "Deepak" } }, { emailAddress: { name: "Subathra" } }] }),
    ev("in-person", "2026-12-03T04:30:00.0000000", { onlineMeeting: null }),
  ];
  assert.deepEqual(eventsToJoin(events, now, new Set(), "all").map((e) => e.id), ["now", "mine"]);
  const mine = eventsToJoin(events, now, new Set(), "mine");
  assert.deepEqual(mine.map((e) => e.id), ["mine"]);
  assert.deepEqual(mine[0].attendees, ["Deepak", "Subathra"]);
  assert.equal(mine[0].start, "2026-12-03T04:29:00.0000000Z", "Graph's zone-less UTC time is marked as UTC");
});

test("time zones are checked before they are stored", () => {
  assert.ok(isTimeZone("Asia/Kolkata"));
  assert.ok(!isTimeZone("Mars/Base"));
  assert.ok(!isTimeZone(42));
});

test("the calendar sign-in asks only for Calendars.Read (never chats) and checks it was granted", async () => {
  const url = new URL(buildAuthUrl("client", "https://x/microsoft/callback", "s".repeat(20), "organizations", CALENDAR_SCOPES));
  assert.equal(url.searchParams.get("scope"), "openid profile offline_access User.Read Calendars.Read");
  const fake = async () => new Response(JSON.stringify({ refresh_token: "r", access_token: "a", scope: "User.Read" }), { status: 200 });
  await assert.rejects(
    exchangeCode("c", "r", fake, { MICROSOFT_CLIENT_ID: "i", MICROSOFT_CLIENT_SECRET: "s" }, { scopes: CALENDAR_SCOPES, required: "Calendars.Read", refusal: "Calendar access was not granted." }),
    /Calendar access was not granted/
  );
});

function fakeDeps(over: Partial<TickDeps> = {}) {
  const now = Date.parse("2026-12-03T04:30:30Z");
  const log: string[] = [];
  const started = new Set<string>();
  const deps: TickDeps = {
    now,
    deadline: Date.now() + 60_000,
    users: async () => [{ user_id: "A", encrypted_refresh_token: "enc", mode: "all", time_zone: "Asia/Kolkata" }],
    checked: async (u, token, error) => void log.push(`checked ${u} ${token} ${error}`),
    start: async (u, eventId) => {
      if (started.has(eventId)) return { session_id: null, outcome: "duplicate" };
      started.add(eventId);
      return { session_id: `s-${eventId}`, outcome: "sent" };
    },
    open: async () => [],
    collect: async (s, minutes, ok, text) => void log.push(`collect ${s} ${minutes} ${ok} ${JSON.stringify(text)}`),
    vexa: async (method, path, body) => {
      log.push(`${method} ${path}${body ? " " + JSON.stringify(body) : ""}`);
      return { ok: true, status: 200, json: {} };
    },
    signIn: async () => ({ accessToken: "at", rotated: "enc2" }),
    calendar: async () => [ev("standup", "2026-12-03T04:30:00.0000000")],
    ...over,
  };
  return { deps, log };
}

test("tick: sends one bot to the meeting starting now and stores Microsoft's new sign-in", async () => {
  const { deps, log } = fakeDeps();
  const r = await runTick(deps);
  assert.deepEqual(r, { users: 1, sent: 1, collected: 0, errors: 0 });
  assert.ok(log.some((l) => l.startsWith('POST /bots {"bot_name":"ActionBrain Notetaker","recording_enabled":false,"platform":"teams","native_meeting_id":"397421056486982","passcode":"X8"}')));
  assert.ok(log.includes("checked A enc2 null"));
  const again = await runTick(deps);
  assert.equal(again.sent, 0, "the next minute does not send a second bot");
});

test("tick: a bot the server refuses is recorded as failed (0 minutes); a calendar error is shown to that user only", async () => {
  const { deps, log } = fakeDeps({ vexa: async () => ({ ok: false, status: 409, json: {} }) });
  await runTick(deps);
  assert.ok(log.includes('collect s-standup 0 false ""'));
  const broken = fakeDeps({ signIn: async () => Promise.reject(new Error("Microsoft access has expired or was removed. Please reconnect.")) });
  const r = await runTick(broken.deps);
  assert.equal(r.errors, 1);
  assert.ok(broken.log.includes("checked A null Microsoft access has expired or was removed. Please reconnect."));
});

test("tick: when a bot has left, its transcript (only this meeting's part, in the user's time zone) is saved", async () => {
  const sentAt = "2026-12-03T04:00:00Z";
  const { deps, log } = fakeDeps({
    calendar: async () => [],
    open: async () => [
      { session_id: "gone", user_id: "A", platform: "teams", native_meeting_id: "111111111", sent_at: sentAt },
      { session_id: "still-in", user_id: "A", platform: "teams", native_meeting_id: "222222222", sent_at: sentAt },
      { session_id: "just-sent", user_id: "A", platform: "teams", native_meeting_id: "333333333", sent_at: "2026-12-03T04:30:00Z" },
    ],
    vexa: async (method, path) => {
      log.push(`${method} ${path}`);
      if (path === "/bots/status") return { ok: true, status: 200, json: { running_bots: [{ platform: "teams", native_meeting_id: "222222222" }] } };
      return {
        ok: true,
        status: 200,
        json: {
          segments: [
            { speaker: "Deepak", text: "Last week's call.", absolute_start_time: "2026-11-26T04:05:00Z", absolute_end_time: "2026-11-26T04:06:00Z" },
            { speaker: "Deepak", text: "Status update first.", absolute_start_time: "2026-12-03T04:11:44Z", absolute_end_time: "2026-12-03T04:12:00Z" },
            { speaker: "Subathra", text: "Okay.", absolute_start_time: "2026-12-03T04:15:30Z", absolute_end_time: "2026-12-03T04:15:40Z" },
          ],
        },
      };
    },
  });
  const r = await runTick(deps);
  assert.equal(r.collected, 1);
  assert.ok(log.includes("GET /transcripts/teams/111111111"));
  assert.ok(!log.some((l) => l.includes("222222222") && l.startsWith("GET /transcripts")), "a bot still in the meeting is left alone");
  assert.ok(!log.some((l) => l.includes("333333333") && l.startsWith("GET /transcripts")), "a bot sent a moment ago is given time to appear");
  assert.ok(log.includes('collect gone 4 true "[09:41] Deepak: Status update first.\\n\\n[09:45] Subathra: Okay."'));
});

test("the tick endpoint needs its own long secret and has no service-role key", () => {
  const route = readFileSync("src/app/api/notetaker/autojoin/tick/route.ts", "utf8");
  assert.ok(route.includes("tickSecret.length < 32"));
  assert.ok(route.includes("timingSafeEqual"));
  assert.ok(!/service_role|SERVICE_ROLE/.test(route));
  const clock = readFileSync("deploy/notetaker-server/tick.mjs", "utf8");
  assert.ok(clock.includes('startsWith("https://")'), "the secret is only ever sent over https");
});
