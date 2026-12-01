import { getUserClient } from "@/lib/server-auth";
import { LIMITS, readJsonBody } from "@/lib/body";
import { botError, cleanBotReply, minutesFromSegments, type Segment } from "@/lib/notetaker";
import { pinnedRequest, readCa } from "@/lib/pinned-https";

// ActionBrain's OWN notetaker (Milestone 38): one bot server run by ActionBrain (open-source Vexa on our server), free minutes every
// month per user, checked and recorded INSIDE the database (supabase/milestone38-notetaker-minutes.sql).
// Server settings (Vercel): NOTETAKER_HOSTED_URL (our bot server), NOTETAKER_HOSTED_KEY (its API key), NOTETAKER_SECRET (proves to the
// database that this server is recording minutes; the browser never has it).
// Each user can only see, collect and stop the bots they sent: every call is matched to one of their own sessions first.

const PLATFORMS = new Set(["google_meet", "teams", "zoom"]);
const ID = /^[A-Za-z0-9-]{1,60}$/;
const BOT_FIELDS = ["bot_name", "platform", "native_meeting_id", "passcode", "meeting_url", "language"] as const;

function config() {
  const url = process.env.NOTETAKER_HOSTED_URL?.replace(/\/+$/, "");
  const key = process.env.NOTETAKER_HOSTED_KEY;
  const secret = process.env.NOTETAKER_SECRET;
  // NOTETAKER_HOSTED_CA: the server's own certificate (our server has no public certificate); trusted alone, nothing else.
  const ca = readCa(process.env.NOTETAKER_HOSTED_CA);
  return url && key && secret ? { url, key, secret, ca } : null;
}

async function vexa(cfg: { url: string; key: string; ca: string | null }, method: string, path: string, body?: unknown) {
  const headers = { "X-API-Key": cfg.key, "Content-Type": "application/json" };
  const payload = body ? JSON.stringify(body) : undefined;
  let ok: boolean, status: number, text: string;
  if (cfg.ca) {
    ({ ok, status, text } = await pinnedRequest(cfg.url + path, { method, headers, body: payload, ca: cfg.ca }));
  } else {
    const res = await fetch(cfg.url + path, { method, headers, body: payload, redirect: "error", signal: AbortSignal.timeout(20_000), cache: "no-store" });
    ({ ok, status } = res);
    text = await res.text();
  }
  const res = { ok, status };
  let json: unknown = null;
  try {
    json = text && text.length < 2_000_000 ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { ok: res.ok, status: res.status, json };
}

export async function POST(request: Request) {
  const auth = await getUserClient(request);
  if (!auth) return Response.json({ error: "Not logged in." }, { status: 401 });
  const read = await readJsonBody(request, LIMITS.small);
  if (!read.ok) return read.response;
  const b = read.value ?? {};
  const action = typeof b.action === "string" ? b.action : "";
  const cfg = config();
  const db = auth.supabase;

  if (action === "usage") {
    if (!cfg) return Response.json({ configured: false });
    const { data, error } = await db.rpc("notetaker_usage");
    if (error) return Response.json({ configured: false, error: "The notetaker minutes are not set up yet." });
    const u = (Array.isArray(data) ? data[0] : data) ?? {};
    return Response.json({ configured: true, used: u.used ?? 0, allowed: u.allowed ?? 0, free: u.free ?? 0, extra: u.extra ?? 0, resetsOn: u.resets_on });
  }
  if (!cfg) return Response.json({ error: "ActionBrain Notetaker is not available yet." }, { status: 503 });

  try {
    if (action === "send") {
      const bot: Record<string, string | boolean> = { recording_enabled: false };
      for (const f of BOT_FIELDS) {
        const v = b.bot?.[f];
        if (typeof v === "string" && v.length <= 2000) bot[f] = v;
      }
      const platform = String(bot.platform ?? "");
      const nativeId = String(bot.native_meeting_id ?? "");
      if (!PLATFORMS.has(platform) || !ID.test(nativeId)) {
        return Response.json({ error: "Paste a Google Meet, Teams (meeting ID) or Zoom link." }, { status: 400 });
      }
      const title = typeof b.title === "string" ? b.title.slice(0, 200) : "Meeting";
      // the database checks this month's minutes and records the session, or refuses (NO_MINUTES)
      const { data, error } = await db.rpc("notetaker_start", { p_secret: cfg.secret, p_platform: platform, p_native_id: nativeId, p_title: title });
      if (error) {
        if (/NO_MINUTES/.test(error.message)) return Response.json({ error: "NO_MINUTES" }, { status: 402 });
        return Response.json({ error: "The notetaker minutes are not set up yet." }, { status: 503 });
      }
      const row = (Array.isArray(data) ? data[0] : data) as { session_id: string; minutes_left: number };
      const sent = await vexa(cfg, "POST", "/bots", bot);
      if (!sent.ok) {
        await db.rpc("notetaker_finish", { p_secret: cfg.secret, p_session: row.session_id, p_minutes: 0, p_ok: false });
        return Response.json({ error: botError(sent.status) }, { status: 502 });
      }
      return Response.json({ sessionId: row.session_id, minutesLeft: row.minutes_left, ...(cleanBotReply("send", sent.json) as object) });
    }

    // everything else acts on ONE of this user's own open sessions
    const sessionId = typeof b.sessionId === "string" ? b.sessionId : "";
    const { data: session } = await db
      .from("notetaker_sessions")
      .select("id, platform, native_meeting_id, status, created_at")
      .eq("id", sessionId)
      .maybeSingle();

    if (action === "status") {
      const { data: open } = await db.from("notetaker_sessions").select("id, native_meeting_id").eq("status", "sent");
      const r = await vexa(cfg, "GET", "/bots/status");
      const running = (cleanBotReply("status", r.json) as { running: { native_meeting_id?: string }[] }).running;
      const mine = new Set((open ?? []).map((s) => s.native_meeting_id));
      // only this user's meetings are reported back, never anyone else's
      return Response.json({ running: running.filter((x) => x.native_meeting_id && mine.has(x.native_meeting_id)) });
    }
    if (!session) return Response.json({ error: "Unknown meeting." }, { status: 404 });
    const path = `${session.platform}/${encodeURIComponent(session.native_meeting_id)}`;

    if (action === "stop") {
      const r = await vexa(cfg, "DELETE", `/bots/${path}`);
      return Response.json({ ok: r.ok });
    }
    if (action === "transcript") {
      const r = await vexa(cfg, "GET", `/transcripts/${path}`);
      const segments = r.ok ? (cleanBotReply("transcript", r.json) as { segments: Segment[] }).segments : [];
      if (session.status === "sent") {
        const fallback = Math.ceil((Date.now() - Date.parse(session.created_at)) / 60_000);
        const minutes = segments.length ? minutesFromSegments(segments) : Math.min(fallback, 5); // lobby only: charge at most 5
        await db.rpc("notetaker_finish", { p_secret: cfg.secret, p_session: session.id, p_minutes: minutes, p_ok: segments.length > 0 });
      }
      return Response.json({ segments });
    }
    return Response.json({ error: "Unknown action." }, { status: 400 });
  } catch {
    return Response.json({ error: "Could not reach the ActionBrain Notetaker server." }, { status: 502 });
  }
}
