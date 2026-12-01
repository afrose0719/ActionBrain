import { request } from "node:https";

// Calls ActionBrain's own notetaker server, which uses its OWN certificate (no public certificate authority): the website trusts
// exactly that certificate (NOTETAKER_HOSTED_CA) and nothing else, so nobody in between can pretend to be the server.

/** The certificate from the setting: PEM text, or the same text base64-encoded (easier to paste as one line). */
export function readCa(value: string | undefined): string | null {
  const v = value?.trim();
  if (!v) return null;
  if (v.startsWith("-----BEGIN CERTIFICATE-----")) return v.replace(/\\n/g, "\n");
  try {
    const pem = Buffer.from(v, "base64").toString("utf8");
    return pem.includes("-----BEGIN CERTIFICATE-----") ? pem : null;
  } catch {
    return null;
  }
}

export type PinnedReply = { ok: boolean; status: number; text: string };

/** One HTTPS request that only trusts `ca`. Times out after `timeoutMs`; never follows redirects. */
export function pinnedRequest(
  url: string,
  opts: { method: string; headers: Record<string, string>; body?: string; ca: string; timeoutMs?: number; maxBytes?: number }
): Promise<PinnedReply> {
  const maxBytes = opts.maxBytes ?? 2_000_000;
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    if (u.protocol !== "https:") return reject(new Error("https only"));
    const req = request(
      {
        hostname: u.hostname,
        port: u.port || 443,
        path: u.pathname + u.search,
        method: opts.method,
        headers: { ...opts.headers, ...(opts.body ? { "Content-Length": Buffer.byteLength(opts.body).toString() } : {}) },
        ca: opts.ca,
        rejectUnauthorized: true,
        timeout: opts.timeoutMs ?? 20_000,
      },
      (res) => {
        let size = 0;
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > maxBytes) req.destroy(new Error("reply too large"));
          else chunks.push(c);
        });
        res.on("end", () => {
          const status = res.statusCode ?? 0;
          resolve({ ok: status >= 200 && status < 300, status, text: Buffer.concat(chunks).toString("utf8") });
        });
      }
    );
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}
