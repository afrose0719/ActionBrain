# Submitting the extension (free stores first)

Build both packages: `node scripts/build-extension.mjs` → `dist/extension-store/`
- `ActionBrain-extension-<version>.zip`: Microsoft Edge Add-ons (and the Chrome Web Store later; same file)
- `ActionBrain-extension-<version>-firefox.zip`: Firefox Add-ons
- Screenshot: `dist/extension-store/screenshot-1280x800.png`

## Text used in every store
**Name:** ActionBrain
**Short description:** Send selected text to your ActionBrain Inbox and get reminders for your tasks and commitments. Free to use.
**Description:**

ActionBrain turns what you read into tasks you approve.

• Select text on any page, right-click, and choose "Send to ActionBrain". It lands in your ActionBrain Inbox, where AI suggests tasks and commitments. Nothing is created until you confirm.
• Get desktop reminders for your tasks and commitments that are due or overdue, and a nudge when someone owes you something.

The extension never reads pages by itself, has no ads, and sells no data. You need a free ActionBrain account at https://action-brain-sigma.vercel.app

**Category:** Productivity · **Homepage / support:** https://action-brain-sigma.vercel.app · **Privacy policy:** https://action-brain-sigma.vercel.app/privacy

**Notes for the reviewer (both stores):** create a test account yourself at https://action-brain-sigma.vercel.app/login, paste its email and password, then:
1. Click the ActionBrain icon and sign in with the test account.
2. Select any text on a page → right-click → "Send to ActionBrain" → it appears in the web app's Inbox.
3. In the web app create a task due in 30 minutes; within 15 minutes a desktop reminder appears; clicking it opens the task.
4. Turn reminders off in the popup → no more notifications. Log out → the session is removed.
The extension talks only to ActionBrain's own server (Supabase, host permission listed). No remote code; all JavaScript is in the package, unminified.

## 1. Microsoft Edge Add-ons (free)
1. Register (free) at https://partner.microsoft.com/dashboard/microsoftedge/overview with your Microsoft account; choose **Individual**.
2. **Create new extension** → upload `ActionBrain-extension-<version>.zip`.
3. **Availability:** Public, all markets.
4. **Properties:** Category Productivity; Privacy policy URL (above); Website URL (above); Support contact: the homepage URL.
   "Does your extension access, collect or transmit personal information?" → **Yes** (sign-in, and the text the user chooses to send).
5. **Store listing (English):** description and short description (above); Store logo 300×300: upload `extension/icons/icon128.png` if it accepts it, otherwise ask Claude for a 300×300 version; screenshot (above).
6. **Submit** with the reviewer notes (above). Review usually takes up to 7 business days.

## 2. Firefox Add-ons (free)
1. Sign in (free Firefox account) at https://addons.mozilla.org/developers/ → **Submit a New Add-on** → **On this site**.
2. Upload `ActionBrain-extension-<version>-firefox.zip`. Mozilla's checker runs automatically; tell Claude any warning it shows.
3. "Do you need to submit source code?" → **No** (plain, unminified JavaScript).
4. Name, summary (short description), description, categories **Productivity / Other**, support website, privacy policy (above).
5. Data collection is already declared in the package (website content, authentication information).
6. Reviewer notes (above) → **Submit Version**.

## 3. Chrome Web Store (later; $5 once)
Same ZIP as Edge. Fields: `dist/extension-store/FILL-IN-SHEET.md` (or the sections above, plus the permission reasons in `PERMISSIONS.md`).
