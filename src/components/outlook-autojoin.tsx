"use client";

import { useEffect, useState } from "react";
import { CalendarClock, Link2, ShieldCheck, Trash2 } from "lucide-react";
import { authFetch } from "@/lib/api";

type Recent = { title: string; starts_at: string; outcome: string; meeting_id: string | null };
type Status = {
  configured: boolean;
  connected: boolean;
  account: string | null;
  mode: "off" | "all" | "mine";
  checkedAt: string | null;
  lastError: string | null;
  recent: Recent[];
};

const OUTCOME: Record<string, string> = {
  sent: "Notetaker is in the meeting",
  saved: "Notes saved in Meetings",
  nothing_heard: "Joined, but heard no speech",
  no_minutes: "Skipped: this month's minutes are used up",
  failed: "Could not join",
};

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Settings panel (Milestone 39): the notetaker joins the Teams, Meet and Zoom meetings in your Outlook calendar by itself. */
export function OutlookAutojoin() {
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function load() {
    const res = await authFetch("/api/notetaker/autojoin");
    if (res.ok) setStatus(await res.json());
  }
  useEffect(() => {
    (async () => {
      const res = await authFetch("/api/notetaker/autojoin");
      if (res.ok) setStatus(await res.json());
    })();
  }, []);

  async function connect() {
    setBusy(true);
    setError("");
    const state = crypto.randomUUID();
    sessionStorage.setItem("ms_state", state);
    sessionStorage.setItem("ms_purpose", "autojoin");
    const res = await authFetch(`/api/notetaker/autojoin?state=${state}`);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setBusy(false);
      return setError(body.error ?? "Could not start the connection.");
    }
    window.location.href = body.url;
  }

  async function setMode(mode: Status["mode"]) {
    setBusy(true);
    setError("");
    const res = await authFetch("/api/notetaker/autojoin", { method: "PATCH", body: JSON.stringify({ mode, timeZone: zone() }) });
    setBusy(false);
    if (!res.ok) return setError("Could not save.");
    setStatus((s) => (s ? { ...s, mode } : s));
  }

  async function disconnect() {
    if (!confirm("Stop auto-join and forget the Outlook sign-in? Notes already saved stay in Meetings. You can also remove ActionBrain at myaccount.microsoft.com.")) return;
    setBusy(true);
    const res = await authFetch("/api/notetaker/autojoin", { method: "DELETE" });
    setBusy(false);
    if (!res.ok) return setError("Could not disconnect.");
    await load();
  }

  return (
    <section className="card mb-6">
      <div className="flex items-center gap-2 border-b border-line px-5 py-4">
        <CalendarClock size={16} className="text-brand-600" />
        <h2>Notetaker: join my Outlook meetings automatically</h2>
      </div>
      <div className="card-body grid gap-4">
        <p className="text-ink-muted">
          Connect your <strong>work or school</strong> Outlook calendar and ActionBrain Notetaker joins your Teams, Google Meet and Zoom meetings when they start,
          even when ActionBrain is closed. When the meeting ends, the notes (who said what, with times) appear in <strong>Meetings</strong>.
          It uses your monthly notetaker minutes, like a bot you send yourself.
        </p>

        {error && <p role="alert" className="alert-error">{error}</p>}

        {!status ? (
          <p className="text-ink-muted">Loading...</p>
        ) : !status.configured ? (
          <p className="rounded-md border border-line bg-canvas px-4 py-3 text-ink-muted">Not available on this server yet.</p>
        ) : status.connected ? (
          <div className="grid gap-3 rounded-md border border-line bg-canvas px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <ShieldCheck size={16} className="text-success-600" />
                <span>
                  Connected{status.account ? <> as <strong>{status.account}</strong></> : null}
                  {status.checkedAt && <span className="text-ink-muted"> · calendar checked {new Date(status.checkedAt).toLocaleTimeString()}</span>}
                </span>
              </div>
              <button type="button" className="btn-danger btn-sm" onClick={disconnect} disabled={busy}>
                <Trash2 size={14} />
                Disconnect
              </button>
            </div>
            <label className="grid gap-1 text-sm">
              <span className="font-medium">Which meetings</span>
              <select aria-label="Which meetings to join" className="input" value={status.mode} disabled={busy} onChange={(e) => setMode(e.target.value as Status["mode"])}>
                <option value="all">Every meeting with a Teams, Meet or Zoom link (not ones I declined)</option>
                <option value="mine">Only meetings I organise</option>
                <option value="off">Off (keep the connection)</option>
              </select>
            </label>
            {status.lastError && <p role="alert" className="alert-error text-sm">Last check failed: {status.lastError}</p>}
            {status.recent.length > 0 && (
              <ul className="grid gap-1 text-sm">
                {status.recent.map((r, i) => (
                  <li key={i} className="flex flex-wrap justify-between gap-2">
                    <span>
                      {new Date(r.starts_at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })} · {r.title}
                    </span>
                    <span className="text-ink-muted">{OUTCOME[r.outcome] ?? r.outcome}</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-xs text-ink-muted">
              The notetaker joins within a minute of the start time and shows as &ldquo;ActionBrain Notetaker&rdquo;; the organiser may have to let it in from the lobby.
              Tell the people in the meeting that notes are being taken.
            </p>
          </div>
        ) : (
          <div>
            <button type="button" className="btn-primary" onClick={connect} disabled={busy}>
              <Link2 size={16} />
              {busy ? "Redirecting..." : "Connect Outlook calendar"}
            </button>
            <p className="mt-2 text-xs text-ink-muted">
              ActionBrain asks Microsoft for one permission: <strong>Calendars.Read</strong> (read your calendar). It only looks at meetings starting in the next
              couple of minutes, and keeps their title, time, attendee names and link. It never changes your calendar or reads your email.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
