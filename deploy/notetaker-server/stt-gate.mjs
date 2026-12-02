// ActionBrain speech-to-text gate: sits between the Vexa bot and the local Whisper server.
// Why: the bot asks for a transcription every few seconds per speaker and gives up after a timeout, but Whisper keeps
// working on requests nobody waits for any more. On a slow CPU that backlog grows until every request times out (seen on
// 2026-12-02: a 30-minute, 3-person Teams call kept only its first 40 seconds).
// What it does:
//   * runs at most MAX_INFLIGHT Whisper jobs at once (one job already uses all CPU threads), the rest wait in order;
//   * skips a waiting request whose caller has already hung up (no wasted work);
//   * answers 503 "busy" to a request that waited longer than MAX_WAIT_MS, so the bot retries with fresh audio
//     instead of Whisper transcribing stale audio. The bot keeps its audio and resubmits it, so nothing is lost.
// Everything else (health checks, model lists) is passed straight through. Uses only Node's standard library.
import http from "node:http";

const UPSTREAM = new URL(process.env.UPSTREAM || "http://vexa-lite-whisper:8000");
const PORT = Number(process.env.PORT || 8000);
const MAX_INFLIGHT = Math.max(1, Number(process.env.MAX_INFLIGHT || 1));
const MAX_WAIT_MS = Math.max(1000, Number(process.env.MAX_WAIT_MS || 20000));
const MAX_BODY = 64 * 1024 * 1024;

let inflight = 0;
const queue = [];
const stats = { served: 0, skippedGone: 0, busy: 0, failed: 0 };

function forward(req, res, body) {
  return new Promise((resolve) => {
    const up = http.request(
      { hostname: UPSTREAM.hostname, port: UPSTREAM.port || 80, path: req.url, method: req.method, headers: { ...req.headers, host: UPSTREAM.host, "content-length": body ? body.length : 0 } },
      (r) => {
        if (!res.headersSent && !res.destroyed) res.writeHead(r.statusCode || 502, r.headers);
        r.pipe(res);
        r.on("end", resolve);
        r.on("error", resolve);
      }
    );
    up.on("error", () => {
      stats.failed++;
      if (!res.headersSent && !res.destroyed) res.writeHead(502, { "content-type": "application/json" }).end('{"error":"speech-to-text unavailable"}');
      resolve();
    });
    if (body) up.end(body);
    else up.end();
  });
}

function pump() {
  while (inflight < MAX_INFLIGHT && queue.length) {
    const job = queue.shift();
    if (job.gone()) {
      stats.skippedGone++;
      continue;
    }
    if (Date.now() - job.at > MAX_WAIT_MS) {
      stats.busy++;
      job.res.writeHead(503, { "content-type": "application/json", "retry-after": "2" }).end('{"error":"busy"}');
      continue;
    }
    inflight++;
    forward(job.req, job.res, job.body).finally(() => {
      inflight--;
      stats.served++;
      pump();
    });
  }
}

// Requests that wait too long are answered from here too, not only when their turn comes.
setInterval(() => {
  for (let i = queue.length - 1; i >= 0; i--) {
    const job = queue[i];
    if (job.gone() || Date.now() - job.at > MAX_WAIT_MS) {
      queue.splice(i, 1);
      if (job.gone()) stats.skippedGone++;
      else {
        stats.busy++;
        job.res.writeHead(503, { "content-type": "application/json", "retry-after": "2" }).end('{"error":"busy"}');
      }
    }
  }
}, 500).unref();

setInterval(() => {
  console.log(JSON.stringify({ t: new Date().toISOString(), queue: queue.length, inflight, ...stats }));
}, 60_000).unref();

http
  .createServer((req, res) => {
    if (!(req.method === "POST" && req.url.startsWith("/v1/audio/transcriptions"))) {
      forward(req, res, null);
      return;
    }
    const chunks = [];
    let size = 0;
    let closed = false;
    res.on("close", () => (closed = true));
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) req.destroy();
      else chunks.push(c);
    });
    req.on("end", () => {
      queue.push({ req, res, body: Buffer.concat(chunks), at: Date.now(), gone: () => closed || res.destroyed });
      pump();
    });
  })
  .listen(PORT, () => console.log(`stt-gate on :${PORT} -> ${UPSTREAM.href} (max ${MAX_INFLIGHT} at once, wait ${MAX_WAIT_MS} ms)`));
