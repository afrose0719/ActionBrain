// Supabase keep-alive: the free plan pauses a project after 7 days without activity (ActionBrain was paused on 2026-12-10 although
// Vercel's daily cron was set up). This always-on server makes a few small real database reads every 6 hours, independent of Vercel.
// Uses only the PUBLIC (anon) key, the same one every visitor's browser has; Row Level Security returns no rows. Node stdlib only.
const URL_ = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_ANON_KEY;
const EVERY_H = Number(process.env.EVERY_HOURS || 6);
if (!URL_?.startsWith("https://") || !KEY) {
  console.error("keepalive: SUPABASE_URL (https) and SUPABASE_ANON_KEY are required");
  process.exit(1);
}

async function ping() {
  const results = [];
  for (const table of ["inbox_items", "meetings", "tasks"]) {
    try {
      const res = await fetch(`${URL_}/rest/v1/${table}?select=id&limit=1`, {
        headers: { apikey: KEY, authorization: `Bearer ${KEY}` },
        signal: AbortSignal.timeout(30_000),
      });
      results.push(`${table}=${res.status}`);
    } catch (e) {
      results.push(`${table}=${e?.name || "error"}`);
    }
  }
  console.log(new Date().toISOString(), results.join(" "));
}

ping();
setInterval(ping, EVERY_H * 3600_000);
