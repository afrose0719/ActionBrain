import { getUserClient } from "@/lib/server-auth";
import { encrypt } from "@/lib/crypto";
import { LIMITS, readJsonBody } from "@/lib/body";
import { CALENDAR_SCOPE, CALENDAR_SCOPES, MicrosoftError, buildAuthUrl, exchangeCode, microsoftConfig, redirectUri } from "@/lib/microsoft";
import { AUTOJOIN_MODES, isTimeZone } from "@/lib/outlook-autojoin";
import { hostedConfig } from "@/lib/notetaker-server";

// Settings for Outlook calendar auto-join (Milestone 39). The user's own row only (Row Level Security); the scheduler is ./tick.
//   GET               -> status, and the last meetings it joined
//   GET ?state=...    -> the Microsoft sign-in link (asks only to read the calendar)
//   POST { code, timeZone } -> finish signing in, store the sign-in encrypted, switch on ("all meetings")
//   PATCH { mode, timeZone } -> "all" | "mine" | "off"
//   DELETE            -> forget the sign-in

export async function GET(request: Request) {
  const auth = await getUserClient(request);
  if (!auth) return Response.json({ error: "Not logged in." }, { status: 401 });
  const ms = microsoftConfig();
  const configured = !!ms && !!hostedConfig() && !!process.env.NOTETAKER_TICK_SECRET;

  const state = new URL(request.url).searchParams.get("state");
  if (state !== null) {
    if (!ms || !configured) return Response.json({ error: "Outlook auto-join is not set up on this server yet." }, { status: 503 });
    if (!/^[A-Za-z0-9-]{16,80}$/.test(state)) return Response.json({ error: "Bad request." }, { status: 400 });
    return Response.json({ url: buildAuthUrl(ms.id, redirectUri(request), state, ms.tenant, CALENDAR_SCOPES) });
  }

  const db = auth.supabase;
  const { data: row, error } = await db.from("notetaker_autojoin").select("account, mode, time_zone, connected_at, checked_at, last_error").maybeSingle();
  if (error) return Response.json({ configured: false, connected: false, error: "Outlook auto-join is not set up yet." });
  const { data: recent } = await db
    .from("notetaker_autojoin_events")
    .select("title, starts_at, outcome, meeting_id")
    .order("starts_at", { ascending: false })
    .limit(5);
  return Response.json({
    configured,
    connected: !!row,
    account: row?.account ?? null,
    mode: row?.mode ?? "off",
    checkedAt: row?.checked_at ?? null,
    lastError: row?.last_error ?? null,
    recent: recent ?? [],
  });
}

export async function POST(request: Request) {
  const auth = await getUserClient(request);
  if (!auth) return Response.json({ error: "Not logged in." }, { status: 401 });
  const read = await readJsonBody(request, LIMITS.small);
  if (!read.ok) return read.response;
  const code = typeof read.value?.code === "string" ? read.value.code : "";
  if (!code || code.length > 4000) return Response.json({ error: "Missing code." }, { status: 400 });
  const timeZone = isTimeZone(read.value?.timeZone) ? read.value.timeZone : "UTC";
  try {
    const { refreshToken, identity } = await exchangeCode(code, redirectUri(request), fetch, process.env, {
      scopes: CALENDAR_SCOPES,
      required: CALENDAR_SCOPE,
      refusal: "Calendar access was not granted. Connect again and approve reading your calendar.",
    });
    const { error } = await auth.supabase.from("notetaker_autojoin").upsert({
      user_id: auth.user.id,
      encrypted_refresh_token: encrypt(refreshToken),
      account: identity.account,
      mode: "all",
      time_zone: timeZone,
      connected_at: new Date().toISOString(),
      checked_at: null,
      last_error: null,
    });
    if (error) return Response.json({ error: "Could not save. Has milestone39 been run in Supabase?" }, { status: 500 });
    return Response.json({ ok: true, account: identity.account });
  } catch (e) {
    if (e instanceof MicrosoftError) return Response.json({ error: e.message, code: e.code }, { status: 400 });
    return Response.json({ error: "Could not connect." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const auth = await getUserClient(request);
  if (!auth) return Response.json({ error: "Not logged in." }, { status: 401 });
  const read = await readJsonBody(request, LIMITS.small);
  if (!read.ok) return read.response;
  const mode = read.value?.mode;
  if (mode !== "off" && !AUTOJOIN_MODES.includes(mode)) return Response.json({ error: "Bad request." }, { status: 400 });
  const update: Record<string, string> = { mode };
  if (isTimeZone(read.value?.timeZone)) update.time_zone = read.value.timeZone;
  const { error } = await auth.supabase.from("notetaker_autojoin").update(update).eq("user_id", auth.user.id);
  if (error) return Response.json({ error: "Could not save." }, { status: 500 });
  return Response.json({ ok: true });
}

export async function DELETE(request: Request) {
  const auth = await getUserClient(request);
  if (!auth) return Response.json({ error: "Not logged in." }, { status: 401 });
  const { error } = await auth.supabase.from("notetaker_autojoin").delete().eq("user_id", auth.user.id);
  if (error) return Response.json({ error: "Could not disconnect." }, { status: 500 });
  return Response.json({ ok: true });
}
