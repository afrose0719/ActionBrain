// Outlook calendar auto-join clock (Milestone 39): once a minute, asks the ActionBrain website to send bots to meetings that are starting
// and to save the notes of bots that have left. The website does the work; this only knocks. Vercel's free plan allows a daily cron only,
// so the knock comes from this always-on server. Needs TICK_URL and the secret in /run/secrets/tick (mounted read-only). Node stdlib only.
import { readFileSync } from "node:fs";

const URL_ = process.env.TICK_URL;
const SECRET = readFileSync(process.env.TICK_SECRET_FILE || "/run/secrets/tick", "utf8").trim();
if (!URL_ || !URL_.startsWith("https://") || SECRET.length < 32) {
  console.error("tick: TICK_URL (https) and a secret of 32+ characters are required");
  process.exit(1);
}

let running = false;
async function knock() {
  if (running) return; // never two at once
  running = true;
  const t0 = Date.now();
  try {
    const res = await fetch(URL_, { method: "POST", headers: { authorization: `Bearer ${SECRET}` }, signal: AbortSignal.timeout(65_000) });
    const text = (await res.text()).slice(0, 300);
    if (!res.ok || !/"users":0,"sent":0,"collected":0,"errors":0/.test(text)) console.log(new Date().toISOString(), res.status, `${Date.now() - t0}ms`, text);
  } catch (e) {
    console.log(new Date().toISOString(), "failed", e?.name || e);
  } finally {
    running = false;
  }
}

// at second 5 of every minute, so a meeting starting at :00 is picked up within about a minute
setTimeout(() => {
  knock();
  setInterval(knock, 60_000);
}, (65_000 - (Date.now() % 60_000)) % 60_000);
console.log(`tick: knocking ${new URL(URL_).host} every minute`);
