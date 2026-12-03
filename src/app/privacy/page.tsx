import type { Metadata } from "next";
import Link from "next/link";
import { ContactLine, LegalPage } from "@/components/legal-page";

export const metadata: Metadata = { title: "Privacy policy" };

// Public, no login (Google Play, Chrome Web Store, Edge Add-ons and Firefox require a reachable privacy policy).
// Keep this page in step with SECURITY.md, docs/store-release.md (Data safety draft) and extension/PRIVACY_DATA_MAP.md.
export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy policy">
      <section>
        <p>
          ActionBrain is an app that turns what you say, receive and promise into tasks and commitments you approve.
          It has no ads, sells no data, and has no paid tier. This policy covers the web app, the ActionBrain Android app and the
          ActionBrain browser extension.
        </p>
      </section>

      <section>
        <h2>What we collect, and why</h2>
        <ul>
          <li><b>Account:</b> your email address and a password hash (Supabase Auth), to sign you in.</li>
          <li><b>Content you choose to capture:</b> text you paste, chat exports and emails you import, text you send from the browser extension, meeting transcripts, and your tasks, commitments and notes. Used only to show you your Inbox, tasks and reminders.</li>
          <li><b>Phone notifications (Android app, only if you turn it on):</b> the sender name and message text of notifications from the chat apps you switch on (for example WhatsApp or Microsoft Teams). They are sent to your own Inbox.</li>
          <li><b>Live chat reading (only in the separately installed &quot;full&quot; Android build, not the Google Play build):</b> the chat name and message text while a chat you switched on is open on screen.</li>
          <li><b>Tap to capture (Android, only if you make ActionBrain your assistant):</b> when you long-press the power or home button in a WhatsApp or Teams chat, Android gives ActionBrain that one screen. It reads the chat name and the visible messages, shows how many it found, and sends them only when you tap Send. Nothing is read in the background.</li>
          <li><b>After-call recap (Android, only if you switch it on):</b> ActionBrain notices from the call notification that a WhatsApp or Teams call you answered has ended, and the name shown in it. It then offers to record a short recap in your own voice. Nothing of the call itself is recorded.</li>
          <li><b>Windows Call Notes helper (only if you install it and agree):</b> it reads Windows&apos; own list of which app is using the microphone (not the audio) to notice a possible call in WhatsApp, Teams, Zoom, Slack or, if you tick it, a browser. During the call it records this computer&apos;s sound and your microphone and turns them into text <b>on your computer</b> (or with the cloud speech engine you chose), then saves only the text to your account. The audio is not uploaded to ActionBrain or saved. While it records, a &ldquo;Taking notes&rdquo; bar with Stop and Skip stays on screen and the tray icon turns red. A list of recent calls (app, time, length, outcome; never content) is kept on your computer. Some meeting apps, such as Teams, may tell participants that a recorder is running.</li>
          <li><b>Meeting notetaker bot (only if you set it up with your own Vexa account):</b> the bot joins as a visible participant; your bot service (Vexa, a separate company or your own server, with its own privacy terms) hears the meeting and makes the transcript. ActionBrain asks it not to keep the audio. In the Windows helper, ActionBrain talks to your bot service directly from your computer. In a browser, your requests and the transcript <b>pass through ActionBrain&apos;s server on the way</b> (your bot service does not accept browser requests); nothing is stored or logged there, but the server does handle the text while passing it on. The transcript is then saved as a meeting in your account.</li>
          <li><b>Cloud speech engine (only if you choose one):</b> your audio goes straight from your device to the provider you chose (Sarvam or OpenAI) with your own key, and that provider processes it under its own terms. It does not pass through ActionBrain.</li>
          <li><b>Your own keys (Sarvam, OpenAI, Vexa):</b> kept only in your browser, never in ActionBrain&apos;s database; by default only until the browser closes, or on this device if you tick &ldquo;Remember&rdquo;.</li>
          <li><b>Microphone, recordings:</b> only when you press Record. Speech is transcribed <b>on your device</b>; the audio is not uploaded. Only the resulting text is saved.</li>
          <li><b>Microphone, voice commands:</b> the mic button in the command box uses your browser&apos;s built-in speech recognition. Some browsers (for example Google Chrome) send that audio to their own speech service to turn it into text. ActionBrain itself receives only the text.</li>
          <li><b>Connected accounts (optional):</b> Google Calendar (read-only, to list your meetings) and Microsoft Teams chats (when you connect them). We store only an encrypted refresh token, not your calendar.</li>
          <li><b>Outlook auto-join (only if you connect it):</b> with the read-only permission Calendars.Read, ActionBrain&apos;s server checks your Outlook calendar every minute for meetings starting in the next couple of minutes, and sends ActionBrain Notetaker (a visible participant, on ActionBrain&apos;s own bot server) to the ones with a Teams, Meet or Zoom link. For each meeting it joins it keeps the title, start time, attendee names and the resulting transcript (saved in your Meetings). It does not read your email or other calendar entries&apos; contents beyond finding the meeting link, and never changes your calendar. Turn it off or disconnect in Settings at any time.</li>
          <li><b>Your AI key (optional):</b> the Anthropic, OpenAI or Gemini key you add, stored encrypted.</li>
        </ul>
        <p className="mt-2">We do not collect location, contacts, call logs, advertising IDs or analytics trackers.</p>
      </section>

      <section>
        <h2>Who it is shared with</h2>
        <ul>
          <li><b>Your AI provider, only when you ask:</b> when you press Analyze (or use the command box or search), the relevant text is sent to the AI provider you chose, using your own key. Their privacy terms apply to that request.</li>
          <li><b>Your AI provider, automatically, only if you switch it on:</b> with Settings → Automatic → &quot;Analyse automatically&quot; on, captured phone messages are sent to your AI provider in the background (at most 50 a day), without you pressing Analyze. It is off unless you turn it on, and turning it off stops it at once.</li>
          <li><b>Service providers that host the app:</b> Supabase (database and sign-in) and Vercel (web hosting).</li>
          <li><b>Nobody else.</b> We never sell your data, never use it for advertising, and never let people read it, except when you ask us for help, for security, or when the law requires it.</li>
        </ul>
      </section>

      <section>
        <h2>Google APIs (Limited Use)</h2>
        <p>
          ActionBrain requests one Google scope: read-only Google Calendar, only if you connect it. ActionBrain&apos;s use and transfer of
          information received from Google APIs adheres to the{" "}
          <a className="underline" href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>,
          including the Limited Use requirements. Calendar events are read only to let you pick a meeting in ActionBrain; they are not stored (except the title and time of a
          meeting you choose to save), sold, used for advertising, or used to train AI models.
        </p>
      </section>

      <section>
        <h2>Browser extension</h2>
        <p>
          The extension&apos;s single purpose is to send the text you select to your ActionBrain Inbox and to remind you of your own tasks.
          It reads no page by itself. The data it handles is used only for that purpose, never sold, never used for advertising or
          creditworthiness, and never transferred except to provide that purpose, as the Chrome Web Store User Data Policy requires.
        </p>
      </section>

      <section>
        <h2>Security</h2>
        <ul>
          <li>All traffic uses HTTPS (TLS). Data is encrypted at rest by the database host.</li>
          <li>AI keys and Google/Microsoft tokens are additionally encrypted with AES-256-GCM.</li>
          <li>Every database row is locked to its owner (Row Level Security).</li>
          <li><b>Not end-to-end encrypted:</b> the server can read your content, and text sent to your AI provider is readable by that provider.</li>
        </ul>
      </section>

      <section>
        <h2>How long we keep it, and your rights</h2>
        <ul>
          <li>We keep your data until you delete it or delete your account.</li>
          <li><b>Export:</b> Settings → Your data → Export (JSON, or tasks as CSV).</li>
          <li><b>Delete:</b> Settings → Delete my account removes your account and all your data immediately. See <Link className="underline" href="/delete-account">Delete your account</Link>.</li>
          <li><b>Stop capture:</b> switch sources off in Settings, pause from the Android Quick Settings tile, or revoke the Android permission at any time. Capture stops at once; messages already in your Inbox stay until you delete them.</li>
          <li><b>Disconnect a phone:</b> Settings → Phone messages (WhatsApp) → Turn off (or New token) stops the old phone token immediately. Messages the phone could not send yet (no network) wait on the phone, encrypted with a key that never leaves it, for at most 7 days (at most 500); disconnecting the phone or &quot;Clear waiting messages&quot; deletes them.</li>
          <li><b>Retry records:</b> to avoid saving a message twice, the server keeps the phone&apos;s message id (no message text) for 30 days.</li>
          <li>You can ask to access, correct or erase your data, and to withdraw consent, including under India&apos;s Digital Personal Data Protection Act, 2023.</li>
        </ul>
      </section>

      <section>
        <h2>Children</h2>
        <p>ActionBrain is not intended for children under 18.</p>
      </section>

      <section>
        <h2>Changes and contact</h2>
        <p>We update this page when the app changes and change the date above.</p>
        <ContactLine />
      </section>
    </LegalPage>
  );
}
