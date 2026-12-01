# Review: ActionBrain's own speech-to-text model (2026-12-01)

Asked ChatGPT and Gemini (in Chrome, with sources) to review the plan for **our own** Tamil/Hindi/English code-mixed speech model,
free or near-free, best accuracy, fully automated for customers. Then asked whether the current server is sufficient.

## Why it came up
Live Teams test: faster-whisper "small" timed out on the shared Xeon (the bot re-sends each speaker's growing buffer, up to 30 s,
every 2 s; 30 s timeout). Switched to "base" int8 (11 s clip in 2.2 s; 4 parallel in 7 s): English fine, Tamil/Hindi/mixed poor.
Sarvam Saaras/Saarika are API-only (no open weights).

## Where both agree
- **Do not train from scratch.** Fine-tune an open model (MIT licence allows selling a derivative) and later distil a small student.
- **Fix streaming first:** VAD + finalised 5-10 s chunks with ~0.5-1 s overlap, never re-transcribe the growing buffer
  (2 + 4 + ... + 30 s = 240 s of compute for 30 s of speech).
- **Server (Xeon E3-1230 v2, 4 cores / 8 threads, AVX but no AVX2, 31 GB RAM, no GPU):** fine for 2-3 concurrent bots and
  Whisper base; borderline for Whisper small; IndicConformer 120M worth testing live; 600M / SraVaani / large-v3 offline only.
  Training needs a rented GPU.
- **Fully automated data:** pseudo-labelling with teacher models + automatic quality filters (agreement, confidence, signal checks);
  customers never correct anything. A small internally verified test set is still needed to measure real accuracy (WER/CER).
- **Consent (DPDP Act):** training on customer meetings needs a separate, optional opt-in; default is no training on customer data.
- Oracle Cloud Always Free A1 was reduced to 2 OCPU / 12 GB (both reviewers); ARM; bot image is amd64-only.

## Differences
- ChatGPT: the plan is right with changes (teacher -> student). Add **SraVaani 1.0** (IISc Project Vaani, ~430M FastConformer,
  65 Indian languages, MIT, ONNX) as the top candidate; Qwen3-ASR lacks Tamil. Datasets: Common Voice (CC0), IndicVoices,
  FLEURS (CC BY 4.0) usable; Kathbath licence needs clarification; MUCS is CC BY-SA (legal review); Vistaar unverified.
  GPU: RTX 3090 ~Rs 30/h in India; first experiment budget ~$100.
- Gemini: more cautious; near term use hybrid routing (local + Sarvam code-mix for hard segments) and treat our own model as
  R&D until a benchmark proves it; verify every dataset licence on its card.

## Recommended order
1. Ask the host owner to raise our cap to 8 CPU / 24 GB (Rs 0).
2. Fix the bot's streaming (VAD + finalised chunks) so any model keeps up.
3. Benchmark on our server: Whisper base/small, IndicConformer 120M, SraVaani (and 600M offline) on the same code-mixed clips.
4. Then: automated pseudo-labelling overnight on this server + a rented GPU (RTX 3090) for fine-tuning.
5. Later, if needed: an AVX2 server (advertised ~Rs 2,350/month for 8 vCPU / 16 GB EPYC in India).

Sources are in the two chats; licences and prices must be re-checked on the model/dataset cards before use.
