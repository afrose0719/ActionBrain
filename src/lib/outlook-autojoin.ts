// Outlook calendar auto-join (Milestone 39): which meetings in someone's Outlook calendar the notetaker joins by itself.
// Pure functions (no network), so they are easy to test. The scheduler is src/app/api/notetaker/autojoin/tick/route.ts.

import type { GraphEvent } from "./microsoft.ts";
import { meetingsToJoin, parseMeetingLink, type MeetingRef } from "./notetaker.ts";

export type AutojoinMode = "all" | "mine";
export const AUTOJOIN_MODES: AutojoinMode[] = ["all", "mine"];

const LINK = /https:\/\/[^\s<>"')\]]+/g;

/**
 * The meeting a calendar event points to, or null.
 * Order: the Teams join link Outlook stores for the event; a Teams "Meeting ID … Passcode …" in the invitation (Outlook often stores the
 * classic /l/meetup-join/ link, which ActionBrain's bot server cannot take, while the text below it has the short ID and passcode);
 * then any Teams, Meet or Zoom link in the invitation or the location.
 */
export function meetingRefFromEvent(e: Pick<GraphEvent, "onlineMeeting" | "body" | "location">): MeetingRef | null {
  const text = `${e.body?.content ?? ""}\n${e.location?.displayName ?? ""}`;
  const joinUrl = e.onlineMeeting?.joinUrl ? parseMeetingLink(e.onlineMeeting.joinUrl) : null;
  if (joinUrl?.nativeId) return joinUrl;

  const id = /Meeting ID:\s*((?:\d[\s\u00a0]?){9,17})/i.exec(text)?.[1]?.replace(/\D/g, "");
  const pass = /Passcode:\s*([A-Za-z0-9]{1,40})/i.exec(text)?.[1];
  if (id && id.length >= 9 && id.length <= 17 && (joinUrl?.platform === "teams" || /teams/i.test(text))) {
    return parseMeetingLink(`https://teams.microsoft.com/meet/${id}${pass ? `?p=${encodeURIComponent(pass)}` : ""}`);
  }

  for (const raw of text.match(LINK) ?? []) {
    const ref = parseMeetingLink(raw.replace(/[.,;:]+$/, ""));
    if (ref?.nativeId) return ref;
  }
  return null;
}

/** Graph gives UTC times without a zone ("2026-12-03T04:30:00.0000000") when asked for UTC: make them unambiguous. */
const utc = (dt?: string) => (!dt ? "" : /[zZ]|[+-]\d\d:\d\d$/.test(dt) ? dt : `${dt}Z`);

export type PickedEvent = { id: string; title: string; start: string; ref: MeetingRef; attendees: string[] };

/**
 * The events to send a bot to right now: starting between 2 minutes ago and 1 minute from now, online, not all-day, not cancelled,
 * not declined, not already sent (by event id), and with mode "mine" only the ones the user organises.
 */
export function eventsToJoin(events: GraphEvent[], now: number, alreadySent: Set<string>, mode: AutojoinMode): PickedEvent[] {
  const byId = new Map<string, { ev: GraphEvent; ref: MeetingRef }>();
  const candidates = [];
  for (const ev of events) {
    if (!ev?.id || ev.isCancelled || ev.responseStatus?.response === "declined") continue;
    if (mode === "mine" && !ev.isOrganizer) continue;
    const ref = meetingRefFromEvent(ev);
    if (!ref) continue;
    byId.set(ev.id, { ev, ref });
    candidates.push({ id: ev.id, title: ev.subject?.trim() || "Meeting", start: utc(ev.start?.dateTime), allDay: !!ev.isAllDay, link: ref.meetingUrl });
  }
  const seen = new Set<string>(); // one bot per meeting even if two calendar entries point to it
  const out: PickedEvent[] = [];
  for (const c of meetingsToJoin(candidates, now, alreadySent)) {
    const { ev, ref } = byId.get(c.id)!;
    const key = `${ref.platform}/${ref.nativeId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const attendees = (ev.attendees ?? []).map((a) => a.emailAddress?.name?.trim() ?? "").filter(Boolean).slice(0, 30);
    out.push({ id: c.id, title: c.title.slice(0, 200), start: c.start, ref, attendees });
  }
  return out;
}

export function isTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
