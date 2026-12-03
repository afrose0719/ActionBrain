# Outlook calendar auto-join (Milestone 39)

ActionBrain Notetaker joins the meetings in a user's Outlook calendar by itself, even when ActionBrain is closed, and saves the
notes (who said what, with times) into their **Meetings** when the bot leaves.

## How it works
1. **Settings → "Notetaker: join my Outlook meetings automatically" → Connect Outlook calendar.** A separate Microsoft sign-in that
   asks only for `Calendars.Read` (not the Teams chats). The refresh token is stored encrypted (`notetaker_autojoin`).
2. ActionBrain's bot server runs a tiny clock (`deploy/notetaker-server/tick.mjs`, container `actionbrain-tick`) that calls
   `POST /api/notetaker/autojoin/tick` every minute with `NOTETAKER_TICK_SECRET`. (Vercel's free plan only allows a daily cron.)
3. The tick reads each user's calendar for the next couple of minutes, picks meetings starting between 2 minutes ago and 1 minute
   ahead (not cancelled, not declined; with "Only meetings I organise", only theirs), and sends a bot. The month's notetaker
   minutes are checked in the database first. One calendar event never gets two bots.
   - Teams: Outlook often stores the classic `/l/meetup-join/` link, which the bot server cannot take; the tick then uses the
     **Meeting ID and Passcode** printed in the invitation.
4. When the bot is no longer running, the tick fetches the transcript (only what was said after the bot was sent; recurring
   meetings keep the same ID) and saves it as a meeting. Only time with speech counts toward minutes.

There is no signed-in user during the tick. The database steps go through secret-checked functions in
`supabase/milestone39-outlook-autojoin.sql` (the same `NOTETAKER_SECRET` as milestone 38). No service-role key.

## Setup (owner, once)
1. **Azure** (portal.azure.com → Microsoft Entra ID → App registrations → the ActionBrain app):
   API permissions → Add a permission → Microsoft Graph → **Delegated** → `Calendars.Read` → Add. (User consent is normally allowed
   for this one; organisations that block user consent need their admin to approve it, like `Chat.Read`.)
2. **Supabase:** run `supabase/milestone39-outlook-autojoin.sql` in the SQL Editor (after milestone 38).
3. **Vercel:** add `NOTETAKER_TICK_SECRET` = a new long random value (at least 32 characters), then redeploy.
4. **Bot server** (as `actionbrain`): put the same value in `~/actionbrain/tick-secret` (one line, mode 600), then
   `bash vexa-lite-podman.sh tick`. Logs: `podman logs actionbrain-tick` (quiet when nothing happens).
   Undo: `podman rm -f actionbrain-tick && rm ~/actionbrain/tick-secret`.

## Limits
- Work or school Microsoft accounts (the app registration's `MICROSOFT_TENANT`, default `organizations`).
- The bot joins within about a minute of the start time; if the organiser keeps the lobby on, someone must admit it.
- Two ActionBrain users invited to the same meeting: the first bot joins; the second is refused by the bot server and recorded as
  "Could not join" (no minutes used).
