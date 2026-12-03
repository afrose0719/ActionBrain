// Server-side only: talking to ActionBrain's own bot server (Vexa), shared by the hosted notetaker route and the Outlook auto-join scheduler.
import { pinnedRequest, readCa } from "./pinned-https.ts";

export type HostedConfig = { url: string; key: string; secret: string; ca: string | null };

/** NOTETAKER_HOSTED_URL (our bot server), NOTETAKER_HOSTED_KEY (its API key), NOTETAKER_SECRET (proves to the database that this is our server). */
export function hostedConfig(env: Record<string, string | undefined> = process.env): HostedConfig | null {
  const url = env.NOTETAKER_HOSTED_URL?.replace(/\/+$/, "");
  const key = env.NOTETAKER_HOSTED_KEY;
  const secret = env.NOTETAKER_SECRET;
  // NOTETAKER_HOSTED_CA: the server's own certificate (our server has no public certificate); trusted alone, nothing else.
  const ca = readCa(env.NOTETAKER_HOSTED_CA);
  return url && key && secret ? { url, key, secret, ca } : null;
}

export async function vexa(cfg: { url: string; key: string; ca: string | null }, method: string, path: string, body?: unknown) {
  const headers = { "X-API-Key": cfg.key, "Content-Type": "application/json" };
  const payload = body ? JSON.stringify(body) : undefined;
  let ok: boolean, status: number, text: string;
  if (cfg.ca) {
    ({ ok, status, text } = await pinnedRequest(cfg.url + path, { method, headers, body: payload, ca: cfg.ca }));
  } else {
    const res = await fetch(cfg.url + path, { method, headers, body: payload, redirect: "error", signal: AbortSignal.timeout(20_000), cache: "no-store" });
    ({ ok, status } = res);
    text = await res.text();
  }
  let json: unknown = null;
  try {
    json = text && text.length < 2_000_000 ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { ok, status, json };
}
