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
