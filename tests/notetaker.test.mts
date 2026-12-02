import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { botRequest, meetingsToJoin, parseMeetingLink, safeBaseUrl, speakersOf, transcriptText } from "../src/lib/notetaker.ts";

test("reads Meet, Teams and Zoom links; refuses anything else", () => {
  assert.deepEqual(parseMeetingLink("https://meet.google.com/abc-defg-hij?authuser=0"), {
    platform: "google_meet",
    nativeId: "abc-defg-hij",
    meetingUrl: "https://meet.google.com/abc-defg-hij?authuser=0",
  });
  const t = parseMeetingLink("https://teams.microsoft.com/meet/397421056486982?p=X8hcQVTn");
  assert.equal(t?.platform, "teams");
  assert.equal(t?.nativeId, "397421056486982");
  assert.equal(t?.passcode, "X8hcQVTn");
  const classic = parseMeetingLink("https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc%40thread.v2/0?context=%7b%7d");
  assert.equal(classic?.nativeId, "", "classic links are sent whole");
  const z = parseMeetingLink("https://us02web.zoom.us/j/81234567890?pwd=secret");
  assert.equal(z?.nativeId, "81234567890");
  assert.equal(z?.passcode, "secret");
  for (const bad of ["http://meet.google.com/abc-defg-hij", "https://meet.google.com.evil.com/abc-defg-hij", "https://example.com/j/123456789", "not a link", "https://meet.google.com/landing"]) {
    assert.equal(parseMeetingLink(bad), null, bad);
  }
});

test("the bot request: visible name, passcode separate, classic Teams link whole, language only when chosen", () => {
  assert.deepEqual(botRequest(parseMeetingLink("https://teams.microsoft.com/meet/397421056486982?p=X8")!), {
    recording_enabled: false,
    bot_name: "ActionBrain Notetaker",
    platform: "teams",
    native_meeting_id: "397421056486982",
    passcode: "X8",
  });
  const classic = botRequest(parseMeetingLink("https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc%40thread.v2/0?context=x")!);
  assert.ok(classic.meeting_url && !classic.native_meeting_id);
  assert.equal(botRequest(parseMeetingLink("https://meet.google.com/abc-defg-hij")!, { language: "tamil" }).language, "ta");
  assert.equal(botRequest(parseMeetingLink("https://meet.google.com/abc-defg-hij")!, { language: null }).language, undefined, "auto per speaker turn");
});

test("speaker-labelled transcript: in time order, one paragraph per turn, repeats dropped", () => {
  const segs = [
    { speaker: "Priya", text: "Quote Friday-kulla anuppuren.", absolute_start_time: "2026-11-28T10:00:05Z" },
    { speaker: "Afrose", text: "Okay, thanks.", absolute_start_time: "2026-11-28T10:00:09Z" },
    { speaker: "Priya", text: "Hi all,", absolute_start_time: "2026-11-28T10:00:01Z" },
    { speaker: "Priya", text: "Quote Friday-kulla anuppuren.", absolute_start_time: "2026-11-28T10:00:05Z" },
    { speaker: "", text: "  ", absolute_start_time: "2026-11-28T10:00:10Z" },
  ];
  assert.equal(transcriptText(segs, { timeZone: "UTC" }), "[10:00] Priya: Hi all, Quote Friday-kulla anuppuren.\n\n[10:00] Afrose: Okay, thanks.");
  assert.equal(transcriptText(segs, { timeZone: "Asia/Kolkata" }).slice(0, 14), "[15:30] Priya:", "shown in the user's own time zone");
  assert.deepEqual(speakersOf(segs), ["Priya", "Afrose"]);
  assert.equal(transcriptText([]), "");
});

test("who said what, when: a new time line for each speaker turn and every 2 minutes of one speaker", () => {
  const segs = [
    { speaker: "Deepak", text: "Status update first.", absolute_start_time: "2026-12-02T05:11:44Z" },
    { speaker: "Deepak", text: "Then the RCA.", absolute_start_time: "2026-12-02T05:12:10Z" },
    { speaker: "Deepak", text: "Still me, much later.", absolute_start_time: "2026-12-02T05:15:00Z" },
    { speaker: "Subathra", text: "Okay.", absolute_start_time: "2026-12-02T05:15:30Z" },
  ];
  assert.equal(
    transcriptText(segs, { timeZone: "Asia/Kolkata" }),
    "[10:41] Deepak: Status update first. Then the RCA.\n\n[10:45] Deepak: Still me, much later.\n\n[10:45] Subathra: Okay."
  );
  assert.equal(transcriptText([{ speaker: "A", text: "Hi", start_time: 75 }]), "[01:15] A: Hi", "relative times as mm:ss");
});

test("auto-join picks meetings starting now (2 min ago to 1 min ahead), with a link, not sent before", () => {
  const now = Date.parse("2026-11-28T10:00:00Z");
  const ev = (id: string, start: string, link: string | null, allDay = false) => ({ id, title: id, start, allDay, link });
  const picked = meetingsToJoin(
    [
      ev("now", "2026-11-28T10:00:30Z", "https://meet.google.com/abc-defg-hij"),
      ev("late", "2026-11-28T09:59:00Z", "https://meet.google.com/abc-defg-hij"),
      ev("soon", "2026-11-28T10:05:00Z", "https://meet.google.com/abc-defg-hij"),
      ev("old", "2026-11-28T09:50:00Z", "https://meet.google.com/abc-defg-hij"),
      ev("nolink", "2026-11-28T10:00:00Z", null),
      ev("phone", "2026-11-28T10:00:00Z", "https://example.com/call"),
      ev("done", "2026-11-28T10:00:00Z", "https://meet.google.com/abc-defg-hij"),
      ev("allday", "2026-11-28", "https://meet.google.com/abc-defg-hij", true),
    ],
    now,
    new Set(["done"])
  );
  assert.deepEqual(picked.map((p) => p.id), ["now", "late"]);
});

test("the server only talks to a public https bot service (no internal addresses)", () => {
  assert.equal(safeBaseUrl("https://api.cloud.vexa.ai/"), "https://api.cloud.vexa.ai");
  assert.equal(safeBaseUrl("https://vexa.mycompany.com/api"), "https://vexa.mycompany.com/api");
  for (const bad of ["http://api.cloud.vexa.ai", "https://localhost:18056", "https://127.0.0.1", "https://10.0.0.5", "https://[::1]", "https://vexa.local", "https://intranet", "https://user:pw@vexa.ai", "ftp://x.com"]) {
    assert.equal(safeBaseUrl(bad), null, bad);
  }
});

test("the relay: logged-in users only, four fixed actions, no redirects, key never stored", () => {
  const route = readFileSync("src/app/api/notetaker/route.ts", "utf8");
  assert.ok(route.includes('if (!auth) return Response.json({ error: "Not logged in." }, { status: 401 })'));
  assert.ok(route.includes('redirect: "error"'));
  assert.ok(route.includes("safeBaseUrl("));
  assert.ok(!/\.from\(|insert\(|upsert\(/.test(route), "nothing is saved by the relay");
  for (const a of ['case "send"', 'case "status"', 'case "transcript"', 'case "stop"']) assert.ok(route.includes(a));
});

test("Zoom: invite links, web-client links and the host's start link all become the standard join link; Vexa gets meeting_url", () => {
  for (const link of [
    "https://us02web.zoom.us/j/83739445262?pwd=abc.1",
    "https://app.zoom.us/wc/83739445262/start?ref_from=launch&ts=1&fromPWA=1&pwd=abc.1",
    "https://app.zoom.us/wc/join/83739445262?pwd=abc.1",
  ]) {
    const r = parseMeetingLink(link);
    assert.equal(r?.nativeId, "83739445262", link);
    assert.equal(r?.meetingUrl, "https://zoom.us/j/83739445262?pwd=abc.1", link);
  }
  const body = botRequest(parseMeetingLink("https://zoom.us/j/83739445262?pwd=abc.1")!);
  assert.equal(body.platform, "zoom");
  assert.equal(body.meeting_url, "https://zoom.us/j/83739445262?pwd=abc.1", "Vexa refuses Zoom without meeting_url");
  assert.equal(parseMeetingLink("https://zoom.us/profile"), null);
});

test("a bot that never got in or heard nothing uses 0 minutes", () => {
  const route = readFileSync("src/app/api/notetaker/hosted/route.ts", "utf8");
  assert.ok(route.includes("const minutes = segments.length ? minutesFromSegments(segments) : 0;"));
});
