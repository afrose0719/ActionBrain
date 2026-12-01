# Where to run ActionBrain's own notetaker bot (1 December 2026): ChatGPT and Gemini

Question: the cheapest always-on server for the self-hosted Vexa bot (Milestone 38), owner in India, few users at first.

## Both agree
1. **Start at ₹0 on the owner's own x86 PC/laptop** with Docker and a free **Cloudflare Tunnel** (outbound only, no open ports).
   Vexa's bot image is x86 (amd64), so it runs as published. Limits: the PC must stay on and online; power cuts, sleep and Windows
   updates interrupt meetings; fine for a private alpha, not a paid promise. Use the tunnel only for the API, not as a media relay
   (Cloudflare's terms restrict video/large files on free plans).
2. **Oracle Always Free ARM is the best free-cloud experiment, not a dependable production host.**
   - ChatGPT correction: Oracle's docs give **Always Free = 1,500 OCPU-hours and 9,000 GB-hours a month ≈ 2 OCPU / 12 GB**; the 4 OCPU /
     24 GB figure applies to upgraded (Pay As You Go) tenancies. Check the account's real quota.
   - **"Out of host capacity"** is common in Mumbai/Hyderabad and can last days.
   - **Idle reclamation:** an Always Free VM can be reclaimed if, over 7 days, CPU 95th percentile, network and (A1) memory are all below
     20%; a bot server idle between meetings fits that. Don't fake load to avoid it.
   - The **bot must be built for ARM** (`make bot`); Vexa calls ARM best-effort and its source build wants 8 vCPU / 16 GB. Prove it with
     a real 30–60-minute Meet/Teams/Zoom test before relying on it. Never run the bot under QEMU emulation.
   - Capacity: about **1 bot** on 2 OCPU / 12 GB, 1–2 on 4 / 24.
3. **Free cloud tiers (GCP e2-micro, AWS/Azure micro, Koyeb, Railway, Fly, Hugging Face) are too small** or sleep. Not for the bot.
4. **Credits are temporary:** Google Cloud $300 / 90 days, Azure $200 / 30 days, AWS $100–200 / 6 months; startup programmes
   (Microsoft for Startups from $1,000 up to $150,000; Google for Startups $2,000 up to $200,000; AWS Activate $1,000 self-funded).
   Apply while running on the PC.
5. **Reliable at ~100 users: a paid x86 VPS**, ideally 4 vCPU / 16 GB or 8 vCPU / 16 GB, in India for latency. Approximate prices:
   Contabo Cloud VPS 4 (4/8) ~₹470, Plus 4 ~₹1,160; Hetzner CX33 (4/8, EU) €8.49 ~₹880; DigitalOcean / Vultr 4/8 in India ~$48
   ~₹4,270; E2E Networks (India) 4/12 ~₹5,750. Benchmark before promising concurrency.
6. **Concurrency** (conservative): 4 vCPU / 8 GB x86 ≈ 1 bot (maybe 2); 4/16 ≈ 1–2; 8/16–24 ≈ 3–4. 100 users × 300 min = 500
   meeting-hours a month, only ~0.7 bots on average, but meetings bunch up: plan for 2–4 at once.
7. **Transcription:** Groq free tier for Whisper large-v3 is **organisation-wide**: 20 requests/min, 2,000/day, 120 audio min/hour,
   **480 audio min/day** ≈ only ~48 users at the full 300 min/month. Paid: Groq large-v3 ~$0.111/h (~₹49 per user-month of 300 min),
   large-v3-turbo ~$0.04/h (~₹18), OpenAI gpt-transcribe $0.0045/min (~₹120). Add a queue and a paid fallback; record speech cost
   separately from server cost.

## Decision
- **Now (₹0):** run the Vexa stack on the owner's x86 PC with Docker Desktop + Cloudflare Tunnel; record one full 60-minute meeting and
  measure RAM/CPU, audio gaps, join failures, transcript completeness. Groq free tier for speech.
- **In parallel:** try Oracle Always Free ARM (`make bot`) as the free-cloud experiment.
- **At ~100 users or first paying customers:** paid x86 VPS in India (4/16), Groq turbo or OpenAI as paid speech fallback; startup
  credits if approved.

Sources given: Oracle Always Free docs and FAQ (OCPU/GB-hours, capacity, reclamation); Vexa quickstart (ARM best-effort, bot amd64);
Cloudflare Tunnel docs and terms; Google Cloud free tier; AWS billing; Azure free account; Microsoft for Startups, Google for
Startups, AWS Activate; Contabo, Hetzner, DigitalOcean, Vultr, E2E Networks pricing; Koyeb, Railway docs; Groq rate limits and
pricing; OpenAI pricing.
