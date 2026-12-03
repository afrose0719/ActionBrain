import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { minutesFromSegments } from "../src/lib/notetaker.ts";

test("minutes are counted from the first word to the last, rounded up", () => {
  assert.equal(
    minutesFromSegments([
      { text: "a", absolute_start_time: "2026-12-01T10:00:00Z", absolute_end_time: "2026-12-01T10:00:05Z" },
      { text: "b", absolute_start_time: "2026-12-01T10:30:00Z", absolute_end_time: "2026-12-01T10:30:01Z" },
    ]),
    31
  );
  assert.equal(minutesFromSegments([{ text: "hi", start_time: 3, end_time: 4 }]), 1, "anything said counts at least 1");
  assert.equal(minutesFromSegments([]), 0);
});

test("hosted notetaker: the database limit is checked BEFORE the bot is sent; the secret comes from the server only", () => {
  const r = readFileSync("src/app/api/notetaker/hosted/route.ts", "utf8");
  const send = r.slice(r.indexOf('if (action === "send")'));
  assert.ok(send.indexOf('db.rpc("notetaker_start"') < send.indexOf('vexa(cfg, "POST", "/bots"'), "limit before sending");
  const lib = readFileSync("src/lib/notetaker-server.ts", "utf8");
  assert.ok(lib.includes("env.NOTETAKER_SECRET") && r.includes("hostedConfig as config") && !/b\.secret|body\.secret/.test(r), "the secret never comes from the browser");
  assert.ok(r.includes("recording_enabled: false"));
  assert.ok(r.includes('if (/NO_MINUTES/.test(error.message)) return Response.json({ error: "NO_MINUTES" }, { status: 402 })'));
});

test("hosted notetaker: users only see and act on their own sessions", () => {
  const r = readFileSync("src/app/api/notetaker/hosted/route.ts", "utf8");
  assert.ok(r.includes('.from("notetaker_sessions")') && r.includes('.eq("id", sessionId)'), "stop/transcript act on the user's own session (RLS)");
  assert.ok(r.includes("running.filter((x) => x.native_meeting_id && mine.has(x.native_meeting_id))"), "status only lists the user's meetings");
  assert.ok(!r.includes("nativeId") || !/b\.nativeId/.test(r), "the browser cannot name an arbitrary meeting to collect");
});

test("the panel stops the bot when the month's minutes run out and explains the limit", () => {
  const p = readFileSync("src/components/notetaker-panel.tsx", "utf8");
  assert.ok(p.includes("(Date.now() - b.sentAt) / 60_000 >= b.minutesLeft"));
  assert.ok(p.includes("free minutes every month"));
  assert.ok(p.includes("Windows helper and phone notes"));
});
