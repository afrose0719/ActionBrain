"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Bot, Square } from "lucide-react";
import { authFetch } from "@/lib/api";
import { getDesktopBridge } from "@/lib/desktop-bridge";
import { LANGUAGES } from "@/lib/whisper/protocol";
import {
  BOT_NAME,
  botError,
  botRequest,
  cleanBotReply,
  HOSTED_VEXA,
  loadNotetakerPrefs,
  loadSentBots,
  meetingsToJoin,
  parseMeetingLink,
  safeBaseUrl,
  saveNotetakerPrefs,
  saveSentBots,
  speakersOf,
  transcriptText,
  type CalendarLike,
  type MeetingRef,
  type NotetakerPrefs,
  type Platform,
  type Segment,
  type SentBot,
} from "@/lib/notetaker";

export type BotNotes = { title: string; attendees: string | null; transcript: string; startedAt: Date };

type Usage = { configured: boolean; used?: number; allowed?: number; free?: number; extra?: number; resetsOn?: string };
type Relay = { ok: boolean; status: number; body: unknown; message?: string } | { error: string };

/** "ActionBrain Notetaker": a bot that joins Meet, Teams and Zoom like Fireflies, using the customer's own Vexa account. */
export function NotetakerPanel({ onNotes }: { onNotes: (notes: BotNotes) => Promise<void> }) {
  const [prefs, setPrefs] = useState<NotetakerPrefs>(loadNotetakerPrefs);
  const [sent, setSent] = useState<SentBot[]>(loadSentBots);
  const [state, setState] = useState<Record<string, string>>({});
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const eventsAt = useRef(0);
  const events = useRef<CalendarLike[]>([]);
  const collecting = useRef(new Set<string>());
  const notesRef = useRef(onNotes); // the latest handler, without restarting the timers on every render
  useEffect(() => {
    notesRef.current = onNotes;
  });

  // ActionBrain's own notetaker, if the owner has set up the bot server; otherwise the customer's own Vexa account.
  const [usage, setUsage] = useState<Usage | null>(null);
  useEffect(() => {
    let off = false;
    authFetch("/api/notetaker/hosted", { method: "POST", body: JSON.stringify({ action: "usage" }) })
      .then((r) => r.json())
      .then((u: Usage) => !off && setUsage(u))
      .catch(() => {});
    return () => {
      off = true;
    };
  }, [sent.length]);
  const hosted = prefs.mode === "hosted" && Boolean(usage?.configured);
  const ownReady = Boolean(prefs.key.trim() && safeBaseUrl(prefs.baseUrl));
  const ready = hosted || (prefs.mode === "own" && ownReady);
  const keyOf = (b: { platform: string; nativeId: string }) => `${b.platform}/${b.nativeId}`;

  const update = (next: NotetakerPrefs) => {
    setPrefs(next);
    saveNotetakerPrefs(next);
  };
  const remember = useCallback((next: SentBot[]) => {
    setSent(next);
    saveSentBots(next);
  }, []);

  // Inside the Windows helper: straight to the bot service, so transcripts never pass through ActionBrain's server.
  // In a browser: through ActionBrain's relay (the bot service does not accept calls from browsers).
  const relay = useCallback(
    async (payload: Record<string, unknown>): Promise<Relay> => {
      if (hosted) {
        const res = await authFetch("/api/notetaker/hosted", { method: "POST", body: JSON.stringify(payload) });
        const body = await res.json().catch(() => ({}));
        if (body.error === "NO_MINUTES") return { error: "NO_MINUTES" };
        if (!res.ok) return { error: typeof body.error === "string" ? body.error : "ActionBrain Notetaker had a problem." };
        return { ok: true, status: res.status, body };
      }
      const full = { baseUrl: prefs.baseUrl, key: prefs.key, ...payload };
      const direct = getDesktopBridge()?.vexa;
      if (direct) {
        const r = await direct(full).catch(() => ({ error: "The helper could not reach the bot service." }));
        if ("error" in r) return r;
        return { ...r, body: r.ok ? cleanBotReply(String(payload.action), r.body) : null, message: r.ok ? undefined : botError(r.status) };
      }
      const res = await authFetch("/api/notetaker", { method: "POST", body: JSON.stringify(full) });
      return res.json().catch(() => ({ error: "The bot service answered with something unreadable." }));
    },
    [hosted, prefs.baseUrl, prefs.key]
  );

  const send = useCallback(
    async (ref: MeetingRef, title: string, eventId?: string) => {
      const r = await relay({ action: "send", title, bot: botRequest(ref, { botName: hosted ? BOT_NAME : prefs.botName, language: prefs.language }) });
      if ("error" in r && r.error === "NO_MINUTES") {
        throw new Error(
          `You have used this month's ${usage?.allowed ?? 300} notetaker minutes. They refill on ${usage?.resetsOn ?? "the 1st of next month"}. Buying extra minutes is coming soon.`
        );
      }
      if ("error" in r) throw new Error(r.error);
      if (!r.ok) throw new Error(r.message ?? `The bot service refused (${r.status}).`);
      const body = (r.body ?? {}) as { platform?: unknown; native_meeting_id?: unknown; sessionId?: unknown; minutesLeft?: unknown };
      const bot: SentBot = {
        platform: (typeof body.platform === "string" ? body.platform : ref.platform) as Platform,
        nativeId: typeof body.native_meeting_id === "string" ? body.native_meeting_id : ref.nativeId,
        meetingUrl: ref.meetingUrl,
        title,
        sentAt: Date.now(),
        eventId,
        sessionId: typeof body.sessionId === "string" ? body.sessionId : undefined,
        minutesLeft: typeof body.minutesLeft === "number" ? body.minutesLeft : undefined,
      };
      remember([...loadSentBots().filter((b) => keyOf(b) !== keyOf(bot)), bot]);
    },
    [hosted, usage, prefs.botName, prefs.language, relay, remember]
  );

  async function sendNow() {
    setError("");
    const ref = parseMeetingLink(link);
    if (!ref) return setError("Paste a Google Meet, Microsoft Teams or Zoom meeting link.");
    setBusy(true);
    try {
      await send(ref, `${ref.platform === "google_meet" ? "Google Meet" : ref.platform === "teams" ? "Teams" : "Zoom"} meeting`);
      setLink("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send the notetaker.");
    }
    setBusy(false);
  }

  async function stop(b: SentBot) {
    await relay({ action: "stop", platform: b.platform, nativeId: b.nativeId, sessionId: b.sessionId });
    setState((s) => ({ ...s, [keyOf(b)]: "Leaving the meeting; notes follow shortly" }));
  }

  // Every 45 s: which bots are still in their meeting; when one has left, collect its transcript and save it as a meeting.
  useEffect(() => {
    if (!ready || sent.length === 0) return;
    let stopped = false;
    const tick = async () => {
      const status = await relay({ action: "status" });
      if (stopped || "error" in status || !status.ok) return;
      const running = JSON.stringify(status.body ?? "");
      for (const b of loadSentBots()) {
        const k = keyOf(b);
        if (running.includes(`"${b.nativeId}"`)) {
          setState((s) => ({ ...s, [k]: "In the meeting, taking notes" }));
          // ActionBrain's own notetaker: leave when this month's free minutes run out
          if (b.minutesLeft !== undefined && (Date.now() - b.sentAt) / 60_000 >= b.minutesLeft) {
            await relay({ action: "stop", platform: b.platform, nativeId: b.nativeId, sessionId: b.sessionId });
            setState((s) => ({ ...s, [k]: "This month's free minutes ran out: leaving; notes follow" }));
          }
          continue;
        }
        if (Date.now() - b.sentAt < 90_000 || collecting.current.has(k)) continue; // just sent: may still be joining
        collecting.current.add(k);
        setState((s) => ({ ...s, [k]: "Collecting the notes..." }));
        const t = await relay({ action: "transcript", platform: b.platform, nativeId: b.nativeId, sessionId: b.sessionId });
        const segments = !("error" in t) && t.ok ? (((t.body as { segments?: Segment[] })?.segments ?? []) as Segment[]) : [];
        const text = transcriptText(segments);
        if (text) {
          await notesRef.current({ title: `${b.title} (notetaker)`, attendees: speakersOf(segments).join(", ") || null, transcript: text, startedAt: new Date(b.sentAt) });
          setState((s) => ({ ...s, [k]: "Notes saved" }));
        } else {
          setState((s) => ({ ...s, [k]: "No speech was captured (not admitted from the lobby, or nobody spoke)" }));
        }
        remember(loadSentBots().filter((x) => keyOf(x) !== k));
        collecting.current.delete(k);
      }
    };
    tick();
    const id = setInterval(tick, 45_000);
    return () => {
      stopped = true;
      clearInterval(id);
    };
  }, [ready, sent.length, relay, remember]);

  // Auto-join: every minute, send the bot to calendar meetings that are starting (calendar re-read every 5 minutes).
  useEffect(() => {
    if (!ready || !prefs.autoJoin) return;
    const tick = async () => {
      if (Date.now() - eventsAt.current > 5 * 60_000) {
        const res = await authFetch("/api/google/events");
        const body = await res.json().catch(() => ({}));
        if (!res.ok) return setError(body.code === "NOT_CONNECTED" ? "Auto-join needs Google Calendar: connect it in Settings." : body.error ?? "");
        events.current = body.events ?? [];
        eventsAt.current = Date.now();
      }
      const already = new Set(loadSentBots().map((b) => b.eventId).filter((x): x is string => Boolean(x)));
      for (const ev of meetingsToJoin(events.current, Date.now(), already)) {
        try {
          await send(ev.ref, ev.title, ev.id);
        } catch (e) {
          setError(`Could not send the notetaker to "${ev.title}": ${e instanceof Error ? e.message : "error"}`);
        }
      }
    };
    tick();
    const id = setInterval(tick, 60_000);
    return () => clearInterval(id);
  }, [ready, prefs.autoJoin, send]);

  return (
    <section className="card card-body mb-6 grid gap-3" aria-label="Meeting notetaker">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2">
          <Bot size={18} className="text-brand-600" /> Meeting notetaker
        </h2>
        <button type="button" className="btn-ghost btn-sm" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? "Hide settings" : ready ? "Settings" : "Set up"}
        </button>
      </div>
      <p className="text-ink-muted">
        Sends <strong>{hosted ? BOT_NAME : prefs.botName}</strong> into Google Meet, Teams or Zoom as a visible participant, like Fireflies.
        When it leaves, the transcript with each speaker&apos;s name becomes notes and tasks here. Tell everyone at the start that a
        notetaker is in the call.
      </p>

      {usage?.configured && prefs.mode === "hosted" && typeof usage.used === "number" && typeof usage.allowed === "number" && (
        <div className="grid gap-1.5" aria-label="Notetaker minutes this month">
          <div className="flex flex-wrap justify-between gap-2 text-xs">
            <span>
              <strong>{Math.max(0, usage.allowed - usage.used)} minutes left</strong> this month ({usage.used} of {usage.allowed} used)
            </span>
            <span className="text-ink-muted">{usage.free} free minutes every month. Refills on {usage.resetsOn}.</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-canvas" aria-hidden="true">
            <div
              className={`h-full rounded-full ${usage.used >= usage.allowed ? "bg-danger-600" : "bg-brand-600"}`}
              style={{ width: `${Math.min(100, (usage.used / Math.max(1, usage.allowed)) * 100)}%` }}
            />
          </div>
          {usage.used >= usage.allowed && (
            <p className="text-xs text-ink-muted">
              This month&apos;s free minutes are used up. Buying extra minutes is coming soon; meanwhile the Windows helper and phone notes
              stay free and unlimited.
            </p>
          )}
        </div>
      )}

      {open && (
        <fieldset className="grid gap-2 sm:grid-cols-2">
          <legend className="label">Which notetaker?</legend>
          {(
            [
              ["hosted", "ActionBrain Notetaker", usage?.configured ? "Nothing to set up. Free minutes every month." : "Not available yet: being set up."],
              ["own", "My own Vexa account", "Your own bot account (Vexa hosted or your own server). No monthly limit from ActionBrain."],
            ] as const
          ).map(([value, title, note]) => (
            <label
              key={value}
              className={`press flex cursor-pointer items-start gap-2 rounded-md border px-3 py-2 ${prefs.mode === value ? "border-brand-600 bg-brand-50" : "border-line"}`}
            >
              <input
                type="radio"
                name="nt-mode"
                aria-label={title}
                className="mt-1 accent-brand-600"
                checked={prefs.mode === value}
                onChange={() => update({ ...prefs, mode: value })}
              />
              {title}: <span className="text-xs text-ink-muted">{note}</span>
            </label>
          ))}
        </fieldset>
      )}

      {open && prefs.mode === "own" && (
        <div className="animate-rise grid gap-3 rounded-md border border-line p-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="nt-base">
                Bot service
              </label>
              <input id="nt-base" className="input" value={prefs.baseUrl} onChange={(e) => update({ ...prefs, baseUrl: e.target.value })} />
              <p className="mt-1 text-xs text-ink-muted">
                {HOSTED_VEXA} (Vexa hosted, about $0.30 per meeting-hour on your own account), or your own Vexa server (https).
              </p>
            </div>
            <div>
              <label className="label" htmlFor="nt-key">
                Your Vexa key
              </label>
              <input
                id="nt-key"
                className="input"
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={prefs.key}
                placeholder="vxa_... from vexa.ai/account"
                onChange={(e) => update({ ...prefs, key: e.target.value.trim() })}
              />
              <p className="mt-1 text-xs text-ink-muted">Kept in this browser only, never in ActionBrain&apos;s database.</p>
              <label className="mt-1 flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-brand-600"
                  checked={Boolean(prefs.remember)}
                  onChange={(e) => update({ ...prefs, remember: e.target.checked })}
                />
                Remember on this device (needed for auto-join)
              </label>
            </div>
            <div>
              <label className="label" htmlFor="nt-name">
                Bot name
              </label>
              <input id="nt-name" className="input" value={prefs.botName} maxLength={60} onChange={(e) => update({ ...prefs, botName: e.target.value })} />
            </div>
            <div>
              <label className="label" htmlFor="nt-lang">
                Language
              </label>
              <select id="nt-lang" className="input" value={prefs.language ?? ""} onChange={(e) => update({ ...prefs, language: e.target.value || null })}>
                {LANGUAGES.map((l) => (
                  <option key={l.label} value={l.value ?? ""}>
                    {l.value ? l.label : "Detect for each speaker turn (best for mixed meetings)"}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand-600" checked={prefs.autoJoin} onChange={(e) => update({ ...prefs, autoJoin: e.target.checked })} />
            <span>
              Join my calendar meetings automatically
              <span className="block text-xs text-ink-muted">
                Needs Google Calendar connected in Settings, and ActionBrain open in a tab or the Windows Call Notes helper running.
              </span>
            </span>
          </label>
        </div>
      )}

      {ready && (
        <div className="flex flex-wrap gap-2">
          <label className="sr-only" htmlFor="nt-link">
            Meeting link
          </label>
          <input
            id="nt-link"
            className="input min-w-0 flex-1"
            placeholder="Paste a Meet, Teams or Zoom link to send the notetaker now"
            value={link}
            onChange={(e) => setLink(e.target.value)}
          />
          <button className="btn-primary" onClick={sendNow} disabled={busy || !link.trim()}>
            <Bot size={16} />
            {busy ? "Sending..." : "Send notetaker"}
          </button>
        </div>
      )}

      {sent.length > 0 && (
        <ul className="grid gap-2">
          {sent.map((b) => (
            <li key={keyOf(b)} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line px-3 py-2">
              <span className="min-w-0">
                <span className="block truncate font-medium">{b.title}</span>
                <span className="text-xs text-ink-muted">{state[keyOf(b)] ?? "Joining (the host may need to admit it from the lobby)"}</span>
              </span>
              <button className="btn-ghost btn-sm" onClick={() => stop(b)}>
                <Square size={12} /> Stop
              </button>
            </li>
          ))}
        </ul>
      )}

      {error && (
        <p role="alert" className="alert-error">
          {error}
        </p>
      )}
    </section>
  );
}
