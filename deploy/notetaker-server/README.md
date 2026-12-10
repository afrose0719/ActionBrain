# ActionBrain Notetaker server

ActionBrain's own meeting bot ("ActionBrain Notetaker") runs on one always-on server using the open-source Vexa stack (Apache-2.0).
The website (Vercel) tells this server to send a bot into a Google Meet, Teams or Zoom meeting; the bot listens, the speech becomes
text, and the website turns it into notes. Every user gets **300 free minutes each month** (Milestone 38); extra minutes are paid.

## What the owner does (accounts and keys are yours)
1. **Server.**
   - *Free:* Oracle Cloud "Always Free" → Compute → Create instance → Image **Ubuntu 24.04**, Shape **VM.Standard.A1.Flex**
     (Ampere ARM) with **4 OCPU / 24 GB**. Add your SSH key. In the VCN → Security List, add ingress rules for TCP **80** and **443**.
     *Caveat:* Vexa publishes its bot image for x86 only, so on this ARM server the script builds it locally. That is
     **experimental** (Vexa: "treat ARM as experimental"); if it fails, use an x86 server instead.
   - *Paid, simplest:* any x86 Ubuntu 24.04 server with 4 vCPU / 8 GB (Hetzner, DigitalOcean).
2. **Transcription** (the free server has no GPU). Vexa needs an OpenAI-compatible speech endpoint and key, for example:
   - OpenAI (`https://api.openai.com/v1`, model gpt-transcribe; paid per minute), or
   - Groq (`https://api.groq.com/openai/v1`, Whisper large-v3, has a free tier with limits).
   This key is the owner's; customers do not need one. Check Vexa's Configuration docs for the exact variables in your version.
3. **Run the setup** on the server: `bash setup.sh` (copy this folder there). It prints `NOTETAKER_HOSTED_URL` and the API key.
4. **Database:** run `supabase/milestone38-notetaker-minutes.sql` in Supabase, then the one-time `insert into notetaker_private.config ...`
   at its bottom with a long random secret.
5. **Vercel:** set `NOTETAKER_HOSTED_URL`, `NOTETAKER_HOSTED_KEY`, `NOTETAKER_SECRET` (same secret as step 4), then redeploy.

## How the limit works
- `notetaker_start` (in the database) refuses a new bot when the month's minutes are used (free 300 + paid top-ups).
- Minutes are recorded by the website's server only (`notetaker_finish`, protected by the secret), from the first to the last word,
  max 120 per meeting. Users can read their usage but cannot change it.
- The page stops a bot when the user's minutes run out mid-meeting (while ActionBrain is open).
- Change the free amount: `update notetaker_private.config set free_minutes = 300;`

## Privacy
This server hears the meetings it joins (that is how a bot works). It is asked not to keep audio (`recording_enabled: false`);
transcripts go to the customer's own account. The privacy page says so. Keep the server patched (`sudo apt upgrade`) and the
Vexa version pinned (`VEXA_REF`).

## Not built yet
Payments for extra minutes (Razorpay needs the owner's business account; Google Play Billing for the Android app).

## Shared server (how it is set up now: 69.46.73.x, Oracle Linux 8, other applications on the same machine)
- Runs as the unprivileged user `actionbrain` with **rootless Podman** (no Docker install, no sudo); everything in
  `/home/actionbrain/actionbrain` on the system disk (not `/u01`).
- **Caps for the whole user** (set once by root): `systemctl set-property user-$(id -u actionbrain).slice CPUQuota=400% MemoryLimit=12G`,
  and `loginctl enable-linger actionbrain` so containers keep running after logout.
- `vexa-lite-podman.sh up|down|status`: Vexa Lite v0.12 (one container), Postgres, storage, and multilingual CPU speech-to-text
  (faster-whisper-base, 8-bit, 4 threads; "small" was too slow on this Xeon: the bot re-sends each speaker's audio every 2 s and requests timed out); random internal passwords in `vexa.env` (mode 600); API only on `127.0.0.1:8056`.
- **Keeping up on a slow CPU** (after a 30-minute, 3-person Teams call kept only its first 40 seconds on 2026-12-02):
  - `stt-gate.mjs` (container `vexa-lite-sttgate`) sits between the bot and Whisper: one job at a time, skips requests whose
    caller already gave up, answers "busy" after 20 s so the bot retries with fresh audio instead of Whisper doing stale work.
  - The bot's buffer files are mounted as patched copies: audio sent every 4 s (was 2 s), windows of at most 20 s (was 30 s).
    Set `BOT_SUBMIT_S` / `BOT_WINDOW_S` to change; if a new Vexa version changes those lines, the script runs it unpatched.
  - Load test (3 people talking non-stop, 11 s clips): 53 requests, 0 timeouts, ~5.3 s per reply. Before: all timed out.
- TLS entrance: Caddy container `actionbrain-tls` on **69.46.73.30:18443** only, with a self-signed certificate for that IP
  (`~/actionbrain/tls/cert.pem`, valid 10 years). The website trusts exactly this certificate (`NOTETAKER_HOSTED_CA`).
  Nginx (port 80), the Oracle database (1521) and the other ports are not touched.
- **Outlook auto-join clock** (`tick.mjs`, container `actionbrain-tick`, 64 MB / 0.1 CPU): calls the website once a minute so bots join
  calendar meetings by themselves. Off until `~/actionbrain/tick-secret` exists; `bash vexa-lite-podman.sh tick` (re)starts only it.
  See `docs/outlook-autojoin.md`.
- **Supabase keep-alive** (`keepalive.mjs`, container `actionbrain-keepalive`, 32 MB): three small reads with the public key every 6 hours,
  so the free Supabase project is not paused (it was on 2026-12-10 despite Vercel's daily cron). Reads `~/actionbrain/supabase.env`
  (`SUPABASE_URL`, `SUPABASE_ANON_KEY`: public values). `bash vexa-lite-podman.sh keepalive` (re)starts only it; `podman logs actionbrain-keepalive`.
- Vexa user "ActionBrain Notetaker" (max 2 bots at once); its API key (scope `bot`) is in `~/actionbrain/api-key.txt` (mode 600).

### Vercel settings for this server
- `NOTETAKER_HOSTED_URL` = `https://69.46.73.30:18443`
- `NOTETAKER_HOSTED_KEY` = contents of `/home/actionbrain/actionbrain/api-key.txt` (read it as root; never paste it in chat)
- `NOTETAKER_HOSTED_CA` = the certificate, base64 on one line: `base64 -w0 /home/actionbrain/actionbrain/tls/cert.pem`
- `NOTETAKER_SECRET` = your long random secret (same value as in Supabase, milestone38 bottom)

### Undo everything (as root, about a minute)
```
sudo -u actionbrain XDG_RUNTIME_DIR=/run/user/$(id -u actionbrain) podman system reset -f
loginctl disable-linger actionbrain
systemctl revert user-$(id -u actionbrain).slice
userdel -r actionbrain && rm -rf /u01/actionbrain
```
