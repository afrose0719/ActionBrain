import { timingSafeEqual, createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { decrypt, encrypt } from "@/lib/crypto";
import { accessTokenFrom, CALENDAR_SCOPES, fetchCalendarView, microsoftConfig } from "@/lib/microsoft";
import { hostedConfig, vexa } from "@/lib/notetaker-server";
import { runTick } from "@/lib/autojoin-tick";

// Outlook calendar auto-join scheduler (Milestone 39). ActionBrain's bot server calls this every minute (deploy/notetaker-server/tick.mjs)
// with NOTETAKER_TICK_SECRET. There is no signed-in user here: the database steps go through secret-checked functions
// (supabase/milestone39-outlook-autojoin.sql) as the public "anon" role. No service-role key.

export const maxDuration = 60;
export const dynamic = "force-dynamic";

const sameSecret = (a: string, b: string) => timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());

export async function POST(request: Request) {
  const tickSecret = process.env.NOTETAKER_TICK_SECRET;
  const given = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  if (!tickSecret || tickSecret.length < 32 || !sameSecret(given, tickSecret)) return Response.json({ error: "Not allowed." }, { status: 401 });

  const cfg = hostedConfig();
  if (!cfg || !microsoftConfig()) return Response.json({ error: "Not configured." }, { status: 503 });
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const rpc = async <T,>(fn: string, args: Record<string, unknown>): Promise<T> => {
    const { data, error } = await db.rpc(fn, { p_secret: cfg.secret, ...args });
    if (error) throw new Error(`${fn}: ${error.message}`);
    return data as T;
  };

  try {
    const result = await runTick({
      now: Date.now(),
      deadline: Date.now() + 45_000,
      users: () => rpc("notetaker_autojoin_users", {}),
      checked: (user, token, error) => rpc("notetaker_autojoin_checked", { p_user: user, p_token: token, p_error: error }),
      start: async (user, eventId, platform, nativeId, title, startsAt, attendees) => {
        const rows = await rpc<{ session_id: string | null; outcome: string }[]>("notetaker_autojoin_start", {
          p_user: user,
          p_event_id: eventId,
          p_platform: platform,
          p_native_id: nativeId,
          p_title: title,
          p_starts_at: startsAt,
          p_attendees: attendees,
        });
        return rows[0] ?? { session_id: null, outcome: "duplicate" };
      },
      open: () => rpc("notetaker_autojoin_open", {}),
      collect: async (session, minutes, ok, transcript) => {
        await rpc("notetaker_autojoin_collect", { p_session: session, p_minutes: minutes, p_ok: ok, p_transcript: transcript });
      },
      vexa: (method, path, body) => vexa(cfg, method, path, body),
      signIn: async (encrypted) => {
        const old = decrypt(encrypted);
        const { accessToken, refreshToken } = await accessTokenFrom(old, fetch, process.env, CALENDAR_SCOPES);
        return { accessToken, rotated: refreshToken !== old ? encrypt(refreshToken) : null };
      },
      calendar: (token, from, to) => fetchCalendarView(token, from, to),
    });
    return Response.json(result);
  } catch (e) {
    console.error("autojoin tick", e instanceof Error ? e.message : e);
    return Response.json({ error: "Tick failed." }, { status: 500 });
  }
}
